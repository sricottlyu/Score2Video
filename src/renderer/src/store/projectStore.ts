import { emptySelection, selectTempoSide, type TempoSelection } from './tempoSelection';
import { create } from 'zustand';
import type { WaveformPeakData } from '@core/audio/waveformPeaks';
import { CommandHistory } from '@core/history/commandHistory';
import {
  S2V_PROJECT_FORMAT,
  S2V_PROJECT_VERSION,
  clampAudioGainDb,
  parseS2vProject,
  serializeS2vProject,
  type EditableProjectSnapshot,
  type ExternalAudioSnapshot,
  type S2vProjectDocument,
  type ThemePreset,
  type VideoMode,
  type VisualAppearanceState
} from '@core/project/s2vProjectFile';
import {
  loadAndPrepareAlphaTex,
  loadAndPrepareScore,
  type LoadedScoreBundle,
  type StaffDisplayMode
} from '@core/score/scoreLoader';
import { DEFAULT_ANCHOR_RATIO, clampAnchorRatio } from '@core/spatial/playheadChoreography';
import { isUniform, type Alignment, type SpeedEdit, type SpeedSide } from '@core/tempo/tempoSegment';
import type { BezierControlPoints, BezierPresetName } from '@core/tempo/cubicBezier';
import { computeRenderTimeBounds } from '@core/tempo/renderBounds';
import {
  TempoMapEngine,
  clampBpm
} from '@core/tempo/tempoMap';
import {
  DEFAULT_PX_PER_SEC,
  clampTimelineZoom,
  timelineMinTime,
  timeToTimelineX,
  roundToMs
} from '@core/timeline/magneticSnap';
import {
  decodeAudioFileBytes,
  startSyncedExternalAudio,
  stopExternalAudio,
  updatePlayingExternalAudioGain
} from '@renderer/audio/externalAudioPlayer';
import { DEMO_ROCK_SCORE_TEX } from '@renderer/sample/demoRockScore';

export type {
  EditableProjectSnapshot,
  ExternalAudioSnapshot,
  ThemePreset,
  VideoMode,
  VisualAppearanceState
};

export type TimelineToolMode = 'pointer' | 'barline';

export const THEME_PRESETS: Record<
  Exclude<ThemePreset, 'custom'>,
  Pick<
    VisualAppearanceState,
    'backgroundColor' | 'backdropCardColor' | 'staffLineColor' | 'noteAndTabColor' | 'cursorColor' | 'highlightColor'
  >
> = {
  lightPaper: {
    backgroundColor: '#f4f4f2',
    backdropCardColor: '#ffffff',
    staffLineColor: '#9095a0',
    noteAndTabColor: '#16181d',
    cursorColor: '#2563eb',
    highlightColor: 'rgba(250, 204, 21, 0.24)'
  },
  darkStudio: {
    backgroundColor: '#12151c',
    backdropCardColor: '#181c26',
    staffLineColor: '#5c6475',
    noteAndTabColor: '#f1f5f9',
    cursorColor: '#38bdf8',
    highlightColor: 'rgba(56, 189, 248, 0.18)'
  }
};

const INITIAL_VISUAL_STATE: VisualAppearanceState = {
  videoMode: 'fullscreen',
  scrollMappingMode: 'measureUniform',
  anchorRatio: DEFAULT_ANCHOR_RATIO,
  showMeasureHighlight: true,
  showPinnedTrackBadges: true,
  overlayBackdropOpacity: 0.70,
  themePreset: 'lightPaper',
  ...THEME_PRESETS.lightPaper
};

function createEmptySnapshot(): EditableProjectSnapshot {
  return {
    visibleTrackIndices: [],
    trackStaffModes: {},
    initialBpm: 120,
    openingNumerator: 4,
    openingDenominator: 4,
    measures: [],
    keyframes: [],
    countInEnabled: true,
    countInBars: 1,
    externalAudio: null,
    visual: { ...INITIAL_VISUAL_STATE }
  };
}

function buildEngineFromSnapshot(snap: EditableProjectSnapshot): TempoMapEngine {
  return new TempoMapEngine({ measures: snap.measures, keyframes: snap.keyframes });
}

function computePlaybackBounds(snap: EditableProjectSnapshot, engine: TempoMapEngine) {
  const countIn = engine.computeCountInWindow(snap.countInBars);
  const scoreEnd = engine.getScoreEndTimeSec();
  const bounds = computeRenderTimeBounds({
    countInEnabled: snap.countInEnabled,
    countInDurationSec: countIn.countInDurationSec,
    scoreEndTimeSec: scoreEnd,
    synthEnabled: false,
    externalAudio: snap.externalAudio ?? undefined
  });
  return {
    renderStartSec: bounds.renderStartSec,
    renderEndSec: bounds.renderEndSec,
    scoreEndTimeSec: scoreEnd,
    effectiveAudioWindow: bounds.effectiveAudioWindow
  };
}

// 撤销和重做沿用原操作的定位规则。调速与对轨均保留拍点，只有调速需要跟随关键帧平移。
type EditKind = 'tempo' | 'alignment' | 'other';
type ProjectRevision = { snapshot: EditableProjectSnapshot; editKind: EditKind };
const commandHistory = new CommandHistory<ProjectRevision>({
  initialState: { snapshot: createEmptySnapshot(), editKind: 'other' },
  maxDepth: 100
});

// 交互式连续拖拽的起点基线，用于松手时合并为单条撤回快照
type DragBaseline = TempoSelection & Pick<ProjectStoreState,
  'snapshot' | 'tempoEngine' | 'timelineViewStartSec' | 'currentTimeSec' | 'statusNotice'>;
