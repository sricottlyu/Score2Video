import type { TempoMapEngine } from '@core/tempo/tempoMap';

export const MIN_PX_PER_SEC = 12;
export const MAX_PX_PER_SEC = 2000;
export const DEFAULT_PX_PER_SEC = 90;

export interface TimelineBarlineTick {
  measureIndex: number;
  originalBarNumber: number;
  beat: number;
  timeSec: number;
  x: number;
  numerator: number;
  denominator: number;
  showTimeSignature: boolean;
  isLockedAnchor: boolean;
  anchorTargetTimeSec: number | null;
}

export interface TimelineBeatTick {
  measureIndex: number;
  beat: number;
  beatInMeasure: number;
  timeSec: number;
  x: number;
}

export interface TimelineRulerSecondTick {
  timeSec: number;
  x: number;
  major: boolean;
  label: string;
}

export interface VisibleTimelineGrid {
  barlines: TimelineBarlineTick[];
  beatTicks: TimelineBeatTick[];
  rulerTicks: TimelineRulerSecondTick[];
}

export type SnapCandidateKind = 'zero' | 'barline' | 'beat';

export interface MagneticSnapResult {
  timeSec: number;
  snappedKind: SnapCandidateKind | null;
  snappedMeasureIndex?: number;
  snappedBeat?: number;
}

const RULER_STEPS_SEC = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60];

export function roundToMs(sec: number): number {
  if (!Number.isFinite(sec)) return 0;
  return Math.round(sec * 1000) / 1000;
}

export function clampTimelineZoom(pxPerSec: number): number {
  if (!Number.isFinite(pxPerSec)) return DEFAULT_PX_PER_SEC;
  return Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, pxPerSec));
}

export function timeToTimelineX(timeSec: number, viewStartSec: number, pxPerSec: number): number {
  return (timeSec - viewStartSec) * pxPerSec;
}

export function timelineXToTime(x: number, viewStartSec: number, pxPerSec: number): number {
  const safeScale = Math.max(1e-3, pxPerSec);
  return viewStartSec + x / safeScale;
}

/**
 * 以鼠标指针横坐标为不动点平滑缩放时间轴，保证指针下方时间戳在缩放前后恒定不变
 */
export function zoomTimelineAroundX(params: {
  cursorX: number;
  viewportWidth: number;
  viewStartSec: number;
  pxPerSec: number;
  nextPxPerSec: number;
  minTimeSec: number;
  maxTimeSec: number;
}): { viewStartSec: number; pxPerSec: number } {
  const safeOldPx = clampTimelineZoom(params.pxPerSec);
  const safeNextPx = clampTimelineZoom(params.nextPxPerSec);
  const clampedCursorX = Math.max(0, Math.min(Math.max(1, params.viewportWidth), params.cursorX));

  const anchorTime = params.viewStartSec + clampedCursorX / safeOldPx;
  const rawNextStart = anchorTime - clampedCursorX / safeNextPx;

  const minAllowedStart = params.minTimeSec - 4;
  const maxAllowedStart = Math.max(minAllowedStart, params.maxTimeSec - 0.5);
  const viewStartSec = Math.min(maxAllowedStart, Math.max(minAllowedStart, rawNextStart));

  return {
    viewStartSec,
    pxPerSec: safeNextPx
  };
}

function formatRulerLabel(timeSec: number, stepSec: number): string {
  const sign = timeSec < -1e-6 ? '-' : '';
  const abs = Math.abs(timeSec);
  const mins = Math.floor(abs / 60);
  const rem = abs - mins * 60;

  if (stepSec < 0.1) {
    return `${sign}${mins > 0 ? `${mins}:` : ''}${rem.toFixed(2).padStart(mins > 0 ? 5 : 4, '0')}s`;
  }
  if (stepSec < 1) {
    return `${sign}${mins > 0 ? `${mins}:` : ''}${rem.toFixed(1)}s`;
  }
  const secInt = Math.round(rem);
  return `${sign}${String(mins).padStart(2, '0')}:${String(secInt).padStart(2, '0')}`;
}

/**
 * 构建当前视口窗口内可见的秒刻度尺、小节线（含拍号与锚点状态）以及密度自适应拍点刻度
 */
