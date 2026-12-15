import { create } from 'zustand';
import { CommandHistory } from '@core/history/commandHistory';
import {
  loadAndPrepareAlphaTex,
  loadAndPrepareScore,
  type LoadedScoreBundle,
  type StaffDisplayMode
} from '@core/score/scoreLoader';
import { DEFAULT_ANCHOR_RATIO, clampAnchorRatio } from '@core/spatial/playheadChoreography';
import { type ScrollMappingMode } from '@core/spatial/spatialMap';
import { BEZIER_PRESETS } from '@core/tempo/cubicBezier';
import { computeRenderTimeBounds } from '@core/tempo/renderBounds';
import {
  TempoMapEngine,
  clampBpm,
  type MeasureTimingInfo,
  type TempoKeyframe
} from '@core/tempo/tempoMap';
import { DEMO_ROCK_SCORE_TEX } from '@renderer/sample/demoRockScore';

export type VideoMode = 'fullscreen' | 'overlayStrip';
export type ThemePreset = 'lightPaper' | 'darkStudio' | 'custom';

export interface VisualAppearanceState {
  videoMode: VideoMode;
  scrollMappingMode: ScrollMappingMode;
  anchorRatio: number;
  showMeasureHighlight: boolean;
  showPinnedTrackBadges: boolean;
  overlayBackdropOpacity: number;
  themePreset: ThemePreset;
  backgroundColor: string;
  backdropCardColor: string;
  staffLineColor: string;
  noteAndTabColor: string;
  cursorColor: string;
  highlightColor: string;
}

export interface EditableProjectSnapshot {
  visibleTrackIndices: number[];
  trackStaffModes: Record<number, StaffDisplayMode>;
  initialBpm: number | null;
  openingNumerator: number;
  openingDenominator: number;
  measures: MeasureTimingInfo[];
  keyframes: TempoKeyframe[];
  countInEnabled: boolean;
  countInBars: number;
  visual: VisualAppearanceState;
}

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
    keyframes: effectiveKeyframes
  });
}

function computePlaybackBounds(snap: EditableProjectSnapshot, engine: TempoMapEngine) {
  const countIn = engine.computeCountInWindow(snap.countInBars);
  const scoreEnd = engine.getScoreEndTimeSec();
  const bounds = computeRenderTimeBounds({
    countInEnabled: snap.countInEnabled,
    countInDurationSec: countIn.countInDurationSec,
    scoreEndTimeSec: scoreEnd,
    synthEnabled: false
  });
  return {
    renderStartSec: bounds.renderStartSec,
    renderEndSec: bounds.renderEndSec,
    scoreEndTimeSec: scoreEnd,
    countInDurationSec: countIn.countInDurationSec
  };
}

const commandHistory = new CommandHistory<EditableProjectSnapshot>({
  initialState: createEmptySnapshot(),
  maxDepth: 100
});

export interface ProjectStoreState {
  scoreBundle: LoadedScoreBundle | null;
  fileName: string | null;
  loadError: string | null;
  initialBpmDetected: boolean;
  snapshot: EditableProjectSnapshot;
  tempoEngine: TempoMapEngine;
  renderStartSec: number;
  renderEndSec: number;
  scoreEndTimeSec: number;
  isPlaying: boolean;
  currentTimeSec: number;
  canUndo: boolean;
  canRedo: boolean;

  loadScoreBytes: (bytes: Uint8Array, fileName: string) => void;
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
  togglePlay: () => void;
  stopAndReset: () => void;
  undo: () => void;
  redo: () => void;
}

function applyNewSnapshot(
  nextSnapshot: EditableProjectSnapshot,
  pushToHistory: boolean
): Pick<
  ProjectStoreState,
  'snapshot' | 'tempoEngine' | 'renderStartSec' | 'renderEndSec' | 'scoreEndTimeSec' | 'canUndo' | 'canRedo'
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
    canUndo: commandHistory.canUndo(),
    canRedo: commandHistory.canRedo()
  };
}

