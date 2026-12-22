import { useEffect, useMemo, useRef, useState } from 'react';
import { describeBars, playedBar } from '@core/alignment/barLabels';
import type { Match } from '@core/alignment/guide';
import { buildRequest } from '@core/alignment/request';
import { makeProposal, type AnalysisRange } from '@core/alignment/proposal';
import { arrangeBars, playbackScore } from '@core/score/playOrder';
import { TempoMap } from '@core/tempo/tempoMap';
import { AlignmentSession } from '@renderer/audio/alignmentSession';
import type { ProjectStoreState } from '@renderer/store/projectStore';

type Times = Record<number, number>;
interface Results { rows: Match[]; pins: Times }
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
  const [results, setResults] = useState<Results>();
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
    waveSpan, onlyIssues, filter, results, progress, error, analyze, cancel, arrange, keepIntro, reset, preview };
}