export function buildVisibleTimelineGrid(params: {
  engine: TempoMapEngine;
  viewStartSec: number;
  viewEndSec: number;
  pxPerSec: number;
}): VisibleTimelineGrid {
  const { engine, viewStartSec, viewEndSec } = params;
  const pxPerSec = clampTimelineZoom(params.pxPerSec);
  const measures = engine.getMeasures();
  const anchors = engine.getAnchors();
  const anchorMap = new Map<number, number>();
  for (const a of anchors) {
    anchorMap.set(a.measureIndex, a.targetTimeSec);
  }

  const barlines: TimelineBarlineTick[] = [];
  const beatTicks: TimelineBeatTick[] = [];
  const padSec = Math.max(0.5, 120 / pxPerSec);
  const queryStart = viewStartSec - padSec;
  const queryEnd = viewEndSec + padSec;

  for (let i = 0; i <= measures.length; i++) {
    const beat = engine.getBarStartBeat(i);
    const timeSec = engine.beatToTimeSec(beat);
    const prevM = i > 0 ? measures[i - 1] : null;
    const m = i < measures.length ? measures[i] : null;

    if (timeSec >= queryStart && timeSec <= queryEnd) {
      const anchorTarget = anchorMap.get(i) ?? null;
      barlines.push({
        measureIndex: i,
        originalBarNumber: m ? m.originalBarNumber : (prevM?.originalBarNumber ?? 0) + 1,
        beat,
        timeSec,
        x: timeToTimelineX(timeSec, viewStartSec, pxPerSec),
        numerator: m ? m.numerator : (prevM?.numerator ?? 4),
        denominator: m ? m.denominator : (prevM?.denominator ?? 4),
        showTimeSignature:
          m !== null && (i === 0 || m.numerator !== prevM?.numerator || m.denominator !== prevM?.denominator),
        isLockedAnchor: anchorTarget !== null,
        anchorTargetTimeSec: anchorTarget
      });
    }

    if (m) {
      const barEndTime = engine.beatToTimeSec(m.startBeat + m.durationBeats);
      if (barEndTime >= queryStart && timeSec <= queryEnd) {
        const subCount = Math.max(1, m.numerator);
        const approxBarPx = (barEndTime - timeSec) * pxPerSec;
        if (subCount > 1 && approxBarPx / subCount >= 8) {
          for (let b = 1; b < subCount; b++) {
            const subBeat = m.startBeat + (b / subCount) * m.durationBeats;
            const subTime = engine.beatToTimeSec(subBeat);
            if (subTime >= queryStart && subTime <= queryEnd) {
              beatTicks.push({
                measureIndex: i,
                beat: subBeat,
                beatInMeasure: b + 1,
                timeSec: subTime,
                x: timeToTimelineX(subTime, viewStartSec, pxPerSec)
              });
            }
          }
        }
      }
    }
  }

  // 自适应挑选刻度尺步长，保持主刻度文字间距舒展不重叠
  const minorStepSec =
    RULER_STEPS_SEC.find((step) => step * pxPerSec >= 14) ?? RULER_STEPS_SEC[RULER_STEPS_SEC.length - 1];
  const majorMultiple = minorStepSec < 0.1 ? 5 : minorStepSec < 1 ? 4 : minorStepSec < 10 ? 5 : 2;
  const firstStepIdx = Math.floor(queryStart / minorStepSec);
  const lastStepIdx = Math.ceil(queryEnd / minorStepSec);
  const rulerTicks: TimelineRulerSecondTick[] = [];

  for (let idx = firstStepIdx; idx <= lastStepIdx; idx++) {
    const t = roundToMs(idx * minorStepSec);
    const isMajor = idx % majorMultiple === 0;
    rulerTicks.push({
      timeSec: t,
      x: timeToTimelineX(t, viewStartSec, pxPerSec),
      major: isMajor,
      label: isMajor ? formatRulerLabel(t, minorStepSec * majorMultiple) : ''
    });
  }

  return { barlines, beatTicks, rulerTicks };
}

/**
 * 靠近 0 秒零点、小节线或拍点时执行可开关的磁力吸附（Alt 按下时临时跳过）
 */
export function snapTimelineTime(params: {
  rawTimeSec: number;
  pxPerSec: number;
  snapEnabled: boolean;
  altPressed?: boolean;
  barlines: TimelineBarlineTick[];
  beatTicks: TimelineBeatTick[];
  includeZeroOrigin?: boolean;
  thresholdPx?: number;
}): MagneticSnapResult {
  const {
    rawTimeSec,
    pxPerSec,
    snapEnabled,
    altPressed = false,
    barlines,
    beatTicks,
    includeZeroOrigin = true,
    thresholdPx = 10
  } = params;

  if (!snapEnabled || altPressed) {
    return { timeSec: roundToMs(rawTimeSec), snappedKind: null };
  }

  const thresholdSec = thresholdPx / Math.max(1, pxPerSec);
  let bestDist = thresholdSec + 1e-9;
  let bestPriority = 99;
  let bestResult: MagneticSnapResult | null = null;

  const tryCandidate = (
    candidateTimeSec: number,
    kind: SnapCandidateKind,
    priority: number,
    measureIndex?: number,
    beat?: number
  ) => {
    const dist = Math.abs(candidateTimeSec - rawTimeSec);
    if (dist <= thresholdSec && (dist < bestDist - 1e-6 || (Math.abs(dist - bestDist) <= 1e-6 && priority < bestPriority))) {
      bestDist = dist;
      bestPriority = priority;
      bestResult = {
        timeSec: roundToMs(candidateTimeSec),
        snappedKind: kind,
        snappedMeasureIndex: measureIndex,
        snappedBeat: beat
      };
    }
  };

  if (includeZeroOrigin) {
    tryCandidate(0, 'zero', 0, 0, 0);
  }
  for (const bar of barlines) {
    tryCandidate(bar.timeSec, 'barline', 1, bar.measureIndex, bar.beat);
  }
  for (const bt of beatTicks) {
    tryCandidate(bt.timeSec, 'beat', 2, bt.measureIndex, bt.beat);
  }

  return bestResult ?? { timeSec: roundToMs(rawTimeSec), snappedKind: null };
}