let drag: { base: DragBaseline; editKind: EditKind } | null = null;

export interface ProjectStoreState extends TempoSelection {
  scoreBundle: LoadedScoreBundle | null;
  fileName: string | null;
  scoreFilePath: string | null;
  isDemoScore: boolean;
  loadError: string | null;
  statusNotice: string | null;
  initialBpmDetected: boolean;
  snapshot: EditableProjectSnapshot;
  tempoEngine: TempoMapEngine;
  renderStartSec: number;
  renderEndSec: number;
  scoreEndTimeSec: number;
  effectiveAudioWindow: { startSec: number; endSec: number } | null;

  isPlaying: boolean;
  currentTimeSec: number;
  auditionEndSec: number | null;
  videoPreviewSnapToken: number;
  activeTool: TimelineToolMode;
  snapEnabled: boolean;
  timelineViewStartSec: number;
  timelinePxPerSec: number;
  timelineWidthPx: number;

  externalAudioBuffer: AudioBuffer | null;
  externalAudioPeaks: WaveformPeakData | null;
  isDecodingAudio: boolean;

  canUndo: boolean;
  canRedo: boolean;

  clearNotice: () => void;
  loadScoreBytes: (bytes: Uint8Array, fileName: string, filePath?: string | null) => void;
  loadDemoScore: () => void;
  toggleTrackVisibility: (trackIndex: number) => void;
  setTrackStaffMode: (trackIndex: number, mode: StaffDisplayMode) => void;
  setInitialBpm: (bpm: number) => void;
  setOpeningTimeSignature: (numerator: number, denominator: number) => void;
  setCountInEnabled: (enabled: boolean) => void;
  setCountInBars: (bars: number) => void;
  updateVisual: (patch: Partial<VisualAppearanceState>) => void;
  applyThemePreset: (preset: Exclude<ThemePreset, 'custom'>) => void;

  setCurrentTimeSec: (timeSec: number) => void;
  seekToTimeSec: (timeSec: number, options?: { fromScoreViewport?: boolean }) => void;
  togglePlay: () => void;
  stopAndReset: () => void;
  setActiveTool: (tool: TimelineToolMode) => void;
  toggleSnapEnabled: () => void;
  setSelectedKeyframeId: (id: string | null, side?: SpeedSide) => void;
  setSpeedEdit: (edit: SpeedEdit) => void;
  setAlignment: (alignment: Alignment) => void;
  setTimelineViewport: (viewStartSec: number, pxPerSec: number) => void;
  centerTimelineOnPlayhead: () => void;

  beginInteractiveEdit: () => void;
  commitInteractiveEdit: () => void;

  cancelInteractiveEdit: () => void;
  insertKeyframe: (beat: number) => void;
  editSpeed: (id: string, side: SpeedSide, edit: SpeedEdit, bpm: number, commit?: boolean) => void;
  makeSegmentUniform: (id: string, side: SpeedSide) => void;
  deleteKeyframe: (keyframeId: string) => void;
  updateKeyframeTransition: (
    keyframeId: string, mode: BezierPresetName | 'customBezier', cp?: BezierControlPoints, commit?: boolean
  ) => void;
  setMeasureTimeSignature: (measureIndex: number, numerator: number, denominator: number) => void;
  alignBarline: (index: number, time: number, options: Alignment, commit?: boolean) => void;
  startSegmentAudition: (keyframeId: string) => void;

  importExternalAudioBytes: (
    bytes: Uint8Array,
    fileName: string,
    filePath?: string | null,
    initialOffsetSec?: number
  ) => Promise<void>;
  setExternalAudioEnabled: (enabled: boolean) => void;
  removeExternalAudio: () => void;
  setExternalAudioOffsetSec: (nextOffsetSec: number, commit?: boolean) => void;
  setExternalAudioGainDb: (gainDb: number, commit?: boolean) => void;
  setKeepPreZeroAudio: (keep: boolean) => void;
  setExternalAudioTrim: (clipStartSec: number, clipEndSec: number, commit?: boolean) => void;

  saveProjectToDisk: () => Promise<void>;
  openProjectFromDisk: () => Promise<void>;
  undo: () => void;
  redo: () => void;
}

// 时间轴按秒绘制。编辑前段时，同一拍的新时间差就是视图需要平移的秒数。
// 允许首尾临时留白，否则短段大幅加速时会被滚动边界推离原来的鼠标位置。
function keepFrameInPlace(
  before: DragBaseline, after: TempoMapEngine, id: string | null, view: ProjectStoreState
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
  before: DragBaseline, after: ReturnType<typeof applyNewSnapshot>, editKind: EditKind, state: ProjectStoreState
): number {
  const { tempoEngine: old, snapshot, currentTimeSec: time } = before;
  let next = state.isPlaying ? state.currentTimeSec : time;
  if (!state.isPlaying && editKind !== 'other' && time <= old.getScoreEndTimeSec()) {
    const inScore = time >= 0 || (snapshot.countInEnabled &&
      time >= old.computeCountInWindow(snapshot.countInBars).preStartSec);
    if (inScore) next = after.tempoEngine.beatToTimeSec(old.timeSecToBeat(time));
  }
  return Math.min(after.renderEndSec, Math.max(after.renderStartSec, next));
}

