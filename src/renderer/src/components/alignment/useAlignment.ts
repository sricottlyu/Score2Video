import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { describeOrder, numberVisits } from '@core/alignment/reviewOrder';
import { planOrderRemoval } from '@core/alignment/orderRemoval';
import type { FillPlan } from '@core/alignment/fillDraft';
import { missingRun, type BarTimes } from '@core/alignment/guide';
import { createRequestBuilder } from '@core/alignment/request';
import { previewAlignment } from '@core/alignment/proposal';
import { validAnalysisRange, type AnalysisRange, type RecordingPlacement } from '@core/alignment/scope';
import { applyAnalysis, changeOrder, changeRange, createDraft, keepOnlyRange, reviewProtection, stageFill, undoFill, undoSelection,
  type OrderStep, type ReviewDraft } from '@core/alignment/reviewDraft';
import { playbackScore } from '@core/score/playOrder';
import { tempoFor } from '@core/project/projectTiming';
import { AlignmentSession } from '@renderer/audio/alignmentSession';
import { createReviewMetronome } from './auditionMetronome';
import type { ProjectStoreState } from '@renderer/store/projectStore';

export type Editor = ReturnType<typeof useAlignment>;

export function useAlignment(state: ProjectStoreState) {
  const base = state.snapshot;
  const [draft, setDraft] = useState(() => createDraft(base));
  const [metronome] = useState(() => createReviewMetronome(base.sound.songGainDb));
  const { snapshot, range, placement, results, anchors, waits, selected, fills } = draft;
  // 输入范围只查表。没有改演奏顺序时复用原时间图，换序后由起点提示和曲谱试听共用。
  const { measures, keyframes, holds } = snapshot;
  const draftTempo = useMemo(() => tempoFor({ measures, keyframes, holds }, state),
    [measures, keyframes, holds, state]);
  const valid = validAnalysisRange(range, draft.visits.length);
  const protection = useMemo(() => valid ? reviewProtection(draft) : undefined,
    [valid, draft.visits, draft.order, range, snapshot, results]);
  const [score, setScore] = useState(state.scoreBundle!);
  const buildRequest = useMemo(() => createRequestBuilder(score, draftTempo), [score, draftTempo]);
  const missing = useMemo(() => results && missingRun(results.rows, range.from, selected),
    [results, range.from, selected]);
  const { labels, entries, markerSample } = useMemo(() =>
    describeOrder(state.scoreBundle!.sequence, draft.visits, draft.order, range),
  [state.scoreBundle, draft.visits, draft.order, range]);
  const barName = useCallback((index: number) => labels[index].text, [labels]);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const edgeFills = useMemo(() => fills.flatMap(step => step.plan.side === 'middle' ? [] :
    [{ plan: step.plan, labels: numberVisits(step.visits) }]), [fills]);
  const lastFill = useMemo(() => {
    const step = fills.at(-1);
    if (step?.plan.side !== 'middle' || step.visits === draft.visits) return step?.plan;
    const locate = (index: number) => draft.visits.indexOf(step.visits[index]);
    return { ...step.plan, left: locate(step.plan.left), right: locate(step.plan.right) };
  }, [fills, draft.visits]);
  const [instruments, setInstruments] = useState<number[]>();
  // 重算会卸载核对区，保留用户的缩放偏好，逐帧浏览不触发整个弹窗更新。
  const waveSpan = useRef(10);
  const [onlyIssues, filter] = useState(false);
  const session = useMemo(() => new AlignmentSession(state.audioAsset!.audioBuffer), [state.audioAsset]);
  const counter = useRef(0);
  useEffect(() => () => { counter.current++; session.close(); }, [session]);

  // 所有手动跳转都先停试听，避免跟随播放把界面带离接缝。「定位此节」只接管编辑目标。
  const stopAudition = useRef<() => void>(null);
  const focusPlaying = useCallback((index: number) =>
    setDraft(d => d.selected === index ? d : { ...d, selected: index }), []);
  const select = useCallback((index: number) => {
    stopAudition.current?.();
    focusPlaying(index);
  }, [focusPlaying]);
  const setMarks = useCallback((update: (marks: ReviewDraft['marks']) => ReviewDraft['marks']) =>
    setDraft(d => ({ ...d, marks: update(d.marks) })), []);

  function cancel() {
    counter.current++;
    session.close();
    setProgress(null);
  }

  async function analyze(pins = anchors) {
    setError('');
    const ticket = ++counter.current;
    setProgress(0);
    try {
      const request = buildRequest(snapshot.externalAudio, range, pins, barName, protection);
      const rows = await session.analyze(request, p => {
        if (ticket === counter.current) setProgress(p);
      });
      if (ticket !== counter.current) return;
      const fullPins = Object.fromEntries(Object.entries(request.pins).map(([k, t]) => [+k + range.from, t]));
      setDraft(applyAnalysis(draft, { rows, pins: fullPins, protection }, pins));
    } catch (e) {
      if (ticket === counter.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (ticket === counter.current) setProgress(null);
    }
  }

  function pin(time: number | null) {
    const next = { ...anchors };
    if (time === null) delete next[selected];
    else next[selected] = time;
    // 连续调整时可解除旧锁定，等用户明确要求重算后再提交整批变化。
    if (results) void analyze(next);
    else {
      setDraft({ ...draft, anchors: next });
      setError('');
    }
  }

  // 只有顺序变化才重建谱面。先验证新谱能展开，再同时更新草稿和谱面，失败时保留原状。
  function edit(update: (current: ReviewDraft) => ReviewDraft) {
    try {
      const next = update(draft);
      const order = next.snapshot.playOrder;
      if (next !== draft) stopAudition.current?.();
      if (order !== snapshot.playOrder) {
        setScore(order === base.playOrder ? state.scoreBundle! : playbackScore(state.scoreBundle!, order));
      }
      setDraft(next);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function removeOrder(step: OrderStep, confirm?: (dependent: OrderStep[]) => void) {
    edit(d => {
      const plan = planOrderRemoval(d, step);
      if (plan.dependent.length && confirm) {
        confirm(plan.dependent);
        return d;
      }
      return plan.next;
    });
  }

  function keepIntro(keepPreZeroAudio: boolean) {
    setDraft({ ...draft, snapshot: { ...snapshot, externalAudio: { ...snapshot.externalAudio!, keepPreZeroAudio } } });
  }
  function reset() {
    edit(() => createDraft(base));
    filter(false);
  }

  const preview = useMemo(() => results ? previewAlignment(snapshot, range, results, waits, { barName, placement }) : null,
    [snapshot, range, results, waits, barName, placement]);

  return { ...draft, valid, protection, draftTempo, score, labels, entries, markerSample, missing, barName, pin, select, focusPlaying, stopAudition,
    instruments, setInstruments, edgeFills, lastFill,
    waveSpan, metronome, setMarks, onlyIssues, filter, progress, error, analyze, cancel, keepIntro, reset, preview,
    setWaits: (waits: BarTimes) => setDraft({ ...draft, waits }),
    // 切换摆放只重新拟合当前结果，锚点、试听位置和核对记录仍使用录音文件秒数。
    setPlacement: (value: RecordingPlacement) => edit(d => d.placement === value ? d : { ...d, placement: value }),
    resize: (r: AnalysisRange) => edit(d => changeRange(d, r)),
    arrange: (from: number, to: number, mode: OrderStep['mode']) => edit(d => changeOrder(d, from, to, mode)),
    removeOrder, keepOnly: () => edit(keepOnlyRange), restoreOutside: () => edit(undoSelection),
    fill: (plan: FillPlan) => edit(d => stageFill(d, plan)),
    undoFill: () => edit(undoFill) };
}
