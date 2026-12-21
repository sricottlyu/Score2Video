import type { SoundSettings } from '../audio/mixSettings';
import { readSound } from './readSound';
import type { StaffDisplayMode } from '@core/score/scoreLoader';
import type { ScrollMappingMode } from '@core/spatial/spatialMap';
import { clampAnchorRatio } from '@core/spatial/playheadChoreography';
import { BEZIER_PRESETS, clampBezierControlPoints, type BezierPresetName } from '@core/tempo/cubicBezier';
import { validateHolds, type ScoreHold } from '../tempo/scoreHolds';
import { isUniform } from '@core/tempo/tempoSegment';
import {
  clampBpm,
  completeKeyframes,
  TempoMapEngine,
  type MeasureTimingInfo,
  type TempoKeyframe
} from '@core/tempo/tempoMap';

export const S2V_PROJECT_FORMAT = 'score2video-project' as const;
export const S2V_PROJECT_VERSION = 5 as const;
export const MIN_AUDIO_GAIN_DB = -24;
export const MAX_AUDIO_GAIN_DB = 12;

export function clampAudioGainDb(db: number): number {
  if (!Number.isFinite(db)) return 0;
  const clamped = Math.min(MAX_AUDIO_GAIN_DB, Math.max(MIN_AUDIO_GAIN_DB, db));
  return Math.round(clamped * 10) / 10;
}

export function dbToLinearGain(db: number): number {
  return Math.pow(10, clampAudioGainDb(db) / 20);
}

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

export interface ExternalAudioSnapshot {
  fingerprint?: string;
  filePath: string | null;
  fileName: string;
  durationSec: number;
  sampleRate: number;
  enabled: boolean;
  offsetSec: number;
  gainDb: number;
  keepPreZeroAudio: boolean;
  clipStartSec: number;
  clipEndSec: number;
}

export interface EditableProjectSnapshot {
  visibleTrackIndices: number[];
  trackStaffModes: Record<number, StaffDisplayMode>;
  initialBpm: number | null;
  openingNumerator: number;
  openingDenominator: number;
  measures: MeasureTimingInfo[];
  keyframes: TempoKeyframe[];
  holds?: ScoreHold[];
  playOrder?: number[];
  countInEnabled: boolean;
  countInBars: number;
  recordingImported: boolean;
  sound: SoundSettings;
  externalAudio: ExternalAudioSnapshot | null;
  visual: VisualAppearanceState;
}

export interface S2vScoreSourceRef {
  kind: 'file' | 'demo';
  embedded?: string;
  fileName: string;
  filePath: string | null;
}

export interface S2vProjectDocument {
  format: typeof S2V_PROJECT_FORMAT;
  version: typeof S2V_PROJECT_VERSION;
  savedAtIso: string;
  scoreSource: S2vScoreSourceRef;
  snapshot: EditableProjectSnapshot;
}

const VALID_STAFF_MODES: StaffDisplayMode[] = ['both', 'tab', 'standard'];

function assertRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`工程文件格式无效：${label} 必须为对象。`);
  }
  return value as Record<string, unknown>;
}

