import { sampleWaveformColumns } from '@core/audio/waveformPeaks';
import { dbToLinearGain } from '@core/project/s2vProjectFile';
import type { WaveformPeakData } from '@core/audio/waveformPeaks';
import type { ExternalAudioSnapshot } from '@core/project/s2vProjectFile';
import { timeToTimelineX, timelineXToTime } from '@core/timeline/magneticSnap';
import type { CachedTimelineLayout } from './timelineCanvas';

export function drawAudioLane(
  ctx: CanvasRenderingContext2D, layout: Omit<CachedTimelineLayout, 'lane'>,
  externalAudio: ExternalAudioSnapshot, externalAudioPeaks: WaveformPeakData | undefined,
  effectiveAudioWindow: { startSec: number; endSec: number } | null
) {
  const { width, height, audioTop, audioHeight, viewStartSec, pxPerSec } = layout;
  ctx.strokeStyle = '#2c3240';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, audioTop);
  ctx.lineTo(width, audioTop);
  ctx.stroke();

  const clipStartPx = timeToTimelineX(externalAudio.offsetSec, viewStartSec, pxPerSec);
  const clipEndPx = timeToTimelineX(
    externalAudio.offsetSec + externalAudio.durationSec,
    viewStartSec,
    pxPerSec
  );
  const visStartPx = Math.max(0, clipStartPx);
  const visEndPx = Math.min(width, clipEndPx);

  if (visEndPx > visStartPx) {
    ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.fillRect(visStartPx, audioTop + 2, visEndPx - visStartPx, audioHeight - 4);
  }

  const midY = audioTop + audioHeight / 2;
  const maxAmp = Math.max(10, audioHeight * 0.42);
  const gainMul = dbToLinearGain(externalAudio.gainDb);
  const activeStart = effectiveAudioWindow?.startSec ?? 0;
  const activeEnd = effectiveAudioWindow?.endSec ?? externalAudio.clipEndSec;

  if (externalAudioPeaks) {
    const cols = sampleWaveformColumns(externalAudioPeaks, {
      audioOffsetSec: externalAudio.offsetSec,
      viewStartSec,
      pxPerSec,
      columnCount: width
    });

    for (let px = 0; px < width; px++) {
      const minV = cols[px * 2];
      const maxV = cols[px * 2 + 1];
      if (minV === 0 && maxV === 0) continue;

      const colTime = timelineXToTime(px, viewStartSec, pxPerSec);
      const isMutedOut = colTime < activeStart - 1e-4 || colTime > activeEnd + 1e-4;
      const scaledMin = Math.max(-1, minV * gainMul);
      const scaledMax = Math.min(1, maxV * gainMul);
      const isClipping = !isMutedOut && (maxV * gainMul > 0.99 || minV * gainMul < -0.99);

      const topY = midY - scaledMax * maxAmp;
      const botY = midY - scaledMin * maxAmp;

      ctx.fillStyle = isMutedOut
        ? 'rgba(100, 116, 139, 0.42)'
        : isClipping
          ? 'rgba(245, 158, 11, 0.92)'
          : 'rgba(56, 189, 248, 0.85)';
      ctx.fillRect(px, topY, 1, Math.max(1.5, botY - topY));
    }
  }

  const drawMutedMask = (fromX: number, toX: number) => {
    const left = Math.max(visStartPx, fromX);
    const right = Math.min(visEndPx, toX);
    if (right <= left) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, audioTop + 2, right - left, audioHeight - 4);
    ctx.clip();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
    ctx.fillRect(left, audioTop + 2, right - left, audioHeight - 4);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    for (let x = left - audioHeight; x < right + audioHeight; x += 8) {
      ctx.beginPath();
      ctx.moveTo(x, audioTop + audioHeight);
      ctx.lineTo(x + audioHeight, audioTop);
      ctx.stroke();
    }
    ctx.restore();
  };

  drawMutedMask(clipStartPx, timeToTimelineX(activeStart, viewStartSec, pxPerSec));
  drawMutedMask(timeToTimelineX(activeEnd, viewStartSec, pxPerSec), clipEndPx);

  if (externalAudio.keepPreZeroAudio) {
    const trimStartX = timeToTimelineX(externalAudio.clipStartSec, viewStartSec, pxPerSec);
    if (trimStartX >= -10 && trimStartX <= width + 10) {
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(trimStartX, audioTop + 2);
      ctx.lineTo(trimStartX, height - 2);
      ctx.stroke();

      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.moveTo(trimStartX, audioTop + 2);
      ctx.lineTo(trimStartX + 10, audioTop + 2);
      ctx.lineTo(trimStartX, audioTop + 12);
      ctx.closePath();
      ctx.fill();
    }
  }

  const trimEndX = timeToTimelineX(externalAudio.clipEndSec, viewStartSec, pxPerSec);
  if (trimEndX >= -10 && trimEndX <= width + 10) {
    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(trimEndX, audioTop + 2);
    ctx.lineTo(trimEndX, height - 2);
    ctx.stroke();

    ctx.fillStyle = '#f97316';
    ctx.beginPath();
    ctx.moveTo(trimEndX, audioTop + 2);
    ctx.lineTo(trimEndX - 10, audioTop + 2);
    ctx.lineTo(trimEndX, audioTop + 12);
    ctx.closePath();
    ctx.fill();
  }

  ctx.font = '600 10px "Microsoft YaHei UI", "Segoe UI", sans-serif';
  const labelX = Math.max(8, Math.min(width - 240, visStartPx + 8));
  const gainTag = `${externalAudio.gainDb >= 0 ? '+' : ''}${externalAudio.gainDb.toFixed(1)}dB`;
  const offsetTxt = `音频 · ${externalAudio.fileName} (${externalAudio.offsetSec >= 0 ? '+' : ''}${externalAudio.offsetSec.toFixed(3)}s · ${gainTag})`;
  ctx.fillStyle = '#bae6fd';
  ctx.fillText(offsetTxt, labelX, audioTop + 13);
}
