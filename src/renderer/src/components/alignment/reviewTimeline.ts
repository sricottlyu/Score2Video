import type { Click } from '@core/audio/performancePlan';
import type { Match } from '@core/alignment/guide';
import { floorIndex } from '@core/floorIndex';
import { pulseCount, pulseLength } from '@core/tempo/measureTiming';
import type { TempoMap } from '@core/tempo/tempoMap';

export interface WaveView { start: number; span: number }
export const MIN_SPAN = .25;

export function waveView(duration: number, span: number, time: number, fraction = .5): WaveView {
  span = Math.min(duration, Math.max(MIN_SPAN, span));
  return { start: Math.max(0, Math.min(duration - span, time - fraction * span)), span };
}

export function zoomAt(view: WaveView, duration: number, span: number, fraction: number) {
  return waveView(duration, span, view.start + fraction * view.span, fraction);
}

export interface ScoreLocation {
  index: number;
  beat: number;
  pulse: number;
  holding: boolean;
}

export function scoreLocation(tempo: TempoMap, time: number): ScoreLocation {
  const { measure, beat, pulseIndex } = tempo.positionAtTime(time)!;
  return { index: measure.measureIndex, beat, pulse: pulseIndex + 1, holding: !!tempo.holds.atTime(time) };
}

export type ReviewTimeline = ReturnType<typeof reviewTimeline>;

// 拟合完成用草稿时钟。未完成时仅在各自匹配的区间估计拍位，不跨过缺失小节或额外录音插值。
export function reviewTimeline(rows: Match[], from: number, tempo: TempoMap, offset?: number) {
  const bars = rows.flatMap((row, i) => {
    if (row.missing) return [];
    const index = from + i;
    const m = tempo.measureAt(index)!;
    const startTime = tempo.beatToTimeSec(m.startBeat);
    const endTime = tempo.beatToTimeSec(tempo.getBarStartBeat(index + 1), 'start');
    const enterTime = tempo.beatToTimeSec(m.startBeat, 'start');
    const next = rows[i + 1];
    const nextHold = tempo.holds.atBeat(tempo.getBarStartBeat(index + 1))?.durationSec ?? 0;
    const start = offset === undefined ? row.start : startTime - offset;
    const end = offset !== undefined ? endTime - offset : next && !next.missing
      ? next.start - next.gap - nextHold : row.end;
    if (end <= start || endTime <= startTime) return [];
    const rate = offset === undefined ? (endTime - startTime) / (end - start) : 1;
    // 波形刻度和拍声使用同一映射。小节线上的等待先单独走完，再按本节时长伸缩。
    const fileTime = (t: number) => start + (t - startTime) / (t < startTime ? 1 : rate);
    const pulses = Array.from({ length: pulseCount(m) - 1 }, (_, k) =>
      fileTime(tempo.beatToTimeSec(m.startBeat + (k + 1) * pulseLength(m.denominator))));
    return [{ index, start, end, startTime, enterTime, endTime, fileTime, rate, pulses, quality: row.quality, inferred: row.inferred,
      holdStart: fileTime(enterTime), gap: offset === undefined ? row.gap : 0 }];
  });
  function locate(seconds: number): ScoreLocation | undefined {
    const bar = bars[floorIndex(bars, seconds, b => b.holdStart)];
    if (!bar || seconds < bar.holdStart || seconds >= bar.end) return;
    const time = bar.startTime + (seconds - bar.start) * (seconds < bar.start ? 1 : bar.rate);
    return scoreLocation(tempo, time);
  }
  // 两组时间都已按演奏顺序排列。只投射有小节线的区间，缺口、额外录音和选段外不补拍。
  function recordingClicks(score: readonly Click[], audioOffset: number) {
    const clicks: Click[] = [];
    let i = 0;
    for (const bar of bars) {
      while (i < score.length && score[i].time < bar.enterTime) i++;
      while (i < score.length && score[i].time < bar.endTime) {
        const click = score[i++];
        clicks.push(offset === undefined ? { ...click, time: bar.fileTime(click.time) + audioOffset } : click);
      }
    }
    return clicks;
  }
  return { bars, locate, recordingClicks, estimated: offset === undefined };
}

// 线和编号一起抽稀。先给选中小节留位置，靠右的文字向左收进可视区。
export function visibleMarkers(bars: ReviewTimeline['bars'], view: WaveView,
  width: number, labelWidth: number, selected: number) {
  const px = width / view.span;
  const markers = [];
  for (let i = floorIndex(bars, view.start, b => b.start); i < bars.length; i++) {
    const bar = bars[i];
    const x = (bar.start - view.start) * px;
    if (x > width) break;
    if (x >= 0) markers.push({ bar, x, labelX: Math.max(0, Math.min(x + 4, width - labelWidth)) });
  }
  const focus = markers.find(m => m.bar.index === selected);
  let edge = 0;
  return markers.filter(m => {
    if (m !== focus && (m.labelX < edge || (focus && Math.abs(m.labelX - focus.labelX) < labelWidth))) return false;
    edge = m.labelX + labelWidth;
    return true;
  });
}