function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function roundMs(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function needsPresetFallback(mode: unknown): mode is 'easeBoth' | 'easeMiddle' {
  return mode === 'easeBoth' || mode === 'easeMiddle';
}

function readKeyframes(
  snapshot: Record<string, unknown>, measures: MeasureTimingInfo[], initial: number, version: number
): TempoKeyframe[] {
  const items = Array.isArray(snapshot.keyframes) ? snapshot.keyframes : [];
  const raw = items.map((item, i) => assertRecord(item, 'keyframes[' + i + ']'))
    .sort((a, b) => asFiniteNumber(a.beat, 0) - asFiniteNumber(b.beat, 0));

  function readCurve(mode: unknown, controls: unknown) {
    const preset: BezierPresetName = mode === 'easeIn' || mode === 'easeOut' || needsPresetFallback(mode)
      ? mode : 'linear';
    const cp = controls ? assertRecord(controls, '贝塞尔控制点') : null;
    if (!cp) return { preset } as const;
    const points = {
      x1: asFiniteNumber(cp.x1, 0), y1: asFiniteNumber(cp.y1, 0),
      x2: asFiniteNumber(cp.x2, 1), y2: asFiniteNumber(cp.y2, 1)
    };
    const custom = clampBezierControlPoints(points, version >= 2 ? points : undefined);
    return { preset, custom } as const;
  }

  const frames = raw.map((k, i): TempoKeyframe => {
    const frame: TempoKeyframe = {
      id: typeof k.id === 'string' && k.id ? k.id : 'loaded-' + i,
      beat: Math.max(0, asFiniteNumber(k.beat, 0))
    };
    if (version === 1) {
      // 旧阶跃取上段起速，旧渐变取当时参与积分的终点，保留实际播放与跳变。
      const prev = raw[i - 1];
      frame.rightBpm = asFiniteNumber(k.bpm, 120);
      if (prev) {
        frame.leftBpm = prev.modeToNext === 'step' || !prev.modeToNext
          ? asFiniteNumber(prev.bpm, 120) : asFiniteNumber(prev.endBpm, frame.rightBpm);
      }
      if (k.modeToNext && k.modeToNext !== 'step') {
        frame.curveToNext = readCurve(k.modeToNext, k.modeToNext === 'customBezier' && k.bezierToNext);
      }
    } else {
      if (typeof k.leftBpm === 'number') frame.leftBpm = k.leftBpm;
      if (typeof k.rightBpm === 'number') frame.rightBpm = k.rightBpm;
      if (k.curveToNext) {
        const curve = assertRecord(k.curveToNext, '曲线记忆');
        const fallback = needsPresetFallback(curve.preset) && curve.usePreset === true;
        frame.curveToNext = readCurve(curve.preset, fallback ? null : curve.custom);
        if (curve.legacyBeat === true) frame.curveToNext.legacyBeat = true;
        else if (curve.fixed === 'left' || curve.fixed === 'right') frame.curveToNext.fixed = curve.fixed;
      }
    }
    return frame;
  });
  const total = measures.reduce((sum, m) => sum + m.durationBeats, 0);
  const keyframes = completeKeyframes(frames, total, initial);
  if (version < 3) {
    // 第 2 版允许不写默认线性曲线。先补全首尾，再识别真正影响旧工程时刻的变速段。
    for (let i = 0; i < keyframes.length - 1; i++) {
      const a = keyframes[i];
      if (!isUniform(a, keyframes[i + 1])) {
        a.curveToNext = { ...(a.curveToNext ?? { preset: 'linear' }), legacyBeat: true };
      }
    }
  }
  if (version !== 1 || !Array.isArray(snapshot.anchors)) return keyframes;

  // 时间已经编码在实际速度中。只补旧工程没有对应节点的小节线，不重复拉伸。
  const engine = new TempoMapEngine({ measures, keyframes });
  for (const item of snapshot.anchors) {
    const i = asFiniteNumber(assertRecord(item, '旧锚点').measureIndex, -1);
    if (Number.isInteger(i) && i > 0 && i <= measures.length) engine.insertKeyframe(engine.getBarStartBeat(i));
  }
  return engine.getKeyframes();
}

/**
 * 将当前 Score2Video 工程序列化为可读的 JSON 字符串（.s2v）
 */
export function serializeS2vProject(doc: S2vProjectDocument): string {
  if (!doc.scoreSource.embedded) throw new Error('保存工程前需要内嵌原始曲谱。');
  // 同为第 4 版的早期程序不认识新增预设名，附上实际控制点供其按自定义曲线回放。
  const keyframes = doc.snapshot.keyframes.map(frame => {
    const curve = frame.curveToNext;
    if (!curve || curve.custom || !needsPresetFallback(curve.preset)) return frame;
    return { ...frame, curveToNext: { ...curve, usePreset: true, custom: BEZIER_PRESETS[curve.preset] } };
  });
  return JSON.stringify({ ...doc, snapshot: { ...doc.snapshot, keyframes } }, null, 2);
}

/**
 * 解析并校验 .s2v 工程文件，对关键数值执行合法性钳位与向前兼容兜底
 */
export function parseS2vProject(rawJson: string): S2vProjectDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('工程文件 JSON 解析失败，文件可能已损坏。');
  }

  const root = assertRecord(parsed, '根节点');
  if (root.format !== S2V_PROJECT_FORMAT) {
    throw new Error('不是有效的 Score2Video 工程文件（缺少 format 标识）。');
  }
  if (root.version !== 1 && root.version !== 2 && root.version !== 3 && root.version !== 4 && root.version !== S2V_PROJECT_VERSION) {
    throw new Error(`不支持的工程版本号：${String(root.version)}`);
  }

  const rawSource = assertRecord(root.scoreSource, 'scoreSource');
  const scoreSource: S2vScoreSourceRef = {
    kind: rawSource.kind === 'demo' ? 'demo' : 'file',
    fileName: typeof rawSource.fileName === 'string' ? rawSource.fileName : '未命名曲谱',
    filePath: typeof rawSource.filePath === 'string' && rawSource.filePath.length > 0 ? rawSource.filePath : null
  };
  if (root.version >= 4) {
    // 只检查编码完整性，打开时再解码一次。缺失不能降级成旧版的路径或当前示例。
    const encoded = rawSource.embedded;
    if (typeof encoded !== 'string' || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
      throw new Error('工程的内嵌曲谱缺失或数据损坏。');
    }
    scoreSource.embedded = encoded;
  }

  const rawSnap = assertRecord(root.snapshot, 'snapshot');
  if (!Array.isArray(rawSnap.measures) || rawSnap.measures.length === 0) {
    throw new Error('工程文件缺少有效的小节时间定义（measures）。');
  }

  const measures: MeasureTimingInfo[] = rawSnap.measures.map((item, idx) => {
    const m = assertRecord(item, `measures[${idx}]`);
    const num = Math.min(32, Math.max(1, Math.round(asFiniteNumber(m.numerator, 4))));
    const rawDen = Math.round(asFiniteNumber(m.denominator, 4));
    const den = [1, 2, 4, 8, 16].includes(rawDen) ? rawDen : 4;
    const dur = Math.max(0.125, asFiniteNumber(m.durationBeats, num * (4 / den)));
    return {
      measureIndex: idx,
      originalBarNumber: Math.round(asFiniteNumber(m.originalBarNumber, idx + 1)),
      startBeat: Math.max(0, asFiniteNumber(m.startBeat, 0)),
      durationBeats: dur,
      numerator: num,
      denominator: den,
      isPickup: Boolean(m.isPickup),
      actualBeats: typeof m.actualBeats === 'number' && Number.isFinite(m.actualBeats) ? m.actualBeats : undefined
    };
  });

  const order = root.version >= 5 ? rawSnap.playOrder : undefined;
  if (order !== undefined && (!Array.isArray(order) || order.length !== measures.length ||
      order.some(i => !Number.isSafeInteger(i) || i < 0))) throw new Error('工程演奏顺序无效。');

  const initialBpm = typeof rawSnap.initialBpm === 'number' ? clampBpm(rawSnap.initialBpm) : null;
  const keyframes = initialBpm === null ? [] : readKeyframes(rawSnap, measures, initialBpm, root.version);

  let externalAudio: ExternalAudioSnapshot | null = null;
  if (rawSnap.externalAudio !== null && rawSnap.externalAudio !== undefined) {
    const ea = assertRecord(rawSnap.externalAudio, 'externalAudio');
    const durationSec = Math.max(0, asFiniteNumber(ea.durationSec, 0));
    const offsetSec = roundMs(asFiniteNumber(ea.offsetSec, 0));
    const naturalEnd = offsetSec + durationSec;
    const rawClipEnd = roundMs(asFiniteNumber(ea.clipEndSec, naturalEnd));
    const clipEndSec = Math.min(naturalEnd, Math.max(offsetSec, rawClipEnd));
    const rawClipStart = roundMs(asFiniteNumber(ea.clipStartSec, offsetSec));
    const clipStartSec = Math.max(offsetSec, Math.min(clipEndSec, rawClipStart));

    externalAudio = {
      ...(typeof ea.fingerprint === 'string' ? { fingerprint: ea.fingerprint } : {}),
      filePath: typeof ea.filePath === 'string' && ea.filePath.length > 0 ? ea.filePath : null,
      fileName: typeof ea.fileName === 'string' ? ea.fileName : '未知音频',
      durationSec,
      sampleRate: Math.max(8000, Math.round(asFiniteNumber(ea.sampleRate, 48000))),
      enabled: Boolean(ea.enabled),
      offsetSec,
      gainDb: clampAudioGainDb(asFiniteNumber(ea.gainDb, 0)),
      keepPreZeroAudio: Boolean(ea.keepPreZeroAudio),
      clipStartSec,
      clipEndSec
    };
  }

  const rawVisual = assertRecord(rawSnap.visual ?? {}, 'visual');
  const visual: VisualAppearanceState = {
    videoMode: rawVisual.videoMode === 'overlayStrip' ? 'overlayStrip' : 'fullscreen',
    scrollMappingMode: rawVisual.scrollMappingMode === 'noteAligned' ? 'noteAligned' : 'measureUniform',
    anchorRatio: clampAnchorRatio(asFiniteNumber(rawVisual.anchorRatio, 0.25)),
    showMeasureHighlight: rawVisual.showMeasureHighlight !== false,
    showPinnedTrackBadges: rawVisual.showPinnedTrackBadges !== false,
    overlayBackdropOpacity: Math.min(1, Math.max(0, asFiniteNumber(rawVisual.overlayBackdropOpacity, 0.7))),
    themePreset:
      rawVisual.themePreset === 'darkStudio' || rawVisual.themePreset === 'custom'
        ? rawVisual.themePreset
        : 'lightPaper',
    backgroundColor: typeof rawVisual.backgroundColor === 'string' ? rawVisual.backgroundColor : '#f4f4f2',
    backdropCardColor: typeof rawVisual.backdropCardColor === 'string' ? rawVisual.backdropCardColor : '#ffffff',
    staffLineColor: typeof rawVisual.staffLineColor === 'string' ? rawVisual.staffLineColor : '#9095a0',
    noteAndTabColor: typeof rawVisual.noteAndTabColor === 'string' ? rawVisual.noteAndTabColor : '#16181d',
    cursorColor: typeof rawVisual.cursorColor === 'string' ? rawVisual.cursorColor : '#2563eb',
    highlightColor:
      typeof rawVisual.highlightColor === 'string' ? rawVisual.highlightColor : 'rgba(250, 204, 21, 0.24)'
  };

  const visibleTrackIndices = Array.isArray(rawSnap.visibleTrackIndices)
    ? rawSnap.visibleTrackIndices.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0)
    : [];

  const trackStaffModes: Record<number, StaffDisplayMode> = {};
  if (rawSnap.trackStaffModes && typeof rawSnap.trackStaffModes === 'object' && !Array.isArray(rawSnap.trackStaffModes)) {
    for (const [k, v] of Object.entries(rawSnap.trackStaffModes as Record<string, unknown>)) {
      const idx = Number(k);
      if (Number.isInteger(idx) && typeof v === 'string' && VALID_STAFF_MODES.includes(v as StaffDisplayMode)) {
        trackStaffModes[idx] = v as StaffDisplayMode;
      }
    }
  }

  return {
    format: S2V_PROJECT_FORMAT,
    version: S2V_PROJECT_VERSION,
    savedAtIso: typeof root.savedAtIso === 'string' ? root.savedAtIso : new Date().toISOString(),
    scoreSource,
    snapshot: {
      visibleTrackIndices,
      trackStaffModes,
      initialBpm: keyframes[0]?.rightBpm ?? initialBpm,
      openingNumerator: Math.min(32, Math.max(1, Math.round(asFiniteNumber(rawSnap.openingNumerator, measures[0].numerator)))),
      openingDenominator: [1, 2, 4, 8, 16].includes(Math.round(asFiniteNumber(rawSnap.openingDenominator, 4)))
        ? Math.round(asFiniteNumber(rawSnap.openingDenominator, 4))
        : measures[0].denominator,
      measures,
      keyframes,
      ...(order ? { playOrder: order } : {}),
      ...(root.version >= 5 && rawSnap.holds !== undefined
        ? { holds: validateHolds(rawSnap.holds, measures.reduce((n, m) => n + m.durationBeats, 0)) } : {}),
      countInEnabled: rawSnap.countInEnabled !== false,
      recordingImported: rawSnap.recordingImported === true || externalAudio !== null,
      sound: readSound(rawSnap.sound, root.version < 4, clampAudioGainDb),
      countInBars: Math.min(16, Math.max(1, Math.round(asFiniteNumber(rawSnap.countInBars, 1)))),
      externalAudio,
      visual
    }
  };
}
