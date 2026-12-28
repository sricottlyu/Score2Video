import { PEAK_BUCKET_FINE, sampleWaveformColumns } from '@core/audio/waveformPeaks';
import type { DecodedExternalAudio } from '@renderer/audio/externalAudioPlayer';
import { visibleMarkers, type ReviewTimeline, type WaveView } from './reviewTimeline';

interface Overlay {
  labels: readonly { text: string }[];
  markerSample: string;
  timeline: ReviewTimeline;
  selected: number;
  bounds: { start: number; end: number };
}

// 在大倍率下读取可见区的原始样本，避免将约 5 毫秒的峰值块误作真实起音边界。
function columns({ peaks, audioBuffer }: DecodedExternalAudio, view: WaveView, count: number) {
  const step = view.span * peaks.sampleRate / count;
  if (step >= PEAK_BUCKET_FINE / 4) return sampleWaveformColumns(peaks, {
    viewStartSec: view.start, audioOffsetSec: 0, pxPerSec: count / view.span, columnCount: count
  });
  const data = new Float32Array(count * 2);
  const first = view.start * peaks.sampleRate;
  for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
    const channel = audioBuffer.getChannelData(ch);
    for (let i = 0; i < count; i++) {
      const end = Math.min(channel.length, Math.ceil(first + (i + 1) * step));
      for (let j = Math.floor(first + i * step); j < end; j++) {
        data[2 * i] = Math.min(data[2 * i], channel[j]);
        data[2 * i + 1] = Math.max(data[2 * i + 1], channel[j]);
      }
    }
  }
  return data;
}

export function drawReviewWave(canvas: HTMLCanvasElement, asset: DecodedExternalAudio, view: WaveView, overlay?: Overlay) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const header = overlay ? 22 : 0;
  const middle = (header + height) * ratio / 2;
  const amplitude = (height - header) * ratio * .45;
  const data = columns(asset, view, canvas.width);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = overlay ? '#43a7ce' : '#689bb9';
  for (let i = 0; i < canvas.width; i++) {
    const lo = data[i * 2], hi = data[i * 2 + 1];
    ctx.fillRect(i, middle - hi * amplitude, 1, Math.max(1, (hi - lo) * amplitude));
  }
  if (!overlay) return;
  const { timeline, selected, bounds } = overlay;
  ctx.scale(ratio, ratio);
  const px = width / view.span;
  const x = (t: number) => (t - view.start) * px;
  ctx.fillStyle = '#080d16ba';
  ctx.fillRect(0, 0, x(bounds.start), height);
  ctx.fillRect(x(bounds.end), 0, width - x(bounds.end), height);
  ctx.font = 'bold 12px "Microsoft YaHei UI", sans-serif';
  const labelWidth = ctx.measureText(overlay.markerSample).width + 14;
  for (const bar of timeline.bars) {
    if (bar.end < view.start) continue;
    if (bar.holdStart - bar.gap > view.start + view.span) break;
    ctx.fillStyle = '#ac8fff40';
    ctx.fillRect(x(bar.holdStart - bar.gap), header, (bar.start - bar.holdStart + bar.gap) * px, height - header);
    if ((bar.end - bar.start) * px < (bar.pulses.length + 1) * 32) continue;
    ctx.fillStyle = '#d2e6ff45';
    for (const pulse of bar.pulses) ctx.fillRect(x(pulse), header, 1, height - header);
  }
  for (const mark of visibleMarkers(timeline.bars, view, width, labelWidth, selected)) {
    const { index, quality, inferred } = mark.bar;
    ctx.fillStyle = selected === index ? '#9bd5ff' : inferred ? '#c4adff' : quality < .55 ? '#fbbf24' : '#64efc6';
    ctx.fillText(overlay.labels[index].text, mark.labelX, 16);
    ctx.fillRect(mark.x, header, 1, height - header);
  }
}
