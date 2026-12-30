import { create, type StoreApi } from 'zustand';
import { canvasSettings, outputSettings, type OutputSettings } from '@core/video/settings';
import { defaultSound, type SoundSettings } from '@core/audio/mixSettings';
import type { ProjectList, RecoveryCopy, SavedProjectInfo } from '@shared/ipcTypes';
import type { EditableProjectSnapshot, ThemePreset, VisualAppearanceState } from '@core/project/s2vProjectFile';
import type { LoadedScoreBundle, StaffDisplayMode } from '@core/score/scoreLoader';
import { DEFAULT_ANCHOR_RATIO, clampAnchorRatio } from '@core/spatial/playheadChoreography';
import { projectTiming, type ProjectTiming } from '@core/project/projectTiming';
import type { Alignment, CurveLock, DurationMode, PointerSpeedEdit, SpeedEdit, SpeedSide } from '@core/tempo/tempoSegment';
import type { BezierControlPoints, BezierPresetName } from '@core/tempo/cubicBezier';
import { DEFAULT_PX_PER_SEC, clampTimelineZoom } from '@core/timeline/magneticSnap';
import { createProjectEdits } from './projectEdits';
import { createTempoActions } from './tempoActions';
import { createAudioActions } from './audioActions';
import { emptySelection, selectTempoSide, type TempoSelection } from './tempoSelection';
import { createProjectFiles, type LoadedProject } from './projectFiles';
import { emptyProject } from './projectArchive';
import type { DecodedExternalAudio } from '@renderer/audio/externalAudioPlayer';
import { createPlayback } from './playback';

export interface ProjectAccess {
  get: StoreApi<ProjectStoreState>['getState'];
  set: StoreApi<ProjectStoreState>['setState'];
}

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
  canvas: canvasSettings(),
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
    recordingImported: false,
    sound: defaultSound(),
    externalAudio: null,
    visual: { ...INITIAL_VISUAL_STATE },
    output: outputSettings()
  };
}

export interface ProjectStoreState extends TempoSelection, ProjectTiming {
  projectId: string;
  embeddedScore: string;
  savedProject: SavedProjectInfo | null;
  recoveryOrigin: RecoveryCopy | null;
  isDirty: boolean;
  projectList: ProjectList;
  recoveryVisible: boolean;
  projectWarning: string | null;
  scoreBundle: LoadedScoreBundle | null;
  fileName: string | null;
  scoreFilePath: string | null;
  isDemoScore: boolean;
  loadError: string | null;
  statusNotice: string | null;
  initialBpmDetected: boolean;
  snapshot: EditableProjectSnapshot;

  isPlaying: boolean;
  currentTimeSec: number;
  auditionEndSec: number | null;
  videoPreviewSnapToken: number;
  activeTool: TimelineToolMode;
  snapEnabled: boolean;
  timelineViewStartSec: number;
  timelinePxPerSec: number;
  timelineWidthPx: number;

  audioAsset: DecodedExternalAudio | null;
  isDecodingAudio: boolean;

  canUndo: boolean;
  canRedo: boolean;

  clearNotice: () => void;
  pickMedia: (kind: 'score' | 'scoreOrProject' | 'audio') => Promise<void>;
  importDroppedFile: (file: File, offset?: number) => Promise<void>;
  loadScoreBytes: (bytes: Uint8Array, fileName: string, filePath?: string | null) => Promise<boolean>;
  loadDemoScore: () => Promise<boolean>;
  toggleTrackVisibility: (trackIndex: number) => void;
  setTrackStaffMode: (trackIndex: number, mode: StaffDisplayMode) => void;
  setInitialBpm: (bpm: number) => void;
  setOpeningTimeSignature: (numerator: number, denominator: number) => void;
  setCountInEnabled: (enabled: boolean) => void;
  setCountInBars: (bars: number) => void;
  updateVisual: (patch: Partial<VisualAppearanceState>, commit?: boolean) => void;
  updateOutput: (patch: Partial<OutputSettings>, commit?: boolean) => void;
  updateSound: (patch: Partial<SoundSettings>, commit?: boolean) => void;
  applyThemePreset: (preset: Exclude<ThemePreset, 'custom'>) => void;

