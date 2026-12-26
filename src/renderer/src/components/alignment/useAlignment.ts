import { useEffect, useMemo, useRef, useState } from 'react';
import { describeBars } from '@core/alignment/barLabels';
import { applyFill, revertFill, type FillDraft, type FillPlan, type FillStep } from '@core/alignment/fillDraft';
import type { AlignmentResults, BarTimes, Match } from '@core/alignment/guide';
import { buildRequest } from '@core/alignment/request';
import { previewAlignment, type AnalysisRange } from '@core/alignment/proposal';
import { arrangeBars, playbackScore } from '@core/score/playOrder';
import { AlignmentSession } from '@renderer/audio/alignmentSession';
import type { ProjectStoreState } from '@renderer/store/projectStore';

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
  const [anchors, setAnchors] = useState<BarTimes>({});
  const [waits, setWaits] = useState<BarTimes>({});
  const [results, setResults] = useState<AlignmentResults>();
  const [history, setHistory] = useState<FillStep[]>([]);
  const edgeFills = useMemo(() => history.flatMap(step => step.plan.side === 'middle' ? [] : [step.plan]), [history]);
  const lastFill = history.at(-1)?.plan;
  const [selected, select] = useState(0);
  const [instruments, setInstruments] = useState<number[]>();
  // 重算会卸载核对区，保留用户的缩放偏好，逐帧浏览不触发整个弹窗更新。
  const waveSpan = useRef(10);
  // 临时橙线跟随缺失行，取消重算、换序和撤回仍能取回原值。成功识别新行后再清空。
  const [marks, setMarks] = useState(() => new Map<Match, string>());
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
    setMarks(new Map());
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
      setMarks(new Map());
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
      const moved: BarTimes = {};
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
  function currentDraft(): FillDraft {
    return { snapshot, range, results: results!, anchors, waits, selected };
  }
  function fill(plan: FillPlan) {
    if (!results) return;
    try {
      const { next, step } = applyFill(currentDraft(), plan);
      loadDraft(next);
      setHistory([...history, step]);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  function undoFill() {
    const step = history.at(-1);
    if (!results || !step) return;
    loadDraft(revertFill(currentDraft(), step));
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

  const preview = useMemo(() => results ? previewAlignment(snapshot, range, results, waits) : null,
    [snapshot, range, results, waits]);

  return { range, resize, score, labels, snapshot, anchors, pin, waits, setWaits, selected, select, instruments, setInstruments,
    edgeFills, lastFill, fill, undoFill, waveSpan, marks, setMarks, onlyIssues, filter, results, progress, error, analyze, cancel, arrange, keepIntro, reset, preview };
}
