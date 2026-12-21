import { playbackScore } from '@core/score/playOrder';
import { countInQuarters } from '@core/audio/mixSettings';
import { CommandHistory } from '@core/history/commandHistory';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import { computeRenderTimeBounds } from '@core/tempo/renderBounds';
import { TempoMap } from '@core/tempo/tempoMap';
import { timeToTimelineX } from '@core/timeline/magneticSnap';
import { selectTempoSide, type TempoSelection } from './tempoSelection';
import { revealTimelineTime } from './timelineView';
import type { ProjectAccess, ProjectStoreState } from './projectStore';
import type { LoadedProject } from './projectFiles';

// 历史只记录定位依据。切换工具后，撤销和重做仍沿用原操作的规则。
export type PlayheadAnchor = 'beat' | 'time';
type ProjectRevision = Pick<LoadedProject, 'snapshot' | 'audioAsset'> & { anchor: PlayheadAnchor };

// 交互式连续拖拽的起点基线，用于松手时合并为单条撤回快照
type DragBaseline = TempoSelection & Pick<ProjectStoreState,
  'snapshot' | 'tempoEngine' | 'timelineViewStartSec' | 'currentTimeSec' | 'statusNotice'>;

// 时间轴按秒绘制。编辑前段时，同一拍的新时间差就是视图需要平移的秒数。
// 允许首尾临时留白，否则短段大幅加速时会被滚动边界推离原来的鼠标位置。
function keepFrameInPlace(
  before: DragBaseline, after: TempoMap, id: string | null, view: ProjectStoreState
): number {
  const start = before.timelineViewStartSec;
  const frame = id && before.snapshot.keyframes.find(k => k.id === id);
  if (!frame) return start;
  const oldTime = before.tempoEngine.beatToTimeSec(frame.beat);
  const x = timeToTimelineX(oldTime, start, view.timelinePxPerSec);
  if (x < -12 || x > view.timelineWidthPx + 12) return start;
  return start + (after.beatToTimeSec(frame.beat) - oldTime);
}

// 仅按拍定位的编辑需要换算秒数。对轨时保持录音的绝对时间，谱面按新速度图重绘。
function playheadAfterEdit(
  before: DragBaseline, after: Pick<ProjectStoreState, 'tempoEngine' | 'renderStartSec' | 'renderEndSec'>, anchor: PlayheadAnchor, state: ProjectStoreState
): number {
  const { tempoEngine: old, snapshot, currentTimeSec: time } = before;
  let next = state.isPlaying ? state.currentTimeSec : time;
  if (!state.isPlaying && anchor === 'beat' && time <= old.getScoreEndTimeSec()) {
    const inScore = time >= 0 || (snapshot.countInEnabled &&
      time >= old.beatToTimeSec(-countInQuarters(snapshot)));
    if (inScore) {
      const hold = old.holds.atTime(time);
      const moved = hold && after.tempoEngine.holds.atBeat(hold.beat);
      next = hold && moved ? moved.start + Math.min(time - hold.start, moved.durationSec)
        : after.tempoEngine.beatToTimeSec(old.timeSecToBeat(time));
    }
  }
  return Math.min(after.renderEndSec, Math.max(after.renderStartSec, next));
}

// 工程快照只有普通数据。仅在提交时检查有变化的分支，音频样本和渲染对象不参与比较。
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(k => Object.hasOwn(b, k) && sameValue(Reflect.get(a, k), Reflect.get(b, k)));
}

export function deriveTiming(snapshot: EditableProjectSnapshot, previous?: ProjectStoreState, engine?: TempoMap) {
  const unchanged = previous && snapshot.measures === previous.snapshot.measures &&
    snapshot.keyframes === previous.snapshot.keyframes && snapshot.holds === previous.snapshot.holds;
  const tempoEngine = engine ?? (unchanged ? previous.tempoEngine : new TempoMap(snapshot));
  if (previous && tempoEngine === previous.tempoEngine &&
      snapshot.countInBars === previous.snapshot.countInBars &&
      snapshot.sound.countPulses === previous.snapshot.sound.countPulses &&
      snapshot.sound.enabled === previous.snapshot.sound.enabled &&
      snapshot.countInEnabled === previous.snapshot.countInEnabled &&
      snapshot.externalAudio === previous.snapshot.externalAudio) {
    const { scoreEndTimeSec, renderStartSec, renderEndSec, effectiveAudioWindow } = previous;
    return { tempoEngine, scoreEndTimeSec, renderStartSec, renderEndSec, effectiveAudioWindow };
  }
  const scoreEndTimeSec = tempoEngine.getScoreEndTimeSec();
  const bounds = computeRenderTimeBounds({
    countInEnabled: snapshot.countInEnabled,
    countInDurationSec: -tempoEngine.beatToTimeSec(-countInQuarters(snapshot)),
    scoreEndTimeSec, synthEnabled: snapshot.sound.enabled && snapshot.measures.length > 0, externalAudio: snapshot.externalAudio ?? undefined
  });
  return { tempoEngine, scoreEndTimeSec, ...bounds };
}

interface EditOptions {
  commit?: boolean;
  anchor?: PlayheadAnchor;
  engine?: TempoMap;
  fixedFrameId?: string | null;
  scoreBundle?: ProjectStoreState['scoreBundle'];
  audioAsset?: ProjectRevision['audioAsset'];
  patch?: Partial<TempoSelection & Pick<ProjectStoreState, 'statusNotice' | 'isDecodingAudio' | 'timelineViewStartSec'>>;
}

