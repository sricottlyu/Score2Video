import type { WaveformPeakData } from '@core/audio/waveformPeaks';
import type { ExternalAudioSnapshot } from '@core/project/s2vProjectFile';
import type { TempoMap } from '@core/tempo/tempoMap';
import type { SpeedSide, TempoKeyframe } from '@core/tempo/tempoSegment';
import { buildVisibleTimelineGrid, clampTimelineZoom, timeToTimelineX, type SnapCandidateKind,
  type TimelineBarlineTick, type VisibleTimelineGrid } from '@core/timeline/magneticSnap';
import { drawTempoLane, tempoAxis, type TempoLane } from './tempoLane';
import { drawAudioLane } from './audioLane';

export const RULER_HEIGHT = 38;

export interface CachedTimelineLayout {
  width: number;
  height: number;
  viewStartSec: number;
  viewEndSec: number;
  pxPerSec: number;
  grid: VisibleTimelineGrid;
  axis: ReturnType<typeof tempoAxis>;
  audioTop: number;
  audioHeight: number;
  showAudioLane: boolean;
  lane: TempoLane;
}

export interface AudioDropPreviewState {
  timeSec: number;
  x: number;
  snappedKind: SnapCandidateKind | null;
}

interface TimelinePaintOptions {
  width: number;
  height: number;
  timelinePxPerSec: number;
  timelineViewStartSec: number;
  tempoEngine: TempoMap;
  keyframes: TempoKeyframe[];
  selectedKeyframeId: string | null;
  selectedSide: SpeedSide;
  dragBpmRange: { min: number; max: number } | null;
  showAudioLane: boolean;
  externalAudio: ExternalAudioSnapshot | null;
  externalAudioPeaks?: WaveformPeakData;
  effectiveAudioWindow: { startSec: number; endSec: number } | null;
}

function fitCanvas(canvas: HTMLCanvasElement, width: number, height: number) {
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
  }
  return dpr;
}

// 绘制和命中测试共用同一份坐标，鼠标事件无需再推算节点位置。
export function drawTimelineBase(offscreen: HTMLCanvasElement, options: TimelinePaintOptions): CachedTimelineLayout | null {
  const { width, height, timelinePxPerSec, timelineViewStartSec, tempoEngine, keyframes, selectedKeyframeId,
    selectedSide, dragBpmRange, showAudioLane, externalAudio, externalAudioPeaks, effectiveAudioWindow } = options;
  const dpr = fitCanvas(offscreen, width, height);
  const ctx = offscreen.getContext('2d');
  if (!ctx) return null;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);

  const pxPerSec = clampTimelineZoom(timelinePxPerSec);
  const viewStartSec = timelineViewStartSec;
  const viewEndSec = viewStartSec + width / pxPerSec;

  const tempoTop = RULER_HEIGHT;
  const tempoHeight = showAudioLane
    ? Math.max(76, Math.round((height - RULER_HEIGHT) * 0.52))
    : Math.max(90, height - RULER_HEIGHT);
  const audioTop = tempoTop + tempoHeight;
  const audioHeight = showAudioLane ? Math.max(72, height - audioTop) : 0;

  const axis = tempoAxis(keyframes, tempoTop, tempoHeight, dragBpmRange);
  const grid = buildVisibleTimelineGrid({
    engine: tempoEngine,
    viewStartSec,
    viewEndSec,
    pxPerSec
  });

  const layout = { width, height, viewStartSec, viewEndSec, pxPerSec, grid, axis, audioTop, audioHeight, showAudioLane };
  drawRuler(ctx, layout, tempoEngine.measureCount);
  // 4. 速度曲线泳道
  const refBpms = [axis.min, Math.round((axis.min + axis.max) / 2), axis.max];
  ctx.font = '10px ui-monospace, Consolas, monospace';
  for (const rb of refBpms) {
    const ry = axis.yAt(rb);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(0, ry);
    ctx.lineTo(width, ry);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.6)';
    ctx.fillText(`${rb}`, 6, ry - 3);
  }

  const lane = drawTempoLane(ctx, keyframes, tempoEngine, {
    width, pxPerSec, viewStartSec, bottom: audioTop,
    yAt: axis.yAt
  }, selectedKeyframeId, selectedSide);

  ctx.font = '600 10px "Microsoft YaHei UI", "Segoe UI", sans-serif';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.78)';
  ctx.fillText('速度曲线 (BPM)', 44, tempoTop + 13);

  // 停留不属于速度区间。两条边界之间不绘制 BPM，保留完整波形。
  for (const hold of tempoEngine.holds.windows) {
    if (hold.end < viewStartSec || hold.start > viewEndSec) continue;
    const left = timeToTimelineX(hold.start, viewStartSec, pxPerSec);
    const right = timeToTimelineX(hold.end, viewStartSec, pxPerSec);
    ctx.fillStyle = '#24223b';
    ctx.fillRect(left, tempoTop, right - left, tempoHeight);
    ctx.fillStyle = '#b6a4ff';
    for (const x of [left, right]) ctx.fillRect(x, tempoTop, 1.5, tempoHeight);
    const label = '停留 ' + hold.durationSec.toFixed(3) + ' s';
    const x = Math.max(0, left) + 6;
    if (right - x > ctx.measureText(label).width + 4) ctx.fillText(label, x, tempoTop + tempoHeight / 2);
  }

  if (showAudioLane && externalAudio) {
    drawAudioLane(ctx, layout, externalAudio, externalAudioPeaks, effectiveAudioWindow);
  }
  ctx.restore();
  return { ...layout, lane };
}

