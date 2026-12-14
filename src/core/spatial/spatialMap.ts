import type * as alphaTab from '@coderline/alphatab';
import type { MeasureTimingInfo } from '@core/tempo/tempoMap';

const TICKS_PER_QUARTER = 960;

export interface SpatialPoint {
  beat: number;
  x: number;
}

export interface MeasureHighlightRect {
  unrolledMeasureIndex: number;
  originalBarNumber: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpatialMap {
  totalWidth: number;
  startScoreX: number;
  endScoreX: number;
  beatToX: (beat: number) => number;
  getMeasureHighlight: (beat: number) => MeasureHighlightRect | null;
}

interface MeasureSpatialEntry {
  measure: MeasureTimingInfo;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 基于 alphaTab 排版产出的 BoundsLookup 几何树构建拍点到像素横坐标的高精度空间映射表
 */
export function buildSpatialMap(
  boundsLookup: alphaTab.rendering.BoundsLookup,
  measures: MeasureTimingInfo[]
): SpatialMap {
  const points: SpatialPoint[] = [];
  const measureEntries: MeasureSpatialEntry[] = [];

  for (let i = 0; i < measures.length; i++) {
    const m = measures[i];
    const mbBounds = boundsLookup.findMasterBarByIndex(i);
    if (!mbBounds) continue;

    const barRect = mbBounds.realBounds;
    measureEntries.push({
      measure: m,
      x: barRect.x,
      y: barRect.y,
      width: barRect.w,
      height: barRect.h
    });

    // 采集该小节内所有音符拍点的精确符头 X 坐标 (onNotesX)
    const beatAnchors: SpatialPoint[] = [];
    for (const barBounds of mbBounds.bars) {
      for (const beatBounds of barBounds.beats) {
        const beatOffset = Math.max(0, beatBounds.beat.playbackStart / TICKS_PER_QUARTER);
        const globalBeat = m.startBeat + Math.min(m.durationBeats, beatOffset);
        const xPos = Number.isFinite(beatBounds.onNotesX) && beatBounds.onNotesX > 0
          ? beatBounds.onNotesX
          : beatBounds.visualBounds.x;
        beatAnchors.push({ beat: globalBeat, x: xPos });
      }
    }

    // 保障小节起止边界点参与插值，跨小节线连续不跳变
    const startX = beatAnchors.length > 0
      ? Math.min(barRect.x + 8, beatAnchors[0].x)
      : barRect.x;
    points.push({ beat: m.startBeat, x: startX });

    beatAnchors.sort((a, b) => a.beat - b.beat);
    for (const pt of beatAnchors) {
      const prev = points[points.length - 1];
      if (!prev || (pt.beat > prev.beat + 1e-4 && pt.x >= prev.x)) {
        points.push(pt);
      }
    }

    const endBeat = m.startBeat + m.durationBeats;
    const endX = barRect.x + barRect.w;
    const prev = points[points.length - 1];
    if (!prev || endBeat > prev.beat + 1e-4) {
      points.push({ beat: endBeat, x: Math.max(prev ? prev.x : 0, endX) });
    }
  }

  // 根据所有可见小节与谱系估算全卷总像素宽度
  let totalWidth = 0;
  for (const sys of boundsLookup.staffSystems) {
    totalWidth = Math.max(totalWidth, sys.visualBounds.x + sys.visualBounds.w);
  }
  if (totalWidth <= 0 && measureEntries.length > 0) {
    const last = measureEntries[measureEntries.length - 1];
    totalWidth = last.x + last.width;
  }

  const startScoreX = points.length > 0 ? points[0].x : 0;
  const endScoreX = points.length > 0 ? points[points.length - 1].x : totalWidth;

  const beatToX = (beat: number): number => {
    if (points.length === 0) return 0;
    if (beat <= points[0].beat) return points[0].x;
    const last = points[points.length - 1];
    if (beat >= last.beat) return last.x;

    let lo = 0;
    let hi = points.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (points[mid].beat <= beat) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const a = points[lo];
    const b = points[lo + 1];
    const span = b.beat - a.beat;
    if (span <= 1e-6) return a.x;
    const ratio = (beat - a.beat) / span;
    return a.x + ratio * (b.x - a.x);
  };

  const getMeasureHighlight = (beat: number): MeasureHighlightRect | null => {
    if (measureEntries.length === 0) return null;
    if (beat < 0) {
      const first = measureEntries[0];
      return {
        unrolledMeasureIndex: first.measure.measureIndex,
        originalBarNumber: first.measure.originalBarNumber,
        x: first.x,
        y: first.y,
        width: first.width,
        height: first.height
      };
    }

    let matched = measureEntries[measureEntries.length - 1];
    for (const entry of measureEntries) {
      const mEnd = entry.measure.startBeat + entry.measure.durationBeats;
      if (beat >= entry.measure.startBeat - 1e-6 && beat < mEnd - 1e-6) {
        matched = entry;
        break;
      }
    }

    return {
      unrolledMeasureIndex: matched.measure.measureIndex,
      originalBarNumber: matched.measure.originalBarNumber,
      x: matched.x,
      y: matched.y,
      width: matched.width,
      height: matched.height
    };
  };

  return {
    totalWidth,
    startScoreX,
    endScoreX,
    beatToX,
    getMeasureHighlight
  };
}