export type ProjectEdits = ReturnType<typeof createProjectEdits>;

export function createProjectEdits({ get, set }: ProjectAccess, empty: EditableProjectSnapshot) {
  // 同一段录音的所有编辑共用解码结果。切谱、清空重做分支或历史出栈后可释放。
  const commandHistory = new CommandHistory<ProjectRevision>({
    initialState: { snapshot: empty, audioAsset: null, anchor: 'time' }
  });
  let drag: { base: DragBaseline; anchor: PlayheadAnchor } | null = null;

  const flags = () => ({ canUndo: commandHistory.canUndo(), canRedo: commandHistory.canRedo() });
  const baseFor = (commit: boolean) => commit ? get() : drag?.base;

  function restoreBase(before: DragBaseline) {
    const state = get();
    const timing = deriveTiming(before.snapshot, state, before.tempoEngine);
    set({ ...before, ...timing, durationMode: state.activeTool === 'pointer' ? before.durationMode : null,
      currentTimeSec: playheadAfterEdit(before, timing, 'time', state) });
  }

  function finish(cancel = false) {
    if (!drag) return;
    const { base, anchor } = drag;
    drag = null;
    const { snapshot, audioAsset } = get();
    if (cancel || sameValue(base.snapshot, snapshot)) {
      if (snapshot !== base.snapshot) restoreBase(base);
      return;
    }
    commandHistory.push({ snapshot, audioAsset, anchor });
    set(flags());
  }

  function apply(snapshot: EditableProjectSnapshot, options: EditOptions = {}) {
    const { commit = true, anchor = 'time', engine, fixedFrameId, patch } = options;
    if (commit && drag) finish();
    const base = baseFor(commit);
    if (!base) return;
    const state = get();
    const { audioAsset = state.audioAsset } = options;
    if (commit && state.audioAsset === audioAsset && sameValue(snapshot, state.snapshot)) {
      // 已在边界继续输入超限值时，仍需解释为何没有变化，但不新增撤销记录。
      if (patch?.statusNotice) set({ statusNotice: patch.statusNotice });
      return;
    }
    const timing = deriveTiming(snapshot, state, engine);
    if (commit) commandHistory.push({ snapshot, audioAsset, anchor });
    else if (drag) drag.anchor = anchor;
    set({
      snapshot, audioAsset, scoreBundle: options.scoreBundle ?? state.scoreBundle, ...timing, ...flags(),
      currentTimeSec: playheadAfterEdit(base, timing, anchor, state),
      timelineViewStartSec: anchor === 'beat' && fixedFrameId
        ? keepFrameInPlace(base, timing.tempoEngine, fixedFrameId, state)
        : state.timelineViewStartSec,
      ...patch
    });
  }

  function restoreHistory(action: 'undo' | 'redo') {
    if (drag) return finish(true);
    if (action === 'undo' ? !commandHistory.canUndo() : !commandHistory.canRedo()) return;
    const state = get();
    const from = commandHistory.current;
    const to = commandHistory[action]();
    const { snapshot } = to;
    const anchor = (action === 'undo' ? from : to).anchor;
    const applied = { snapshot, audioAsset: to.audioAsset, ...deriveTiming(snapshot, state), ...flags() };
    const previous = state.snapshot.keyframes.find(k => k.id === state.selectedKeyframeId);
    const selected = snapshot.keyframes.find(k => k.id === state.selectedKeyframeId);
    let timelineViewStartSec = state.timelineViewStartSec;
    if (selected && previous) {
      if (selected.beat !== previous.beat && snapshot.measures === state.snapshot.measures) {
        timelineViewStartSec = revealTimelineTime(state, applied.tempoEngine.beatToTimeSec(selected.beat));
      } else if (anchor === 'beat' && selected.beat === previous.beat) {
        timelineViewStartSec = keepFrameInPlace(state, applied.tempoEngine, selected.id, state);
      }
    }
    set({
      ...applied,
      scoreBundle: state.scoreBundle && snapshot.playOrder !== state.snapshot.playOrder
        ? playbackScore(state.scoreBundle, snapshot.playOrder) : state.scoreBundle,
      isDecodingAudio: false,
      statusNotice: null,
      isPlaying: false,
      auditionEndSec: null,
      currentTimeSec: playheadAfterEdit(state, applied, anchor, state),
      ...selectTempoSide(state, selected?.id ?? null, state.selectedSide, snapshot.keyframes),
      timelineViewStartSec
    });
  }

  function reset({ snapshot, audioAsset }: LoadedProject) {
    drag = null;
    commandHistory.reset({ snapshot, audioAsset, anchor: 'time' });
  }

  function beginInteractiveEdit() {
    if (drag) return;
    const { snapshot, tempoEngine, timelineViewStartSec, currentTimeSec, statusNotice,
      selectedKeyframeId, selectedSide, speedEdit, durationMode, alignment } = get();
    drag = {
      base: { snapshot, tempoEngine, timelineViewStartSec, currentTimeSec, statusNotice,
        selectedKeyframeId, selectedSide, speedEdit, durationMode, alignment },
      anchor: 'time'
    };
  }

  return { apply, baseFor, reset, restoreBase, restoreHistory,
    committed: () => commandHistory.current.snapshot,
    isDragging: () => drag !== null,
    beginInteractiveEdit,
    commitInteractiveEdit: () => finish(), cancelInteractiveEdit: () => finish(true) };
}