function drawRuler(ctx: CanvasRenderingContext2D, layout: Omit<CachedTimelineLayout, 'lane'>, measureCount: number) {
  const { width, height, viewStartSec, pxPerSec, grid } = layout;
  // 1. 背景分区底色
  ctx.fillStyle = '#12151d';
  ctx.fillRect(0, 0, width, height);

  const zeroX = timeToTimelineX(0, viewStartSec, pxPerSec);
  if (zeroX > 0) {
    ctx.fillStyle = 'rgba(30, 41, 59, 0.42)';
    ctx.fillRect(0, 0, Math.min(width, zeroX), height);
  }

  ctx.fillStyle = '#181c25';
  ctx.fillRect(0, 0, width, RULER_HEIGHT);

  // 2. 小节线与拍点微网格
  for (const bt of grid.beatTicks) {
    if (bt.x < 0 || bt.x > width) continue;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bt.x, RULER_HEIGHT - 7);
    ctx.lineTo(bt.x, height);
    ctx.stroke();
  }

  for (const bar of grid.barlines) {
    if (bar.x < -10 || bar.x > width + 10) continue;
    ctx.strokeStyle = bar.hasKeyframe
      ? 'rgba(245, 158, 11, 0.58)'
      : 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bar.x, 0);
    ctx.lineTo(bar.x, height);
    ctx.stroke();

    if (bar.x >= -24 && bar.x <= width + 24) {
      const barIdxNum = bar.measureIndex + 1;
      const barLabel =
        bar.measureIndex < measureCount
          ? barIdxNum === bar.originalBarNumber
            ? `M${bar.originalBarNumber}`
            : `M${barIdxNum}(#${bar.originalBarNumber})`
          : '末';
      ctx.font = '600 10px "Microsoft YaHei UI", "Segoe UI", sans-serif';
      let labelOffsetX = 4;
      if (bar.showTimeSignature) {
        const tsText = `${bar.numerator}/${bar.denominator}`;
        ctx.fillStyle = '#93c5fd';
        ctx.fillText(tsText, bar.x + 4, RULER_HEIGHT - 6);
        labelOffsetX += ctx.measureText(tsText).width + 5;
      }
      ctx.fillStyle = bar.hasKeyframe ? '#fbbf24' : '#cbd5e1';
      ctx.fillText(barLabel, bar.x + labelOffsetX, RULER_HEIGHT - 6);

      if (bar.hasKeyframe) {
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(bar.x, 2);
        ctx.lineTo(bar.x + 5, 7);
        ctx.lineTo(bar.x, 12);
        ctx.lineTo(bar.x - 5, 7);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  // 3. 刻度尺秒/毫秒刻度
  ctx.font = '10px ui-monospace, SFMono-Regular, Consolas, monospace';
  for (const rt of grid.rulerTicks) {
    if (rt.x < -30 || rt.x > width + 30) continue;
    ctx.strokeStyle = rt.major ? 'rgba(203, 213, 225, 0.45)' : 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(rt.x, 0);
    ctx.lineTo(rt.x, rt.major ? 9 : 5);
    ctx.stroke();

    if (rt.major && rt.label) {
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(rt.label, rt.x + 3, 11);
    }
  }

  if (zeroX >= 0 && zeroX <= width) {
    ctx.strokeStyle = 'rgba(96, 165, 250, 0.72)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(zeroX, 0);
    ctx.lineTo(zeroX, height);
    ctx.stroke();
  }

  ctx.strokeStyle = '#2c3240';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, RULER_HEIGHT);
  ctx.lineTo(width, RULER_HEIGHT);
  ctx.stroke();
}

