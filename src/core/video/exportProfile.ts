import { MIX_RATE, requireSource, type AudioOptions, type ClickMode } from '../audio/mixSettings';
import { projectTiming } from '../project/projectTiming';
import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { frameCount } from './frameCount';
import { resolveRange } from './exportRange';
import { videoLayout } from './layout';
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
  const transparent = !wav && visual.videoMode === 'overlayStrip';
  const format = wav ? 'wav' : transparent ? o.stripFormat : o.fullFormat;
  const { start, end } = resolveRange(o.range, timing);
  const duration = end - start;
  const samples = frameCount(duration, MIX_RATE);
  const frames = wav ? 0 : frameCount(duration, o.fps);
  if (!Number.isSafeInteger(samples) || samples < 1) throw new Error('导出时长无效，请检查入点和出点。');
  if (!wav && !sheet) throw new Error('请等待曲谱排版完成。');
  const layout = !wav && sheet ? videoLayout(sheet, visual.videoMode, visual.canvas) : null;
  const width = layout?.width ?? 0;
  const height = layout?.height ?? 0;
  const audio = audioOptions(s);
  requireSource(s, audio.source);
  const videoCodec = wav ? null : !transparent ? 'libx264' : format === 'mov' ? 'prores_ks' : 'libvpx-vp9';
  const audioCodec = audio.source === 'silent' ? null : format === 'webm' ? 'libopus'
    : wav || (transparent && o.movAudio === 'pcm') ? 'pcm_s24le' : 'aac';
  // 除 PCM 外均为估计值。矢量谱面的压缩率随滚动速度与颜色细节变化。
  const units = width * height / (1920 * 1080) * frames / 30;
  const mbps = videoCodec === 'prores_ks' ? 350 : { standard: 5, high: 10, best: 20 }[o.quality];
  const audioBytes = audioCodec === 'pcm_s24le' ? samples * 6 : audioCodec ? duration * 24000 : 0;
  const estimatedBytes = Math.ceil(units * mbps * 125000 + audioBytes + 1024);
  const scratchBytes = !wav && audioCodec ? samples * 8 : 0;
  if (!Number.isSafeInteger(estimatedBytes + scratchBytes)) throw new Error('导出范围过大，请缩短选段。');
  return { start, end, duration, format, width, height, transparent, videoCodec, audioCodec, audio,
    fps: o.fps, quality: o.quality, frames, samples, estimatedBytes, scratchBytes } as const;
}
