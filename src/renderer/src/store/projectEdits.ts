import { countInQuarters } from '@core/audio/mixSettings';
import { CommandHistory } from '@core/history/commandHistory';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import { computeRenderTimeBounds } from '@core/tempo/renderBounds';
import { TempoMap } from '@core/tempo/tempoMap';
import { timeToTimelineX } from '@core/timeline/magneticSnap';
import { selectTempoSide, type TempoSelection } from './tempoSelection';
import type { ProjectAccess, ProjectStoreState } from './projectStore';
import type { LoadedProject } from './projectFiles';

// 撤销和重做沿用原操作的定位规则。调速与对轨均保留拍点，只有调速需要跟随关键帧平移。
export type EditKind = 'tempo' | 'alignment' | 'other';
type ProjectRevision = Pick<LoadedProject, 'snapshot' | 'audioAsset'> & { editKind: EditKind };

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

// 暂停时按旧速度找回拍点，再按新速度求秒数。播放中和谱外录音保留原时钟。
function playheadAfterEdit(
  before: DragBaseline, after: Pick<ProjectStoreState, 'tempoEngine' | 'renderStartSec' | 'renderEndSec'>, editKind: EditKind, state: ProjectStoreState
): number {
  const { tempoEngine: old, snapshot, currentTimeSec: time } = before;
  let next = state.isPlaying ? state.currentTimeSec : time;
  if (!state.isPlaying && editKind !== 'other' && time <= old.getScoreEndTimeSec()) {
    const inScore = time >= 0 || (snapshot.countInEnabled &&
      time >= old.beatToTimeSec(-countInQuarters(snapshot)));
    if (inScore) next = after.tempoEngine.beatToTimeSec(old.timeSecToBeat(time));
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
    snapshot.keyframes === previous.snapshot.keyframes;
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
  editKind?: EditKind;
  engine?: TempoMap;
  fixedFrameId?: string | null;
  audioAsset?: ProjectRevision['audioAsset'];
  patch?: Partial<TempoSelection & Pick<ProjectStoreState, 'statusNotice' | 'isDecodingAudio'>>;
}

export type ProjectEdits = ReturnType<typeof createProjectEdits>;

export function createProjectEdits({ get, set }: ProjectAccess, empty: EditableProjectSnapshot) {
  // 同一段录音的所有编辑共用解码结果。切谱、清空重做分支或历史出栈后可释放。
  const commandHistory = new CommandHistory<ProjectRevision>({
    initialState: { snapshot: empty, audioAsset: null, editKind: 'other' }
  });
  let drag: { base: DragBaseline; editKind: EditKind } | null = null;

  const flags = () => ({ canUndo: commandHistory.canUndo(), canRedo: commandHistory.canRedo() });
  const baseFor = (commit: boolean) => commit ? get() : drag?.base;

  function restoreBase(before: DragBaseline) {
    const timing = deriveTiming(before.snapshot, get(), before.tempoEngine);
    set({ ...before, ...timing, currentTimeSec: playheadAfterEdit(before, timing, 'other', get()) });
  }

  function finish(cancel = false) {
    if (!drag) return;
    const { base, editKind } = drag;
    drag = null;
    const { snapshot, audioAsset } = get();
    if (cancel || sameValue(base.snapshot, snapshot)) {
      if (snapshot !== base.snapshot) restoreBase(base);
      return;
    }
    commandHistory.push({ snapshot, audioAsset, editKind });
    set(flags());
  }

  function apply(snapshot: EditableProjectSnapshot, options: EditOptions = {}) {
    const { commit = true, editKind = 'other', engine, fixedFrameId, patch } = options;
    if (commit && drag) finish();
    const base = baseFor(commit);
    if (!base) return;
    const state = get();
    const { audioAsset = state.audioAsset } = options;
    if (commit && state.audioAsset === audioAsset && sameValue(snapshot, state.snapshot)) return;
    const timing = deriveTiming(snapshot, state, engine);
    if (commit) commandHistory.push({ snapshot, audioAsset, editKind });
    else if (drag) drag.editKind = editKind;
    set({
      snapshot, audioAsset, ...timing, ...flags(),
      currentTimeSec: playheadAfterEdit(base, timing, editKind, state),
      timelineViewStartSec: fixedFrameId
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
    const editKind = (action === 'undo' ? from : to).editKind;
    const applied = { snapshot, audioAsset: to.audioAsset, ...deriveTiming(snapshot, state), ...flags() };
    const previous = state.snapshot.keyframes.find(k => k.id === state.selectedKeyframeId);
    const selected = snapshot.keyframes.find(k => k.id === state.selectedKeyframeId);
    const keep = editKind === 'tempo' && selected && selected.beat === previous?.beat;
    set({
      ...applied,
      isDecodingAudio: false,
      statusNotice: null,
      isPlaying: false,
      auditionEndSec: null,
      currentTimeSec: playheadAfterEdit(state, applied, editKind, state),
      ...selectTempoSide(state, selected?.id ?? null, state.selectedSide),
      timelineViewStartSec: keep
        ? keepFrameInPlace(state, applied.tempoEngine, selected.id, state)
        : state.timelineViewStartSec
    });
  }

  function reset({ snapshot, audioAsset }: LoadedProject) {
    drag = null;
    commandHistory.reset({ snapshot, audioAsset, editKind: 'other' });
  }

  function beginInteractiveEdit() {
    if (drag) return;
    const { snapshot, tempoEngine, timelineViewStartSec, currentTimeSec, statusNotice,
      selectedKeyframeId, selectedSide, speedEdit, alignment } = get();
    drag = {
      base: { snapshot, tempoEngine, timelineViewStartSec, currentTimeSec, statusNotice,
        selectedKeyframeId, selectedSide, speedEdit, alignment },
      editKind: 'other'
    };
  }

  return { apply, baseFor, reset, restoreBase, restoreHistory,
    committed: () => commandHistory.current.snapshot,
    isDragging: () => drag !== null,
    beginInteractiveEdit,
    commitInteractiveEdit: () => finish(), cancelInteractiveEdit: () => finish(true) };
}