export function drawOverlay(
  canvas: HTMLCanvasElement, offscreen: HTMLCanvasElement, layout: CachedTimelineLayout,
  timeSec: number, hovered: TimelineBarlineTick | null, guide: { x: number; kind: SnapCandidateKind } | null,
  dropPrev: AudioDropPreviewState | null
) {
  const { width, height, viewStartSec, pxPerSec } = layout;
  const dpr = fitCanvas(canvas, width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(offscreen, 0, 0);
  ctx.scale(dpr, dpr);

  // 1. [W] 对轨悬停高亮小节线
  if (hovered && hovered.x >= -10 && hovered.x <= width + 10) {
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(hovered.x, 0);
    ctx.lineTo(hovered.x, height);
    ctx.stroke();
  }

  // 2. 拖拽时的磁吸辅助竖线
  if (guide && guide.x >= 0 && guide.x <= width) {
    ctx.strokeStyle =
      guide.kind === 'zero' ? '#60a5fa' : guide.kind === 'barline' ? '#fbbf24' : '#38bdf8';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(guide.x, 0);
    ctx.lineTo(guide.x, height);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 3. 文件拖入时间轴实时落点幽灵预览（松手前直观对齐拍点/小节线）
  if (dropPrev) {
    const bandTop = layout.showAudioLane ? layout.audioTop + 2 : Math.max(RULER_HEIGHT + 4, height - 64);
    const bandHeight = height - bandTop - 2;
    const ghostW = Math.max(48, Math.min(width - dropPrev.x, Math.max(80, pxPerSec * 4)));

    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.fillRect(dropPrev.x, bandTop, ghostW, bandHeight);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(dropPrev.x, 0);
    ctx.lineTo(dropPrev.x, height);
    ctx.stroke();

    const tag = `松开导入音频至 ${dropPrev.timeSec >= 0 ? '+' : ''}${dropPrev.timeSec.toFixed(3)}s`;
    ctx.font = '600 11px "Microsoft YaHei UI", "Segoe UI", sans-serif';
    const pillW = ctx.measureText(tag).width + 16;
    const pillX = Math.min(width - pillW - 8, Math.max(8, dropPrev.x + 6));
    const pillY = bandTop + 6;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, 22, 5);
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#e0f2fe';
    ctx.fillText(tag, pillX + 8, pillY + 15);
  }

  // 4. 播放头竖线与顶部三角游标
  const playheadX = timeToTimelineX(timeSec, viewStartSec, pxPerSec);
  if (playheadX >= -8 && playheadX <= width + 8) {
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, height);
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(playheadX - 6, 0);
    ctx.lineTo(playheadX + 6, 0);
    ctx.lineTo(playheadX, 8);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}