  tickPlayback: () => void;
  seekToTimeSec: (timeSec: number, options?: { fromScoreViewport?: boolean }) => void;
  togglePlay: () => void;
  stopAndReset: () => void;
  setActiveTool: (tool: TimelineToolMode) => void;
  toggleSnapEnabled: () => void;
  setSelectedKeyframeId: (id: string | null, side?: SpeedSide) => void;
  setSpeedEdit: (edit: SpeedEdit) => void;
  setDurationMode: (mode: DurationMode | null) => void;
  setAlignment: (alignment: Alignment) => void;
  setTimelineViewport: (viewStartSec: number, pxPerSec: number) => void;
  centerTimelineOnPlayhead: () => void;

  beginInteractiveEdit: () => void;
  commitInteractiveEdit: () => void;
  cancelInteractiveEdit: () => void;
  insertKeyframe: (beat: number) => void;
  moveKeyframe: (id: string, beat: number) => void;
  editSpeed: (id: string, side: SpeedSide, edit: PointerSpeedEdit, bpm: number, commit?: boolean) => void;
  makeSegmentUniform: (id: string, side: SpeedSide, keepDuration?: boolean) => void;
  setCurveLock: (id: string, lock: CurveLock) => void;
  deleteKeyframe: (keyframeId: string) => void;
  updateKeyframeTransition: (
    keyframeId: string, mode: BezierPresetName | 'customBezier', cp?: BezierControlPoints, commit?: boolean
  ) => void;
  setMeasureTimeSignature: (measureIndex: number, numerator: number, denominator: number) => void;
  applyAlignment: (base: EditableProjectSnapshot, next: EditableProjectSnapshot, score: LoadedScoreBundle) => boolean;
  setHold: (beat: number, durationSec: number | null, pulses?: number) => void;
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

  reconnectRecording: (folder?: boolean) => Promise<void>;
  newProject: () => Promise<boolean>;
  saveProjectToDisk: (saveAs?: boolean) => Promise<boolean>;
  openProjectFromDisk: (filePath?: string) => Promise<boolean>;
  requestClose: () => Promise<boolean>;
  refreshProjects: (startup?: boolean) => Promise<void>;
  setRecoveryInterval: (interval: number) => Promise<void>;
  writeRecovery: () => Promise<void>;
  recoverProject: (copy: RecoveryCopy) => Promise<boolean>;
  discardRecovery: (projectId: string, through?: string) => Promise<void>;
  undo: () => void;
  redo: () => void;
}

