import type * as alphaTab from '@coderline/alphatab';
import type { MeasureTimingInfo } from '@core/tempo/tempoMap';

const TICKS_PER_QUARTER = 960;

export type ScrollMappingMode = 'measureUniform' | 'noteAligned';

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
  xToBeat: (scoreX: number) => number;
  getMeasureHighlight: (beat: number) => MeasureHighlightRect | null;
}

interface MeasureSpatialEntry {
  measure: MeasureTimingInfo;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface MeasureOnsetBucket {
  relBeat: number;
  rawOnX: number;
  minVisualX: number;
  minRealX: number;
  allRests: boolean;
}

interface RawSpatialAnchor {
  beat: number;
  x: number;
  isMeasureStart: boolean;
  minVisualX: number;
  barLeftX: number;
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/**
 * 基于 alphaTab 排版产出的 BoundsLookup 几何树构建拍点到像素横坐标的高精度空间映射表
 * 支持“小节内严格匀速（measureUniform）”与“逐音符精确对位 + 跨小节留白平摊（noteAligned）”两种模式
 */
export function buildSpatialMap(
  boundsLookup: alphaTab.rendering.BoundsLookup,
  measures: MeasureTimingInfo[],
  mode: ScrollMappingMode = 'measureUniform'
): SpatialMap {
  const points: SpatialPoint[] = [];
  const rawAnchors: RawSpatialAnchor[] = [];
  const measureEntries: MeasureSpatialEntry[] = [];

  let lastMatchedMeasure: MeasureTimingInfo | null = null;
  let lastMatchedBarRect: alphaTab.rendering.Bounds | null = null;

  for (let i = 0; i < measures.length; i++) {
    const m = measures[i];
    const mbBounds = boundsLookup.findMasterBarByIndex(i);
    if (!mbBounds) continue;

    const barRect = mbBounds.realBounds;
    lastMatchedMeasure = m;
    lastMatchedBarRect = barRect;
    measureEntries.push({
      measure: m,
      x: barRect.x,
      y: barRect.y,
      width: barRect.w,
      height: barRect.h
    });

    // 取原谱小节时值作为比例基准，兼容拍号覆写时的小节内等比拉伸
    const rawMasterTicks = mbBounds.bars[0]?.bar.masterBar.calculateDuration();
    const writtenDurationBeats =
      typeof rawMasterTicks === 'number' && Number.isFinite(rawMasterTicks) && rawMasterTicks > 0
        ? rawMasterTicks / TICKS_PER_QUARTER
        : m.durationBeats;

    // 按小节内相对拍位聚类聚合多轨/多谱表音符坐标，避免多谱表重复点与乱序丢点
    const buckets = new Map<
      number,
      {
        relBeat: number;
        noteOnXs: number[];
        allOnXs: number[];
        minVisualX: number;
        minRealX: number;
      }
    >();

    for (const barBounds of mbBounds.bars) {
      for (const beatBounds of barBounds.beats) {
        const rawOffset = Math.max(0, beatBounds.beat.playbackStart / TICKS_PER_QUARTER);
        const normRatio =
          writtenDurationBeats > 0 ? Math.min(1, Math.max(0, rawOffset / writtenDurationBeats)) : 0;
        const relBeat = normRatio * m.durationBeats;
        if (relBeat >= m.durationBeats - 1e-4) continue;

        const xPos =
          Number.isFinite(beatBounds.onNotesX) && beatBounds.onNotesX > 0
            ? beatBounds.onNotesX
            : beatBounds.visualBounds.x;
        const visX = Number.isFinite(beatBounds.visualBounds.x) ? beatBounds.visualBounds.x : xPos;
        const realX = Number.isFinite(beatBounds.realBounds.x) ? beatBounds.realBounds.x : visX;

        const bucketKey = Math.round(relBeat * 10000);
        let bucket = buckets.get(bucketKey);
        if (!bucket) {
          bucket = {
            relBeat,
            noteOnXs: [],
            allOnXs: [],
            minVisualX: visX,
            minRealX: realX
          };
          buckets.set(bucketKey, bucket);
        } else {
          bucket.minVisualX = Math.min(bucket.minVisualX, visX);
          bucket.minRealX = Math.min(bucket.minRealX, realX);
        }

        if (!beatBounds.beat.isRest) {
          bucket.noteOnXs.push(xPos);
        }
        bucket.allOnXs.push(xPos);
      }
    }

    const onsets: MeasureOnsetBucket[] = [...buckets.values()]
      .sort((a, b) => a.relBeat - b.relBeat)
      .map((b) => ({
        relBeat: b.relBeat,
        rawOnX: b.noteOnXs.length > 0 ? average(b.noteOnXs) : average(b.allOnXs),
        minVisualX: b.minVisualX,
        minRealX: b.minRealX,
        allRests: b.noteOnXs.length === 0
      }));

    if (onsets.length === 0) {
      onsets.push({
        relBeat: 0,
        rawOnX: barRect.x + Math.min(14, barRect.w * 0.25),
        minVisualX: barRect.x + 6,
        minRealX: barRect.x + 6,
        allRests: true
      });
    }

    // 单一全休止或单全音符被 alphaTab 居中排版时，回退至左对齐入拍位以免拉偏相邻小节速度
    const rawLeftX =
      onsets.length === 1 ? Math.min(onsets[0].rawOnX, onsets[0].minRealX + 14) : onsets[0].rawOnX;
    const leftEntryX = Math.min(
      barRect.x + Math.max(4, barRect.w - 4),
      Math.max(barRect.x + 4, rawLeftX)
    );

    if (mode === 'measureUniform') {
      const prev = points[points.length - 1];
      if (!prev || m.startBeat > prev.beat + 1e-4) {
        points.push({
          beat: m.startBeat,
          x: Math.max(prev ? prev.x : 0, leftEntryX)
        });
      }
      continue;
    }

    // 逐音符对位模式：直接采集每个真实拍点，不再在跨小节线处强塞 barRect.x + 8 或 barRect.x + barRect.w
    for (let idx = 0; idx < onsets.length; idx++) {
      const onset = onsets[idx];
      const globalBeat = m.startBeat + onset.relBeat;
      const anchorX = onsets.length === 1 && onset.allRests ? leftEntryX : onset.rawOnX;
      const prev = rawAnchors[rawAnchors.length - 1];
      if (!prev || globalBeat > prev.beat + 1e-4) {
        rawAnchors.push({
          beat: globalBeat,
          x: Math.max(prev ? prev.x : 0, anchorX),
          isMeasureStart: idx === 0,
          minVisualX: onset.minVisualX,
          barLeftX: barRect.x
        });
      }
    }
  }

  if (mode === 'measureUniform') {
    if (lastMatchedMeasure && lastMatchedBarRect) {
      const endBeat = lastMatchedMeasure.startBeat + lastMatchedMeasure.durationBeats;
      const endX = lastMatchedBarRect.x + lastMatchedBarRect.w;
      const prev = points[points.length - 1];
      if (!prev || endBeat > prev.beat + 1e-4) {
        points.push({ beat: endBeat, x: Math.max(prev ? prev.x : 0, endX) });
      }
    }
  } else {
    if (lastMatchedMeasure && lastMatchedBarRect) {
      const endBeat = lastMatchedMeasure.startBeat + lastMatchedMeasure.durationBeats;
      const endX = lastMatchedBarRect.x + lastMatchedBarRect.w;
      const prev = rawAnchors[rawAnchors.length - 1];
      if (!prev || endBeat > prev.beat + 1e-4) {
        rawAnchors.push({
          beat: endBeat,
          x: Math.max(prev ? prev.x : 0, endX),
          isMeasureStart: false,
          minVisualX: endX,
          barLeftX: lastMatchedBarRect.x
        });
      }
    }

    for (const anchor of rawAnchors) {
      points.push({ beat: anchor.beat, x: anchor.x });
    }

    // 跨小节留白平摊平滑：若跨小节线因头部留白造成瞬时提速，将超额速度平摊到上一小节末拍与本小节首拍之间
    for (let k = 1; k < rawAnchors.length - 1; k++) {
      const curr = rawAnchors[k];
      if (!curr.isMeasureStart) continue;

      const prev = points[k - 1];
      const next = rawAnchors[k + 1];
      const dtLeft = curr.beat - prev.beat;
      const dtRight = next.beat - curr.beat;
      if (dtLeft <= 1e-4 || dtRight <= 1e-4) continue;

      const vLeft = (curr.x - prev.x) / dtLeft;
      const vRight = (next.x - curr.x) / dtRight;
      if (vLeft <= vRight + 1e-3) continue;

      const uniformX = prev.x + (dtLeft / (dtLeft + dtRight)) * (next.x - prev.x);
      // 保障第 1 拍响起时游标仍在音符/品格视觉包围盒左缘以内且单调不越界
      const glyphLeftFloor = Math.max(curr.barLeftX + 6, curr.minVisualX);
      const maxCushionPx = 14;
      const minAllowedX = Math.max(prev.x, glyphLeftFloor, curr.x - maxCushionPx);
      const smoothedX = Math.max(minAllowedX, Math.min(curr.x, uniformX));
      points[k].x = Math.min(curr.x, Math.max(prev.x, smoothedX));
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

  const xToBeat = (scoreX: number): number => {
    if (points.length === 0) return 0;
    if (scoreX <= points[0].x) return points[0].beat;
    const last = points[points.length - 1];
    if (scoreX >= last.x) return last.beat;

    let lo = 0;
    let hi = points.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (points[mid].x <= scoreX) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const a = points[lo];
    const b = points[lo + 1];
    const dx = b.x - a.x;
    if (dx <= 1e-6) return a.beat;
    const ratio = (scoreX - a.x) / dx;
    return a.beat + ratio * (b.beat - a.beat);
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
    xToBeat,
    getMeasureHighlight
  };
}
