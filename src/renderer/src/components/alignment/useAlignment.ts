import { useEffect, useMemo, useRef, useState } from 'react';
import { describeBars, playedBar } from '@core/alignment/barLabels';
import { extendDraft, type AlignmentResults, type EdgePlan } from '@core/alignment/edgeFill';
import { middlePlan, type MiddlePlan, type Marks } from '@core/alignment/middleFill';
import { buildRequest } from '@core/alignment/request';
import { makeProposal, type AnalysisRange } from '@core/alignment/proposal';
import { arrangeBars, playbackScore } from '@core/score/playOrder';
import { TempoMap } from '@core/tempo/tempoMap';
import { AlignmentSession } from '@renderer/audio/alignmentSession';
import type { ProjectStoreState } from '@renderer/store/projectStore';

type Times = Record<number, number>;
type FillDraft = ReturnType<typeof extendDraft>;
interface FillStep { plan: EdgePlan | MiddlePlan; before: FillDraft }
export type Editor = ReturnType<typeof useAlignment>;

export function useAlignment(state: ProjectStoreState) {
  const base = state.snapshot;
  const [snapshot, setSnapshot] = useState(base);
  const [score, setScore] = useState(state.scoreBundle!);
  const labels = useMemo(() => describeBars(score.sequence), [score]);
  const [range, setRange] = useState<AnalysisRange>({ from: 0, to: base.measures.length,
    protect: base.keyframes.length > 2 || !!base.holds?.length });
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [anchors, setAnchors] = useState<Times>({});
  const [waits, setWaits] = useState<Times>({});
  const [results, setResults] = useState<AlignmentResults>();
  const [history, setHistory] = useState<FillStep[]>([]);
  const fills = useMemo(() => history.flatMap(step => step.plan.side === 'middle' ? [] : [{ plan: step.plan }]), [history]);
  const lastFill = history.at(-1)?.plan;
  const [selected, select] = useState(0);
  const [instruments, setInstruments] = useState<number[]>();
  // 重算会卸载核对区，保留用户的缩放偏好，逐帧浏览不触发整个弹窗更新。
  const waveSpan = useRef(10);
  const [onlyIssues, filter] = useState(false);
  const session = useMemo(() => new AlignmentSession(state.audioAsset!.audioBuffer), [state]);
  const counter = useRef(0);
  useEffect(() => () => { counter.current++; session.close(); }, [session]);

  function cancel() {
    counter.current++;
    session.close();
    setProgress(null);
  }
  function clear() {
    setHistory([]);
    setResults(undefined);
    setWaits({});
    setError('');
  }
  async function analyze(pins = anchors) {
    setError('');
    const ticket = ++counter.current;
    setProgress(0);
    try {
      const request = buildRequest(score, snapshot, range, pins);
      const rows = await session.analyze(request, p => {
        if (ticket === counter.current) setProgress(p);
      });
      if (ticket !== counter.current) return;
      const fullPins = Object.fromEntries(Object.entries(request.pins).map(([k, t]) => [+k + range.from, t]));
      setWaits(choices => Object.fromEntries(Object.entries(choices).filter(([k]) => {
        const index = Number(k) - range.from;
        const gap = rows[index]?.gap;
        return gap && gap === results?.rows[index]?.gap;
      })));
      setHistory([]);
      setResults({ rows, pins: fullPins });
      setAnchors(pins);
    } catch (e) {
      if (ticket === counter.current) {
        session.close();
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (ticket === counter.current) setProgress(null);
    }
  }
  function resize(r: AnalysisRange) {
    clear();
    setRange(r);
    select(Math.max(0, r.from));
  }
  function pin(time: number | null) {
    const next = { ...anchors };
    if (time === null) delete next[selected];
    else next[selected] = time;
    void analyze(next);
  }
  function arrange(from: number, to: number, mode: 'skip' | 'repeat') {
    try {
      const next = arrangeBars(snapshot, from, to, mode);
      const ordered = playbackScore(score, next.playOrder);
      const moved: Times = {};
      for (const [key, time] of Object.entries(anchors)) {
        const i = Number(key);
        if (mode === 'skip' && i >= from && i < to) continue;
        moved[i < to ? i : i + (to - from) * (mode === 'skip' ? -1 : 1)] = time;
      }
      setAnchors(moved);
      setScore(ordered);
      setSnapshot(next);
      const delta = next.measures.length - snapshot.measures.length;
      resize({ ...range, to: range.to + delta });
      select(Math.min(from, range.to + delta - 1));
    } catch (e) { setError(String(e)); }
  }
  // 首尾和中段共用撤回顺序。只保存轻量的草稿数据，换序时才从原谱重建排版输入。
  function loadDraft(draft: FillDraft) {
    if (draft.snapshot.playOrder !== snapshot.playOrder) setScore(playbackScore(score, draft.snapshot.playOrder));
    setSnapshot(draft.snapshot);
    setRange(draft.range);
    setResults(draft.results);
    setAnchors(draft.anchors);
    setWaits(draft.waits);
    select(draft.selected);
    setError('');
  }
  function fillEdge(plan: EdgePlan) {
    if (!results) return;
    try {
      loadDraft(extendDraft(snapshot, range, results, anchors, waits, plan));
      setHistory([...history, { plan, before: { snapshot, range, results, anchors, waits, selected } }]);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  function fillMiddle(marks: Marks) {
    if (!results) return;
    try {
      const plan = middlePlan(snapshot, range, results, selected, marks, waits);
      const rows = results.rows.slice();
      rows.splice(plan.left + 1 - range.from, plan.filled.length, ...plan.filled);
      setHistory([...history, { plan, before: { snapshot, range, results, anchors, waits, selected } }]);
      setResults({ ...results, rows });
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  function undoFill() {
    const step = history.at(-1);
    if (!step) return;
    const { before, plan } = step;
    const shift = plan.side === 'start' ? plan.skipped : 0;
    // 撤回补齐时，保留期间对多余录音做的选择。
    const restored = Object.fromEntries(Object.entries(waits).map(([i, value]) => [+i + shift, value]));
    loadDraft({ ...before, waits: restored, snapshot: { ...before.snapshot, externalAudio: snapshot.externalAudio } });
    setHistory(history.slice(0, -1));
  }
  function keepIntro(keepPreZeroAudio: boolean) {
    setSnapshot({ ...snapshot, externalAudio: { ...snapshot.externalAudio!, keepPreZeroAudio } });
  }
  function reset() {
    setSnapshot(base);
    setScore(state.scoreBundle!);
    setAnchors({});
    resize({ from: 0, to: base.measures.length, protect: base.keyframes.length > 2 || !!base.holds?.length });
  }

  const preview = useMemo(() => {
    if (!results) return null;
    try {
      const holds = [...(snapshot.holds ?? [])];
      for (const [i, m] of results.rows.entries()) {
        if (!m.gap) continue;
        const bar = i + range.from;
        const duration = waits[bar];
        if (duration === undefined) throw new Error('请先处理' + playedBar(bar) + '前多出的录音。');
        if (!duration) continue;
        const beat = snapshot.measures[bar].startBeat;
        const prior = holds.findIndex(h => Math.abs(h.beat - beat) < 1e-8);
        if (prior < 0) holds.push({ beat, durationSec: duration });
        else holds[prior] = { ...holds[prior], durationSec: holds[prior].durationSec + duration };
      }
      const next = makeProposal(snapshot, range, results.rows, results.pins,
        holds.length ? holds.sort((a, b) => a.beat - b.beat) : undefined);
      return { next, tempo: new TempoMap(next) };
    } catch (e) { return { problem: e instanceof Error ? e.message : String(e) }; }
  }, [snapshot, range, results, waits]);

  return { range, resize, score, labels, snapshot, anchors, pin, waits, setWaits, selected, select, instruments, setInstruments,
    fills, lastFill, fillMiddle, fillEdge, undoFill, waveSpan, onlyIssues, filter, results, progress, error, analyze, cancel, arrange, keepIntro, reset, preview };
}