export const useProjectStore = create<ProjectStoreState>((set, get, api) => {
  const empty = createEmptySnapshot();
  const access = { get, set };
  const edits = createProjectEdits(access, empty);

  function install(project: LoadedProject) {
    const bounds = projectTiming(project.snapshot);
    edits.reset(project);
    set({
      ...project, ...bounds, initialBpmDetected: project.scoreBundle?.initialBpmDetected ?? true,
      projectId: crypto.randomUUID(), isDirty: !!project.scoreBundle && !project.savedProject,
      loadError: null, isPlaying: false, auditionEndSec: null, isDecodingAudio: false,
      currentTimeSec: bounds.renderStartSec, videoPreviewSnapToken: 0,
      activeTool: 'pointer', ...emptySelection,
      timelineViewStartSec: Math.min(bounds.renderStartSec - 0.4, -0.5),
      timelinePxPerSec: DEFAULT_PX_PER_SEC, canUndo: false, canRedo: false
    });
  }

  const files = createProjectFiles(access, edits, api.subscribe, install, empty);

  function restore(action: 'undo' | 'redo') {
    if (get().isDecodingAudio) {
      files.invalidateAudio();
      set({ isDecodingAudio: false });
    }
    edits.restoreHistory(action);
  }

  return {
    ...emptyProject(empty),
    projectId: crypto.randomUUID(),
    isDirty: false,
    projectList: { recent: [], interval: 60, recoveries: [] },
    recoveryVisible: false,
    projectWarning: null,
    loadError: null,
    initialBpmDetected: true,
    ...projectTiming(empty),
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
    isDecodingAudio: false,
    canUndo: false,
    canRedo: false,

    clearNotice: () => set({ statusNotice: null }),

    ...files.actions,

    ...createPlayback(access, api.subscribe),
    ...createAudioActions(access, edits, files.invalidateAudio),
    ...createTempoActions(access, edits),
    applyAlignment: (base, next, score) => {
      if (get().snapshot !== base || get().isPlaying || get().isDecodingAudio || edits.isDragging()) return false;
      edits.apply(next, { scoreBundle: score, anchor: 'time', patch: { ...emptySelection,
        statusNotice: '已应用对轨方案，可按 Ctrl+Z 整体撤销。' } });
      return true;
    },
    beginInteractiveEdit: edits.beginInteractiveEdit,
    commitInteractiveEdit: edits.commitInteractiveEdit,
    cancelInteractiveEdit: edits.cancelInteractiveEdit,
    undo: () => restore('undo'),
    redo: () => restore('redo'),

    toggleTrackVisibility: index => {
      const { snapshot } = get();
      const tracks = snapshot.visibleTrackIndices;
      const exists = tracks.includes(index);
      if (exists && tracks.length <= 1) return;
      const visibleTrackIndices = exists ? tracks.filter(i => i !== index) : [...tracks, index].sort((a, b) => a - b);
      edits.apply({ ...snapshot, visibleTrackIndices });
    },

    setTrackStaffMode: (index, mode) => {
      const { snapshot } = get();
      edits.apply({ ...snapshot, trackStaffModes: { ...snapshot.trackStaffModes, [index]: mode } });
    },

    setCountInEnabled: enabled => edits.apply({ ...get().snapshot, countInEnabled: enabled }),
    setCountInBars: bars => {
      if (Number.isFinite(bars)) edits.apply({ ...get().snapshot, countInBars: Math.min(16, Math.max(1, Math.round(bars))) });
    },

    updateSound: (patch, commit = true) => {
      const snapshot = edits.baseFor(commit)?.snapshot;
      if (!snapshot) return;
      edits.apply({ ...snapshot, sound: { ...snapshot.sound, ...patch } }, { commit });
    },

    updateOutput: (patch, commit = true) => {
      const snapshot = edits.baseFor(commit)?.snapshot;
      if (!snapshot) return;
      edits.apply({ ...snapshot, output: outputSettings({ ...snapshot.output, ...patch }) }, { commit });
    },

    updateVisual: (patch, commit = true) => {
      const snapshot = edits.baseFor(commit)?.snapshot;
      if (!snapshot) return;
      const visual = { ...snapshot.visual, ...patch };
      if (patch.canvas) visual.canvas = canvasSettings(patch.canvas);
      visual.anchorRatio = clampAnchorRatio(visual.anchorRatio);
      visual.overlayBackdropOpacity = Math.min(1, Math.max(0, visual.overlayBackdropOpacity));
      edits.apply({ ...snapshot, visual }, { commit });
    },

    applyThemePreset: preset => get().updateVisual({ themePreset: preset, ...THEME_PRESETS[preset] }),

    setActiveTool: (tool) => {
      const state = get();
      if (tool === 'barline' && (!state.scoreBundle || state.snapshot.initialBpm === null)) {
        return;
      }
      if (state.activeTool === tool) return;
      set({ activeTool: tool, durationMode: null });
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
    setDurationMode: durationMode => set({ durationMode }),
    setAlignment: alignment => set({ alignment }),

    setTimelineViewport: (viewStartSec, pxPerSec) => {
      set({
        timelineViewStartSec: viewStartSec,
        timelinePxPerSec: clampTimelineZoom(pxPerSec)
      });
    },
  };
});