function centeredTimelineStart(state: ProjectStoreState, time: number): number {
  const min = timelineMinTime(state.renderStartSec, state.snapshot.externalAudio?.offsetSec);
  return Math.max(min, time - state.timelineWidthPx / (2 * state.timelinePxPerSec));
}

function revealScoreSeek(state: ProjectStoreState, time: number): number {
  const { timelineViewStartSec: start, timelinePxPerSec: scale, timelineWidthPx: width } = state;
  const x = timeToTimelineX(time, start, scale);
  // 只在游标贴边或离屏时移动，连续点击相邻音符不打断浏览。
  return x >= 24 && x <= width - 24 ? start : centeredTimelineStart(state, time);
}

function applyNewSnapshot(
  nextSnapshot: EditableProjectSnapshot,
  pushToHistory: boolean,
  engine = buildEngineFromSnapshot(nextSnapshot),
  editKind: EditKind = 'other'
): Pick<
  ProjectStoreState,
  | 'snapshot'
  | 'tempoEngine'
  | 'renderStartSec'
  | 'renderEndSec'
  | 'scoreEndTimeSec'
  | 'effectiveAudioWindow'
  | 'canUndo'
  | 'canRedo'
> {
  if (pushToHistory) {
    commandHistory.push({ snapshot: nextSnapshot, editKind });
  }
  const bounds = computePlaybackBounds(nextSnapshot, engine);
  return {
    snapshot: nextSnapshot,
    tempoEngine: engine,
    renderStartSec: bounds.renderStartSec,
    renderEndSec: bounds.renderEndSec,
    scoreEndTimeSec: bounds.scoreEndTimeSec,
    effectiveAudioWindow: bounds.effectiveAudioWindow,
    canUndo: commandHistory.canUndo(),
    canRedo: commandHistory.canRedo()
  };
}

function syncAudioDuringPlaybackIfNeeded(state: ProjectStoreState): void {
  if (!state.isPlaying) return;
  if (state.snapshot.externalAudio?.enabled && state.externalAudioBuffer) {
    startSyncedExternalAudio({
      audioBuffer: state.externalAudioBuffer,
      currentTimeSec: state.currentTimeSec,
      offsetSec: state.snapshot.externalAudio.offsetSec,
      gainDb: state.snapshot.externalAudio.gainDb,
      effectiveWindow: state.effectiveAudioWindow,
      stopAtTimeSec: state.auditionEndSec
    });
  } else {
    stopExternalAudio();
  }
}

function initializeFromBundle(
  bundle: LoadedScoreBundle,
  fileName: string,
  prevVisual: VisualAppearanceState,
  scoreSource: { scoreFilePath: string | null; isDemoScore: boolean }
): Partial<ProjectStoreState> {
  stopExternalAudio();
  drag = null;

  const trackStaffModes: Record<number, StaffDisplayMode> = {};
  const visibleTrackIndices: number[] = [];
  for (const t of bundle.tracks) {
    trackStaffModes[t.index] = t.defaultStaffMode;
    visibleTrackIndices.push(t.index);
  }

  const firstMeasure = bundle.measures[0];
  const nextSnapshot: EditableProjectSnapshot = {
    visibleTrackIndices,
    trackStaffModes,
    initialBpm: bundle.initialBpm,
    openingNumerator: firstMeasure?.numerator ?? 4,
    openingDenominator: firstMeasure?.denominator ?? 4,
    measures: bundle.measures,
    keyframes: bundle.initialKeyframes,
    countInEnabled: true,
    countInBars: 1,
    externalAudio: null,
    visual: { ...prevVisual }
  };

  commandHistory.reset({ snapshot: nextSnapshot, editKind: 'other' });
  const engine = buildEngineFromSnapshot(nextSnapshot);
  const bounds = computePlaybackBounds(nextSnapshot, engine);

  return {
    scoreBundle: bundle,
    fileName,
    scoreFilePath: scoreSource.scoreFilePath,
    isDemoScore: scoreSource.isDemoScore,
    loadError: null,
    statusNotice: null,
    initialBpmDetected: bundle.initialBpmDetected,
    snapshot: nextSnapshot,
    tempoEngine: engine,
    renderStartSec: bounds.renderStartSec,
    renderEndSec: bounds.renderEndSec,
    scoreEndTimeSec: bounds.scoreEndTimeSec,
    effectiveAudioWindow: bounds.effectiveAudioWindow,
    isPlaying: false,
    currentTimeSec: bounds.renderStartSec,
    auditionEndSec: null,
    videoPreviewSnapToken: 0,
    activeTool: 'pointer',
    ...emptySelection,
    timelineViewStartSec: Math.min(bounds.renderStartSec - 0.4, -0.5),
    timelinePxPerSec: DEFAULT_PX_PER_SEC,
    externalAudioBuffer: null,
    externalAudioPeaks: null,
    isDecodingAudio: false,
    canUndo: false,
    canRedo: false
  };
}