function initializeFromBundle(
  bundle: LoadedScoreBundle,
  fileName: string,
  prevVisual: VisualAppearanceState
): Partial<ProjectStoreState> {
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
    visual: { ...prevVisual }
  };

  commandHistory.reset(nextSnapshot);
  const engine = buildEngineFromSnapshot(nextSnapshot);
  const bounds = computePlaybackBounds(nextSnapshot, engine);

  return {
    scoreBundle: bundle,
    fileName,
    loadError: null,
    initialBpmDetected: bundle.initialBpmDetected,
    snapshot: nextSnapshot,
    tempoEngine: engine,
    renderStartSec: bounds.renderStartSec,
    renderEndSec: bounds.renderEndSec,
    scoreEndTimeSec: bounds.scoreEndTimeSec,
    isPlaying: false,
    currentTimeSec: bounds.renderStartSec,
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
    loadError: null,
    initialBpmDetected: true,
    snapshot: empty,
    tempoEngine: initialEngine,
    renderStartSec: initialBounds.renderStartSec,
    renderEndSec: initialBounds.renderEndSec,
    scoreEndTimeSec: initialBounds.scoreEndTimeSec,
    isPlaying: false,
    currentTimeSec: 0,
    canUndo: false,
    canRedo: false,

    loadScoreBytes: (bytes, fileName) => {
      try {
        const bundle = loadAndPrepareScore(bytes);
        set((state) => initializeFromBundle(bundle, fileName, state.snapshot.visual));
      } catch (err) {
        set({
          loadError: err instanceof Error ? err.message : '曲谱解析失败，请检查文件是否损坏。'
        });
      }
    },

    loadDemoScore: () => {
      try {
        const bundle = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX);
        set((state) => initializeFromBundle(bundle, 'Midnight Riff (内置摇滚示例)', state.snapshot.visual));
      } catch (err) {
        set({
          loadError: err instanceof Error ? err.message : '内置示例加载失败。'
        });
      }
    },

    toggleTrackVisibility: (trackIndex) => {
      const state = get();
      const exists = state.snapshot.visibleTrackIndices.includes(trackIndex);
      // 至少保留 1 条可见轨道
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
        const nextSnap: EditableProjectSnapshot = {
          ...state.snapshot,
          initialBpm: null,
          keyframes: []
        };
        set(applyNewSnapshot(nextSnap, true));
        return;
      }

      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed) || parsed <= 0) return;
      const safeBpm = clampBpm(parsed);

      const nextKeyframes: TempoKeyframe[] =
        state.snapshot.keyframes.length > 0
          ? state.snapshot.keyframes.map((kf, idx) => (idx === 0 ? { ...kf, bpm: safeBpm } : { ...kf }))
          : [
              {
                id: 'kf-manual-initial',
                beat: 0,
                bpm: safeBpm,
                modeToNext: 'step',
                bezierToNext: { ...BEZIER_PRESETS.linear }
              }
            ];

      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        initialBpm: safeBpm,
        keyframes: nextKeyframes
      };
      set(applyNewSnapshot(nextSnap, true));
    },

    setOpeningTimeSignature: (numerator, denominator) => {
      const state = get();
      const safeNum = Math.min(32, Math.max(1, Math.round(numerator)));
      const safeDen = [1, 2, 4, 8, 16].includes(denominator) ? denominator : 4;
      const tempEngine = buildEngineFromSnapshot(state.snapshot);
      tempEngine.applyTimeSignatureOverride(0, safeNum, safeDen);
      const updated = tempEngine.exportSnapshot();

      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        openingNumerator: safeNum,
        openingDenominator: safeDen,
        measures: updated.measures
      };
      set(applyNewSnapshot(nextSnap, true));
    },

    setCountInEnabled: (enabled) => {
      const state = get();
      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        countInEnabled: enabled
      };
      const applied = applyNewSnapshot(nextSnap, true);
      const clampedTime = Math.max(applied.renderStartSec, state.currentTimeSec);
      set({ ...applied, currentTimeSec: clampedTime });
    },

    setCountInBars: (bars) => {
      const state = get();
      const nextSnap: EditableProjectSnapshot = {
        ...state.snapshot,
        countInBars: Math.min(4, Math.max(1, Math.round(bars)))
      };
      set(applyNewSnapshot(nextSnap, true));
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

    togglePlay: () => {
      const state = get();
      if (!state.scoreBundle) return;
      if (!state.isPlaying && state.currentTimeSec >= state.renderEndSec - 0.02) {
        set({ currentTimeSec: state.renderStartSec, isPlaying: true });
        return;
      }
      set({ isPlaying: !state.isPlaying });
    },

    stopAndReset: () => {
      const state = get();
      set({ isPlaying: false, currentTimeSec: state.renderStartSec });
    },

    undo: () => {
      if (!commandHistory.canUndo()) return;
      const prev = commandHistory.undo();
      set(applyNewSnapshot(prev, false));
    },

    redo: () => {
      if (!commandHistory.canRedo()) return;
      const next = commandHistory.redo();
      set(applyNewSnapshot(next, false));
    }
  };
});
