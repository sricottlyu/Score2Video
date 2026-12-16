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
import { BEZIER_PRESETS, type BezierControlPoints, type BezierPresetName } from '@core/tempo/cubicBezier';
import { computeRenderTimeBounds } from '@core/tempo/renderBounds';
import {
  TempoMapEngine,
  clampBpm,
  type BarlineTimeAnchor,
  type MeasureTimingInfo,
  type TempoKeyframe,
  type TempoSegmentMode
} from '@core/tempo/tempoMap';
import {
  DEFAULT_PX_PER_SEC,
  clampTimelineZoom,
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
    anchors: [],
    countInEnabled: true,
    countInBars: 1,
    externalAudio: null,
    visual: { ...INITIAL_VISUAL_STATE }
  };
}

function buildEngineFromSnapshot(snap: EditableProjectSnapshot): TempoMapEngine {
  const effectiveKeyframes: TempoKeyframe[] =
    snap.keyframes.length > 0
      ? snap.keyframes
      : [
          {
            id: 'kf-fallback',
            beat: 0,
            bpm: snap.initialBpm ?? 120,
            modeToNext: 'step',
            bezierToNext: { ...BEZIER_PRESETS.linear }
          }
        ];

  return new TempoMapEngine({
    measures: snap.measures,
    keyframes: effectiveKeyframes,
    anchors: snap.anchors,
    audioOffsetSec: snap.externalAudio?.offsetSec ?? 0
  });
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

const commandHistory = new CommandHistory<EditableProjectSnapshot>({
  initialState: createEmptySnapshot(),
  maxDepth: 100
});

// 交互式连续拖拽的起点基线，用于松手时合并为单条撤回快照
let dragBaselineSnapshot: EditableProjectSnapshot | null = null;

export interface ProjectStoreState {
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
  selectedKeyframeId: string | null;
  timelineViewStartSec: number;
  timelinePxPerSec: number;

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
  setInitialBpm: (rawValue: string) => void;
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
  setSelectedKeyframeId: (id: string | null) => void;
  setTimelineViewport: (viewStartSec: number, pxPerSec: number) => void;

  beginInteractiveEdit: () => void;
  commitInteractiveEdit: () => void;

  upsertKeyframeAtBeat: (params: {
    beat: number;
    bpm: number;
    modeToNext?: TempoSegmentMode;
    bezierToNext?: BezierControlPoints;
    commit?: boolean;
  }) => string | null;
  deleteKeyframe: (keyframeId: string) => void;
  updateKeyframeTransition: (
    keyframeId: string,
    modeToNext: TempoSegmentMode,
    bezierToNext?: BezierControlPoints,
    commit?: boolean
  ) => void;
  resetKeyframePreset: (keyframeId: string, preset: BezierPresetName) => void;
  setMeasureTimeSignature: (measureIndex: number, numerator: number, denominator: number) => void;
  dragBarlineAnchor: (measureIndex: number, targetTimeSec: number, commit?: boolean) => void;
  unlockBarlineAnchor: (measureIndex: number) => void;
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

function applyNewSnapshot(
  nextSnapshot: EditableProjectSnapshot,
  pushToHistory: boolean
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
    commandHistory.push(nextSnapshot);
  }
  const engine = buildEngineFromSnapshot(nextSnapshot);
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
  dragBaselineSnapshot = null;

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
    anchors: [],
    countInEnabled: true,
    countInBars: 1,
    externalAudio: null,
    visual: { ...prevVisual }
  };

  commandHistory.reset(nextSnapshot);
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
    selectedKeyframeId: null,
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
    selectedKeyframeId: null,
    timelineViewStartSec: -0.5,
    timelinePxPerSec: DEFAULT_PX_PER_SEC,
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

    setInitialBpm: (rawValue) => {
      const state = get();
      const trimmed = rawValue.trim();
      if (trimmed === '') {
        stopExternalAudio();
        const nextSnap: EditableProjectSnapshot = {
          ...state.snapshot,
          initialBpm: null,
          keyframes: [],
          anchors: []
        };
        set({
          ...applyNewSnapshot(nextSnap, true),
          isPlaying: false,
          auditionEndSec: null,
          activeTool: 'pointer',
          selectedKeyframeId: null
        });
        return;
      }

      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed) || parsed <= 0) return;
      const safeBpm = clampBpm(parsed);

      const engine = buildEngineFromSnapshot(state.snapshot);
      if (state.snapshot.keyframes.length === 0) {
        engine.upsertTempoKeyframe({ beat: 0, bpm: safeBpm, modeToNext: 'step' });
      } else {
        engine.setInitialBpm(safeBpm);
      }
      const updated = engine.exportSnapshot();

      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        initialBpm: safeBpm,
        keyframes: updated.keyframes,
        anchors: updated.anchors
      };
      set(applyNewSnapshot(nextSnap, true));
      syncAudioDuringPlaybackIfNeeded(get());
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
        ...(fromScoreViewport ? {} : { videoPreviewSnapToken: state.videoPreviewSnapToken + 1 }),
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

    setSelectedKeyframeId: (id) => {
      set({ selectedKeyframeId: id });
    },

    setTimelineViewport: (viewStartSec, pxPerSec) => {
      set({
        timelineViewStartSec: viewStartSec,
        timelinePxPerSec: clampTimelineZoom(pxPerSec)
      });
    },

    beginInteractiveEdit: () => {
      dragBaselineSnapshot = get().snapshot;
    },

    commitInteractiveEdit: () => {
      if (!dragBaselineSnapshot) return;
      const current = get().snapshot;
      if (current !== dragBaselineSnapshot) {
        commandHistory.push(current);
        set({
          canUndo: commandHistory.canUndo(),
          canRedo: commandHistory.canRedo()
        });
      }
      dragBaselineSnapshot = null;
    },

    upsertKeyframeAtBeat: ({ beat, bpm, modeToNext, bezierToNext, commit = true }) => {
      const state = get();
      if (!state.scoreBundle || state.snapshot.initialBpm === null) return null;

      // 连续拖拽时统一基于拖拽前纯净基线快照重算，避免逐帧累积误差
      const baseSnap = !commit && dragBaselineSnapshot ? dragBaselineSnapshot : state.snapshot;
      const engine = buildEngineFromSnapshot(baseSnap);
      const id = engine.upsertTempoKeyframe({ beat, bpm, modeToNext, bezierToNext });
      const updated = engine.exportSnapshot();
      const firstKfBpm = updated.keyframes[0]?.bpm ?? baseSnap.initialBpm;

      const nextSnap: EditableProjectSnapshot = {
        ...baseSnap,
        initialBpm: firstKfBpm,
        keyframes: updated.keyframes,
        anchors: updated.anchors
      };
      set({
        ...applyNewSnapshot(nextSnap, commit),
        selectedKeyframeId: id
      });
      syncAudioDuringPlaybackIfNeeded(get());
      return id;
    },

    deleteKeyframe: (keyframeId) => {
      const state = get();
      if (!state.scoreBundle) return;
      const engine = buildEngineFromSnapshot(state.snapshot);
      if (!engine.deleteTempoKeyframe(keyframeId)) return;

      const updated = engine.exportSnapshot();
      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        keyframes: updated.keyframes,
        anchors: updated.anchors
      };
      const applied = applyNewSnapshot(nextSnap, true);
      const clampedTime = Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, state.currentTimeSec));
      set({
        ...applied,
        currentTimeSec: clampedTime,
        selectedKeyframeId: state.selectedKeyframeId === keyframeId ? null : state.selectedKeyframeId
      });
      syncAudioDuringPlaybackIfNeeded(get());
    },

    updateKeyframeTransition: (keyframeId, modeToNext, bezierToNext, commit = true) => {
      const state = get();
      if (!state.scoreBundle || state.snapshot.initialBpm === null) return;
      const baseSnap = !commit && dragBaselineSnapshot ? dragBaselineSnapshot : state.snapshot;
      const target = baseSnap.keyframes.find((k) => k.id === keyframeId);
      if (!target) return;

      const engine = buildEngineFromSnapshot(baseSnap);
      engine.updateBezierInSpan(keyframeId, modeToNext, bezierToNext ?? target.bezierToNext);
      const updated = engine.exportSnapshot();
      const nextSnap: EditableProjectSnapshot = {
        ...baseSnap,
        initialBpm: updated.keyframes[0]?.bpm ?? baseSnap.initialBpm,
        keyframes: updated.keyframes,
        anchors: updated.anchors
      };
      set(applyNewSnapshot(nextSnap, commit));
      syncAudioDuringPlaybackIfNeeded(get());
    },

    resetKeyframePreset: (keyframeId, preset) => {
      get().updateKeyframeTransition(keyframeId, preset, { ...BEZIER_PRESETS[preset] }, true);
    },

    setMeasureTimeSignature: (measureIndex, numerator, denominator) => {
      const state = get();
      if (!state.scoreBundle) return;
      const safeNum = Math.min(32, Math.max(1, Math.round(numerator)));
      const safeDen = [1, 2, 4, 8, 16].includes(denominator) ? denominator : 4;
      const engine = buildEngineFromSnapshot(state.snapshot);
      engine.applyTimeSignatureOverride(measureIndex, safeNum, safeDen);
      const updated = engine.exportSnapshot();

      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        openingNumerator: measureIndex === 0 ? safeNum : state.snapshot.openingNumerator,
        openingDenominator: measureIndex === 0 ? safeDen : state.snapshot.openingDenominator,
        measures: updated.measures,
        anchors: updated.anchors
      };
      const applied = applyNewSnapshot(nextSnap, true);
      const clampedTime = Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, state.currentTimeSec));
      set({ ...applied, currentTimeSec: clampedTime });
      syncAudioDuringPlaybackIfNeeded(get());
    },

    dragBarlineAnchor: (measureIndex, targetTimeSec, commit = true) => {
      const state = get();
      if (!state.scoreBundle || state.snapshot.initialBpm === null) return;

      // 基于拖拽起始纯净快照计算，彻底避免连续 mousemove 产生自激震荡与音频坐标累减飞出
      const baseSnap = !commit && dragBaselineSnapshot ? dragBaselineSnapshot : state.snapshot;
      const engine = buildEngineFromSnapshot(baseSnap);
      const prevOffset = engine.getAudioOffsetSec();
      engine.applyBarlineAnchorDrag(measureIndex, roundToMs(targetTimeSec));
      const updated = engine.exportSnapshot();

      let nextAudio = baseSnap.externalAudio;
      if (measureIndex === 0 && nextAudio) {
        const delta = roundToMs(updated.audioOffsetSec - prevOffset);
        nextAudio = {
          ...nextAudio,
          offsetSec: roundToMs(nextAudio.offsetSec + delta),
          clipStartSec: roundToMs(nextAudio.clipStartSec + delta),
          clipEndSec: roundToMs(nextAudio.clipEndSec + delta)
        };
      }

      const nextSnap: EditableProjectSnapshot = {
        ...baseSnap,
        initialBpm: updated.keyframes[0]?.bpm ?? baseSnap.initialBpm,
        keyframes: updated.keyframes,
        anchors: updated.anchors,
        externalAudio: nextAudio
      };
      const applied = applyNewSnapshot(nextSnap, commit);
      const clampedTime = Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, state.currentTimeSec));
      set({ ...applied, currentTimeSec: clampedTime });
      syncAudioDuringPlaybackIfNeeded(get());
    },

    unlockBarlineAnchor: (measureIndex) => {
      const state = get();
      const exists = state.snapshot.anchors.some((a) => a.measureIndex === measureIndex);
      if (!exists) return;

      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        anchors: state.snapshot.anchors.filter((a) => a.measureIndex !== measureIndex)
      };
      set(applyNewSnapshot(nextSnap, true));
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
      const baseSnap = !commit && dragBaselineSnapshot ? dragBaselineSnapshot : state.snapshot;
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
      const baseSnap = !commit && dragBaselineSnapshot ? dragBaselineSnapshot : state.snapshot;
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
      const baseSnap = !commit && dragBaselineSnapshot ? dragBaselineSnapshot : state.snapshot;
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
        dragBaselineSnapshot = null;
        commandHistory.reset(restoredSnapshot);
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
          selectedKeyframeId: null,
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

    undo: () => {
      if (!commandHistory.canUndo()) return;
      stopExternalAudio();
      dragBaselineSnapshot = null;
      const prev = commandHistory.undo();
      const applied = applyNewSnapshot(prev, false);
      const state = get();
      const clampedTime = Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, state.currentTimeSec));
      const stillHasSelected = prev.keyframes.some((k) => k.id === state.selectedKeyframeId);
      set({
        ...applied,
        isPlaying: false,
        auditionEndSec: null,
        currentTimeSec: clampedTime,
        selectedKeyframeId: stillHasSelected ? state.selectedKeyframeId : null
      });
    },

    redo: () => {
      if (!commandHistory.canRedo()) return;
      stopExternalAudio();
      dragBaselineSnapshot = null;
      const next = commandHistory.redo();
      const applied = applyNewSnapshot(next, false);
      const state = get();
      const clampedTime = Math.min(applied.renderEndSec, Math.max(applied.renderStartSec, state.currentTimeSec));
      const stillHasSelected = next.keyframes.some((k) => k.id === state.selectedKeyframeId);
      set({
        ...applied,
        isPlaying: false,
        auditionEndSec: null,
        currentTimeSec: clampedTime,
        selectedKeyframeId: stillHasSelected ? state.selectedKeyframeId : null
      });
    }
  };
});