export const useProjectStore = create<ProjectStoreState>((set, get) => {
  const empty = createEmptySnapshot();
  const initialEngine = buildEngineFromSnapshot(empty);
  const initialBounds = computePlaybackBounds(empty, initialEngine);

  // 拖动中的每次求解都读取按下时的快照，求解后的引擎直接供预览使用。
  function changeTempo(
    commit: boolean,
    change: (engine: TempoMapEngine) => Partial<ProjectStoreState> | false,
    { fixedFrameId, editKind = 'tempo' }: { fixedFrameId?: string | null; editKind?: EditKind } = {}
  ) {
    const state = get();
    const base = commit ? state : drag?.base;
    if (!state.scoreBundle || !base) return;
    const engine = buildEngineFromSnapshot(base.snapshot);
    const patch = change(engine);
    if (!patch) return;
    const keyframes = engine.getKeyframes();
    const next = { ...base.snapshot, keyframes, initialBpm: keyframes[0]?.rightBpm ?? null };
    if (!commit && drag) drag.editKind = editKind;
    const applied = applyNewSnapshot(next, commit, engine, editKind);
    set({
      ...applied,
      timelineViewStartSec: fixedFrameId ? keepFrameInPlace(base, engine, fixedFrameId, state) : state.timelineViewStartSec,
      currentTimeSec: playheadAfterEdit(base, applied, editKind, state),
      ...patch
    });
    syncAudioDuringPlaybackIfNeeded(get());
  }

  // 对轨拖回起点和按 Esc 共用快照还原。前者保留这次手势，允许继续往另一侧拖。
  function restoreDragBase(before: DragBaseline) {
    const applied = applyNewSnapshot(before.snapshot, false, before.tempoEngine);
    set({ ...before, ...applied, currentTimeSec: playheadAfterEdit(before, applied, 'other', get()) });
    syncAudioDuringPlaybackIfNeeded(get());
  }

  function restoreHistory(action: 'undo' | 'redo') {
    if (action === 'undo' ? !commandHistory.canUndo() : !commandHistory.canRedo()) return;
    stopExternalAudio();
    drag = null;
    const state = get();
    const from = commandHistory.current;
    const to = commandHistory[action]();
    const { snapshot } = to;
    const editKind = (action === 'undo' ? from : to).editKind;
    const applied = applyNewSnapshot(snapshot, false);
    const previous = state.snapshot.keyframes.find(k => k.id === state.selectedKeyframeId);
    const selected = snapshot.keyframes.find(k => k.id === state.selectedKeyframeId);
    const keep = editKind === 'tempo' && selected && selected.beat === previous?.beat;
    set({
      ...applied,
      isPlaying: false,
      auditionEndSec: null,
      currentTimeSec: playheadAfterEdit(state, applied, editKind, state),
      ...selectTempoSide(state, selected?.id ?? null, state.selectedSide),
      timelineViewStartSec: keep
        ? keepFrameInPlace(state, applied.tempoEngine, selected.id, state)
        : state.timelineViewStartSec
    });
  }

  return {
    scoreBundle: null,
    fileName: null,
    scoreFilePath: null,
    isDemoScore: false,
    loadError: null,
    statusNotice: null,
    initialBpmDetected: true,
    snapshot: empty,
    tempoEngine: initialEngine,
    renderStartSec: initialBounds.renderStartSec,
    renderEndSec: initialBounds.renderEndSec,
    scoreEndTimeSec: initialBounds.scoreEndTimeSec,
    effectiveAudioWindow: initialBounds.effectiveAudioWindow,
    isPlaying: false,
    currentTimeSec: 0,
    auditionEndSec: null,
    videoPreviewSnapToken: 0,
    activeTool: 'pointer',
    snapEnabled: true,
    ...emptySelection,
    timelineViewStartSec: -0.5,
    timelinePxPerSec: DEFAULT_PX_PER_SEC,
    timelineWidthPx: 960,
    externalAudioBuffer: null,
    externalAudioPeaks: null,
    isDecodingAudio: false,
    canUndo: false,
    canRedo: false,

    clearNotice: () => set({ statusNotice: null }),

    loadScoreBytes: (bytes, fileName, filePath = null) => {
      try {
        const bundle = loadAndPrepareScore(bytes);
        set((state) =>
          initializeFromBundle(bundle, fileName, state.snapshot.visual, {
            scoreFilePath: filePath,
            isDemoScore: false
          })
        );
      } catch (err) {
        set({
          loadError: err instanceof Error ? err.message : '曲谱解析失败，请检查文件是否损坏。'
        });
      }
    },

    loadDemoScore: () => {
      try {
        const bundle = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX);
        set((state) =>
          initializeFromBundle(bundle, 'Midnight Riff (内置摇滚示例)', state.snapshot.visual, {
            scoreFilePath: null,
            isDemoScore: true
          })
        );
      } catch (err) {
        set({
          loadError: err instanceof Error ? err.message : '内置示例加载失败。'
        });
      }
    },

    toggleTrackVisibility: (trackIndex) => {
      const state = get();
      const exists = state.snapshot.visibleTrackIndices.includes(trackIndex);
      if (exists && state.snapshot.visibleTrackIndices.length <= 1) return;

      const nextIndices = exists
        ? state.snapshot.visibleTrackIndices.filter((idx) => idx !== trackIndex)
        : [...state.snapshot.visibleTrackIndices, trackIndex].sort((a, b) => a - b);

      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        visibleTrackIndices: nextIndices
      };
      set(applyNewSnapshot(nextSnap, true));
    },

    setTrackStaffMode: (trackIndex, mode) => {
      const state = get();
      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        trackStaffModes: {
          ...state.snapshot.trackStaffModes,
          [trackIndex]: mode
        }
      };
      set(applyNewSnapshot(nextSnap, true));
    },

    setInitialBpm: bpm => {
      if (!Number.isFinite(bpm)) return;
      const safeBpm = clampBpm(bpm);
      changeTempo(true, engine => {
        const [start, end] = engine.getKeyframes();
        if (!start || !end) return false;
        engine.editSpeed(start.id, 'right', isUniform(start, end) ? 'span' : 'point', safeBpm);
        return {};
      });
    },

    setOpeningTimeSignature: (numerator, denominator) => {
      get().setMeasureTimeSignature(0, numerator, denominator);
    },

    setCountInEnabled: (enabled) => {
      const state = get();
      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        countInEnabled: enabled
      };
      const applied = applyNewSnapshot(nextSnap, true);
      const clampedTime = Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, state.currentTimeSec));
      set({ ...applied, currentTimeSec: clampedTime });
      syncAudioDuringPlaybackIfNeeded(get());
    },

    setCountInBars: (bars) => {
      const state = get();
      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        countInBars: Math.min(4, Math.max(1, Math.round(bars)))
      };
      const applied = applyNewSnapshot(nextSnap, true);
      const clampedTime = Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, state.currentTimeSec));
      set({ ...applied, currentTimeSec: clampedTime });
      syncAudioDuringPlaybackIfNeeded(get());
    },

    updateVisual: (patch) => {
      const state = get();
      const merged: VisualAppearanceState = {
        ...state.snapshot.visual,
        ...patch
      };
      if (patch.anchorRatio !== undefined) {
        merged.anchorRatio = clampAnchorRatio(patch.anchorRatio);
      }
      if (patch.overlayBackdropOpacity !== undefined) {
        merged.overlayBackdropOpacity = Math.min(1, Math.max(0, patch.overlayBackdropOpacity));
      }
      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        visual: merged
      };
      set(applyNewSnapshot(nextSnap, true));
    },

    applyThemePreset: (preset) => {
      const state = get();
      const colors = THEME_PRESETS[preset];
      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        visual: {
          ...state.snapshot.visual,
          themePreset: preset,
          ...colors
        }
      };
      set(applyNewSnapshot(nextSnap, true));
    },

    setCurrentTimeSec: (timeSec) => {
      const state = get();
      const clamped = Math.min(state.renderEndSec, Math.max(state.renderStartSec, timeSec));
      set({ currentTimeSec: clamped });
    },

    seekToTimeSec: (timeSec, options) => {
      const state = get();
      const clamped = Math.min(state.renderEndSec, Math.max(state.renderStartSec, timeSec));
      const fromScoreViewport = options?.fromScoreViewport === true;
      set({
        currentTimeSec: clamped,
        ...(fromScoreViewport ? { timelineViewStartSec: revealScoreSeek(state, clamped) }
          : { videoPreviewSnapToken: state.videoPreviewSnapToken + 1 }),
        ...(state.auditionEndSec !== null && !state.isPlaying ? { auditionEndSec: null } : {})
      });
      syncAudioDuringPlaybackIfNeeded(get());
    },

    togglePlay: () => {
      const state = get();
      if (!state.scoreBundle || state.snapshot.initialBpm === null) return;

      if (state.isPlaying) {
        stopExternalAudio();
        set({ isPlaying: false, auditionEndSec: null });
        return;
      }

      const startAt =
        state.currentTimeSec >= state.renderEndSec - 0.02
          ? state.renderStartSec
          : state.currentTimeSec;
      set({
        currentTimeSec: startAt,
        isPlaying: true,
        auditionEndSec: null,
        videoPreviewSnapToken: state.videoPreviewSnapToken + 1
      });

      if (state.snapshot.externalAudio?.enabled && state.externalAudioBuffer) {
        startSyncedExternalAudio({
          audioBuffer: state.externalAudioBuffer,
          currentTimeSec: startAt,
          offsetSec: state.snapshot.externalAudio.offsetSec,
          gainDb: state.snapshot.externalAudio.gainDb,
          effectiveWindow: state.effectiveAudioWindow
        });
      }
    },

    stopAndReset: () => {
      const state = get();
      stopExternalAudio();
      set({
        isPlaying: false,
        auditionEndSec: null,
        videoPreviewSnapToken: state.videoPreviewSnapToken + 1,
        currentTimeSec: state.renderStartSec
      });
    },

    setActiveTool: (tool) => {
      const state = get();
      if (tool === 'barline' && (!state.scoreBundle || state.snapshot.initialBpm === null)) {
        return;
      }
      set({ activeTool: tool });
    },

    toggleSnapEnabled: () => {
      set((state) => ({ snapEnabled: !state.snapEnabled }));
    },

    setSelectedKeyframeId: (id, side = 'right') => {
      const state = get();
      const k = state.snapshot.keyframes.find(frame => frame.id === id);
      const validSide = k?.leftBpm === undefined ? 'right' : k.rightBpm === undefined ? 'left' : side;
      set(selectTempoSide(state, k?.id ?? null, validSide));
    },
    setSpeedEdit: speedEdit => set({ speedEdit }),
    setAlignment: alignment => set({ alignment }),

    setTimelineViewport: (viewStartSec, pxPerSec) => {
      set({
        timelineViewStartSec: viewStartSec,
        timelinePxPerSec: clampTimelineZoom(pxPerSec)
      });
    },

    centerTimelineOnPlayhead: () => {
      set(state => ({ timelineViewStartSec: centeredTimelineStart(state, state.currentTimeSec) }));
    },

    beginInteractiveEdit: () => {
      const { snapshot, tempoEngine, timelineViewStartSec, currentTimeSec, statusNotice,
        selectedKeyframeId, selectedSide, speedEdit, alignment } = get();
      drag = {
        base: { snapshot, tempoEngine, timelineViewStartSec, currentTimeSec, statusNotice,
          selectedKeyframeId, selectedSide, speedEdit, alignment },
        editKind: 'other'
      };
    },

    commitInteractiveEdit: () => {
      if (!drag) return;
      const current = get().snapshot;
      if (current !== drag.base.snapshot) {
        commandHistory.push({ snapshot: current, editKind: drag.editKind });
        set({ canUndo: commandHistory.canUndo(), canRedo: commandHistory.canRedo() });
      }
      drag = null;
    },

    cancelInteractiveEdit: () => {
      if (!drag) return;
      const before = drag.base;
      drag = null;
      restoreDragBase(before);
    },

    insertKeyframe: beat => {
      const state = get();
      if (state.snapshot.initialBpm === null || !state.scoreBundle) return;
      const clamped = Math.max(0, Math.min(beat, state.tempoEngine.getTotalBeats()));
      const existing = state.snapshot.keyframes.find(k => Math.abs(k.beat - clamped) < 1e-8);
      if (existing) return state.setSelectedKeyframeId(existing.id);
      changeTempo(true, engine => selectTempoSide(state, engine.insertKeyframe(clamped), 'right'));
    },

    editSpeed: (id, side, edit, bpm, commit = true) => {
      changeTempo(commit, engine => engine.editSpeed(id, side, edit, bpm) && {}, { fixedFrameId: id });
    },

    makeSegmentUniform: (id, side) => {
      changeTempo(true, engine => engine.makeSegmentUniform(id, side) && {}, { fixedFrameId: id });
    },

    deleteKeyframe: id => {
      changeTempo(true, engine => engine.deleteTempoKeyframe(id) && emptySelection);
    },

    updateKeyframeTransition: (id, mode, cp, commit = true) => {
      changeTempo(commit, engine => engine.setCurve(id, mode, cp) && {}, { fixedFrameId: get().selectedKeyframeId });
    },

    setMeasureTimeSignature: (measureIndex, numerator, denominator) => {
      const { snapshot, currentTimeSec } = get();
      const num = Math.min(32, Math.max(1, Math.round(numerator)));
      const den = [1, 2, 4, 8, 16].includes(denominator) ? denominator : 4;
      const engine = buildEngineFromSnapshot(snapshot);
      engine.applyTimeSignatureOverride(measureIndex, num, den);
      const applied = applyNewSnapshot({
        ...snapshot,
        openingNumerator: measureIndex === 0 ? num : snapshot.openingNumerator,
        openingDenominator: measureIndex === 0 ? den : snapshot.openingDenominator,
        measures: engine.getMeasures(),
        keyframes: snapshot.initialBpm === null ? [] : engine.getKeyframes()
      }, true, engine);
      set({ ...applied, currentTimeSec: Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, currentTimeSec)) });
      syncAudioDuringPlaybackIfNeeded(get());
    },

    alignBarline: (index, time, options, commit = true) => {
      const state = get();
      const base = commit ? state : drag?.base;
      if (!base || base.snapshot.initialBpm === null || !Number.isFinite(time)) return;
      const original = base.tempoEngine.beatToTimeSec(base.tempoEngine.getBarStartBeat(index));
      // 右键输入框展示到毫秒，确认原值不能改变底层时刻。拖动全程使用原始时间加鼠标位移。
      const target = commit ? roundToMs(time) : time;
      if (target === (commit ? Number(original.toFixed(3)) : original)) {
        if (!commit && state.snapshot !== base.snapshot) restoreDragBase(base);
        return;
      }
      changeTempo(commit, engine => {
        const result = engine.alignBarline(index, target, options);
        if (!result) return false;
        return {
          ...selectTempoSide(base, result.id, 'left'),
          statusNotice: result.limited ? '已达到当前速度范围的边界。' : null
        };
      }, { editKind: 'alignment' });
    },

    startSegmentAudition: (keyframeId) => {
      const state = get();
      if (!state.scoreBundle || state.snapshot.initialBpm === null) return;

      const idx = state.snapshot.keyframes.findIndex((k) => k.id === keyframeId);
      if (idx < 0 || idx >= state.snapshot.keyframes.length - 1) return;

      const kf = state.snapshot.keyframes[idx];
      const nextKf = state.snapshot.keyframes[idx + 1];
      const win = state.tempoEngine.computeAuditionWindow(kf.beat, nextKf.beat);
      const startSec = state.tempoEngine.beatToTimeSec(win.startBeat);
      const endSec = state.tempoEngine.beatToTimeSec(win.endBeat);

      set({
        currentTimeSec: startSec,
        isPlaying: true,
        auditionEndSec: endSec,
        videoPreviewSnapToken: state.videoPreviewSnapToken + 1
      });

      if (state.snapshot.externalAudio?.enabled && state.externalAudioBuffer) {
        startSyncedExternalAudio({
          audioBuffer: state.externalAudioBuffer,
          currentTimeSec: startSec,
          offsetSec: state.snapshot.externalAudio.offsetSec,
          gainDb: state.snapshot.externalAudio.gainDb,
          effectiveWindow: state.effectiveAudioWindow,
          stopAtTimeSec: endSec
        });
      }
    },

    importExternalAudioBytes: async (bytes, fileName, filePath = null, initialOffsetSec = 0) => {
      const state = get();
      if (!state.scoreBundle) return;

      stopExternalAudio();
      set({ isDecodingAudio: true, loadError: null, statusNotice: null });

      try {
        const decoded = await decodeAudioFileBytes(bytes);
        const durationSec = roundToMs(decoded.peaks.durationSec);
        const safeOffset = roundToMs(Number.isFinite(initialOffsetSec) ? initialOffsetSec : 0);
        const current = get();
        const nextAudio: ExternalAudioSnapshot = {
          filePath,
          fileName,
          durationSec,
          sampleRate: decoded.peaks.sampleRate,
          enabled: true,
          offsetSec: safeOffset,
          gainDb: 0,
          keepPreZeroAudio: false,
          clipStartSec: safeOffset,
          clipEndSec: roundToMs(safeOffset + durationSec)
        };

        const nextSnap: EditableProjectSnapshot = {
          ...current.snapshot,
          externalAudio: nextAudio
        };
        const applied = applyNewSnapshot(nextSnap, true);
        set({
          ...applied,
          externalAudioBuffer: decoded.audioBuffer,
          externalAudioPeaks: decoded.peaks,
          isDecodingAudio: false,
          isPlaying: false,
          auditionEndSec: null,
          statusNotice: `已导入外部音频：${fileName}（起始位置 ${safeOffset >= 0 ? '+' : ''}${safeOffset.toFixed(3)}s）`
        });
      } catch (err) {
        set({
          isDecodingAudio: false,
          loadError: err instanceof Error ? `音频解码失败：${err.message}` : '音频解码失败，请确认文件格式未损坏。'
        });
      }
    },

    setExternalAudioEnabled: (enabled) => {
      const state = get();
      if (!state.snapshot.externalAudio) return;

      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        externalAudio: {
          ...state.snapshot.externalAudio,
          enabled
        }
      };
      const applied = applyNewSnapshot(nextSnap, true);
      const clampedTime = Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, state.currentTimeSec));
      set({ ...applied, currentTimeSec: clampedTime });
      syncAudioDuringPlaybackIfNeeded(get());
    },

    removeExternalAudio: () => {
      const state = get();
      if (!state.snapshot.externalAudio) return;
      stopExternalAudio();

      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        externalAudio: null
      };
      const applied = applyNewSnapshot(nextSnap, true);
      const clampedTime = Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, state.currentTimeSec));
      set({
        ...applied,
        currentTimeSec: clampedTime,
        externalAudioBuffer: null,
        externalAudioPeaks: null,
        statusNotice: '已移除外部音频轨道。'
      });
    },

    setExternalAudioOffsetSec: (nextOffsetSec, commit = true) => {
      const state = get();
      const baseSnap = !commit && drag ? drag.base.snapshot : state.snapshot;
      const prev = baseSnap.externalAudio;
      if (!prev || !Number.isFinite(nextOffsetSec)) return;

      const roundedOffset = roundToMs(nextOffsetSec);
      const delta = roundToMs(roundedOffset - prev.offsetSec);
      const nextAudio: ExternalAudioSnapshot = {
        ...prev,
        offsetSec: roundedOffset,
        clipStartSec: roundToMs(prev.clipStartSec + delta),
        clipEndSec: roundToMs(prev.clipEndSec + delta)
      };

      const nextSnap: EditableProjectSnapshot = {
        ...baseSnap,
        externalAudio: nextAudio
      };
      const applied = applyNewSnapshot(nextSnap, commit);
      const clampedTime = Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, state.currentTimeSec));
      set({ ...applied, currentTimeSec: clampedTime });
      syncAudioDuringPlaybackIfNeeded(get());
    },

    setExternalAudioGainDb: (gainDb, commit = true) => {
      const state = get();
      const baseSnap = !commit && drag ? drag.base.snapshot : state.snapshot;
      const prev = baseSnap.externalAudio;
      if (!prev) return;

      const safeGainDb = clampAudioGainDb(gainDb);
      const nextSnap: EditableProjectSnapshot = {
        ...baseSnap,
        externalAudio: {
          ...prev,
          gainDb: safeGainDb
        }
      };
      set(applyNewSnapshot(nextSnap, commit));
      if (state.isPlaying) {
        updatePlayingExternalAudioGain(safeGainDb);
      }
    },

    setKeepPreZeroAudio: (keep) => {
      const state = get();
      const prev = state.snapshot.externalAudio;
      if (!prev) return;

      const maxStart = Math.max(prev.offsetSec, prev.clipEndSec - 0.01);
      const nextClipStart = keep
        ? Math.max(prev.offsetSec, Math.min(maxStart, prev.clipStartSec))
        : prev.clipStartSec;

      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        externalAudio: {
          ...prev,
          keepPreZeroAudio: keep,
          clipStartSec: roundToMs(nextClipStart)
        }
      };
      const applied = applyNewSnapshot(nextSnap, true);
      const clampedTime = Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, state.currentTimeSec));
      set({ ...applied, currentTimeSec: clampedTime });
      syncAudioDuringPlaybackIfNeeded(get());
    },

    setExternalAudioTrim: (clipStartSec, clipEndSec, commit = true) => {
      const state = get();
      const baseSnap = !commit && drag ? drag.base.snapshot : state.snapshot;
      const prev = baseSnap.externalAudio;
      if (!prev) return;

      const naturalStart = prev.offsetSec;
      const naturalEnd = prev.offsetSec + prev.durationSec;
      const minGap = prev.durationSec >= 0.02 ? 0.01 : 0;

      let safeEnd = Number.isFinite(clipEndSec) ? clipEndSec : prev.clipEndSec;
      safeEnd = Math.min(naturalEnd, Math.max(naturalStart + minGap, safeEnd));

      let safeStart = Number.isFinite(clipStartSec) ? clipStartSec : prev.clipStartSec;
      if (!prev.keepPreZeroAudio) {
        safeStart = prev.clipStartSec;
      } else {
        safeStart = Math.max(naturalStart, Math.min(safeEnd - minGap, safeStart));
      }

      const nextSnap: EditableProjectSnapshot = {
        ...baseSnap,
        externalAudio: {
          ...prev,
          clipStartSec: roundToMs(safeStart),
          clipEndSec: roundToMs(safeEnd)
        }
      };
      const applied = applyNewSnapshot(nextSnap, commit);
      const clampedTime = Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, state.currentTimeSec));
      set({ ...applied, currentTimeSec: clampedTime });
      syncAudioDuringPlaybackIfNeeded(get());
    },

    saveProjectToDisk: async () => {
      const state = get();
      if (!state.scoreBundle) return;
      if (!window.score2videoApi) {
        set({ loadError: '当前环境未挂载桌面文件 API，无法保存 .s2v 工程。' });
        return;
      }

      const baseName = (state.fileName ?? 'Score2Video工程').replace(/\.[^.]+$/, '');
      const doc: S2vProjectDocument = {
        format: S2V_PROJECT_FORMAT,
        version: S2V_PROJECT_VERSION,
        savedAtIso: new Date().toISOString(),
        scoreSource: {
          kind: state.isDemoScore ? 'demo' : 'file',
          fileName: state.fileName ?? '未命名曲谱',
          filePath: state.scoreFilePath
        },
        snapshot: state.snapshot
      };

      try {
        const saved = await window.score2videoApi.saveProjectDialog({
          contentJson: serializeS2vProject(doc),
          defaultFileName: `${baseName}.s2v`
        });
        if (saved) {
          set({ loadError: null, statusNotice: `工程已保存：${saved.fileName}` });
        }
      } catch (err) {
        set({
          loadError: err instanceof Error ? `保存工程失败：${err.message}` : '保存工程失败。'
        });
      }
    },

    openProjectFromDisk: async () => {
      if (!window.score2videoApi) {
        set({ loadError: '当前环境未挂载桌面文件 API，无法打开 .s2v 工程。' });
        return;
      }

      try {
        const loaded = await window.score2videoApi.openProjectDialog();
        if (!loaded) return;

        const doc = parseS2vProject(loaded.contentJson);
        let bundle: LoadedScoreBundle;

        if (doc.scoreSource.kind === 'demo') {
          bundle = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX);
        } else if (doc.scoreSource.filePath) {
          const scorePayload = await window.score2videoApi.readFileBytes(doc.scoreSource.filePath);
          bundle = loadAndPrepareScore(scorePayload.bytes);
        } else {
          throw new Error('该工程记录的曲谱缺少本地路径，请重新导入曲谱。');
        }

        // 确保曲谱轨道数量与工程小节对应一致
        const restoredSnapshot: EditableProjectSnapshot = {
          ...doc.snapshot,
          visibleTrackIndices:
            doc.snapshot.visibleTrackIndices.length > 0
              ? doc.snapshot.visibleTrackIndices
              : bundle.tracks.map((t) => t.index)
        };

        stopExternalAudio();
        drag = null;
        commandHistory.reset({ snapshot: restoredSnapshot, editKind: 'other' });
        const engine = buildEngineFromSnapshot(restoredSnapshot);
        const bounds = computePlaybackBounds(restoredSnapshot, engine);

        let notice = `已打开工程：${loaded.fileName}`;
        let decodedAudio: { buffer: AudioBuffer; peaks: WaveformPeakData } | null = null;

        if (restoredSnapshot.externalAudio?.filePath) {
          try {
            const audioPayload = await window.score2videoApi.readAudioBytes(
              restoredSnapshot.externalAudio.filePath
            );
            const res = await decodeAudioFileBytes(audioPayload.bytes);
            decodedAudio = { buffer: res.audioBuffer, peaks: res.peaks };
          } catch {
            notice = `已打开工程：${loaded.fileName}（未找到关联的外部音频文件，请重新选择音频）`;
          }
        } else if (restoredSnapshot.externalAudio) {
          notice = `已打开工程：${loaded.fileName}（原音频未记录磁盘路径，如需播放波形请重新导入）`;
        }

        set({
          scoreBundle: bundle,
          fileName: doc.scoreSource.fileName,
          scoreFilePath: doc.scoreSource.filePath,
          isDemoScore: doc.scoreSource.kind === 'demo',
          loadError: null,
          statusNotice: notice,
          initialBpmDetected: bundle.initialBpmDetected,
          snapshot: restoredSnapshot,
          tempoEngine: engine,
          renderStartSec: bounds.renderStartSec,
          renderEndSec: bounds.renderEndSec,
          scoreEndTimeSec: bounds.scoreEndTimeSec,
          effectiveAudioWindow: bounds.effectiveAudioWindow,
          isPlaying: false,
          currentTimeSec: bounds.renderStartSec,
          auditionEndSec: null,
          activeTool: 'pointer',
          ...emptySelection,
          timelineViewStartSec: Math.min(bounds.renderStartSec - 0.4, -0.5),
          timelinePxPerSec: DEFAULT_PX_PER_SEC,
          externalAudioBuffer: decodedAudio?.buffer ?? null,
          externalAudioPeaks: decodedAudio?.peaks ?? null,
          isDecodingAudio: false,
          canUndo: false,
          canRedo: false
        });
      } catch (err) {
        set({
          loadError: err instanceof Error ? err.message : '打开工程失败，请检查文件是否完整。'
        });
      }
    },

    undo: () => restoreHistory('undo'),
    redo: () => restoreHistory('redo')
  };
});
