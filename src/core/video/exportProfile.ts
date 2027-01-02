import { MIX_RATE, requireSource, type AudioOptions, type ClickMode } from '../audio/mixSettings';
import { projectTiming } from '../project/projectTiming';
import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { frameCount } from './frameCount';
import { resolveRange } from './exportRange';
import { videoLayout } from './layout';
import { stripPreset } from './settings';
import type { ScoreGeometry } from './sheet';

export type ExportProfile = ReturnType<typeof exportProfile>;

function audioOptions(s: EditableProjectSnapshot): AudioOptions {
  const { output: o, sound, visual } = s;
  const source = o.kind === 'wav' ? o.wavSource : visual.videoMode === 'overlayStrip' ? o.stripSource : o.fullSource;
  const click = (choice: boolean | null, mode: ClickMode) =>
    source !== 'silent' && (choice ?? (mode === 'audio' || mode === 'both'));
  return { source, countClick: click(o.countClick, sound.countMode), songClick: click(o.songClick, sound.songMode) };
}

// 帧数和采样数分别从原始时长推导，避免先对整帧取整再把尾部静音带入 WAV。
export function exportProfile(s: EditableProjectSnapshot, sheet: ScoreGeometry | null, timing = projectTiming(s)) {
  if (s.initialBpm === null || !s.measures.length) throw new Error('请先导入曲谱并设置起始速度。');
  const { output: o, visual } = s;
  const wav = o.kind === 'wav';
  const strip = !wav && visual.videoMode === 'overlayStrip' ? stripPreset(o.stripFormat) : null;
  const format = wav ? 'wav' : strip?.format ?? o.fullFormat;
  const videoCodec = wav ? null : strip?.videoCodec ?? 'libx264';
  const formatLabel = strip?.label ?? format.toUpperCase();
  const { start, end } = resolveRange(o.range, timing);
  const duration = end - start;
  const samples = frameCount(duration, MIX_RATE);
  const frames = wav ? 0 : frameCount(duration, o.fps);
  if (!Number.isSafeInteger(samples) || samples < 1) throw new Error('导出时长无效，请检查入点和出点。');
  if (!wav && !sheet) throw new Error('请等待曲谱排版完成。');
  const layout = !wav && sheet ? videoLayout(sheet, s) : null;
  const width = layout?.width ?? 0;
  const height = layout?.height ?? 0;
  const audio = audioOptions(s);
  requireSource(s, audio.source);
  const audioCodec = audio.source === 'silent' ? null : format === 'webm' ? 'libopus'
    : wav || (strip && o.movAudio === 'pcm') ? 'pcm_s24le' : 'aac';
  // 以 1080p60 滚动曲谱的实测码率折算。大片纯色和重复谱线容易压缩，画质仍由编码器控制。
  const units = width * height / (1920 * 1080) * frames / 60;
  const mbps = videoCodec ? {
    libx264: { standard: 2.6, high: 4.3, best: 6.5 }[o.quality],
    'libvpx-vp9': { standard: 5, high: 10, best: 20 }[o.quality],
    png: 65,
    prores_ks: 700
  }[videoCodec] : 0;
  const audioBytes = audioCodec === 'pcm_s24le' ? samples * 6 : audioCodec ? duration * 24000 : 0;
  const estimatedBytes = Math.ceil(units * mbps * 125000 + audioBytes + 1024);
  const scratchBytes = !wav && audioCodec ? samples * 8 : 0;
  if (!Number.isSafeInteger(estimatedBytes + scratchBytes)) throw new Error('导出范围过大，请缩短选段。');
  return { start, end, duration, format, formatLabel, width, height, transparent: !!strip, videoCodec, audioCodec, audio,
    fps: o.fps, quality: o.quality, frames, samples, estimatedBytes, scratchBytes } as const;
}
