import { availableParallelism } from 'node:os';
import { MIX_RATE } from '@core/audio/mixSettings';
import type { ExportProfile } from '@core/video/exportProfile';

const pcm = ['-f', 'f32le', '-ar', String(MIX_RATE), '-ac', '2'];

function videoArgs(codec: NonNullable<ExportProfile['videoCodec']>, quality: ExportProfile['quality']): string[] {
  switch (codec) {
    case 'libx264':
      return ['-preset', 'veryfast', '-crf', { standard: '22', high: '18', best: '14' }[quality], '-pix_fmt', 'yuv420p'];
    case 'libvpx-vp9':
      return ['-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-row-mt', '1', '-deadline', 'good',
        '-cpu-used', '4', '-b:v', '0', '-crf', { standard: '32', high: '24', best: '16' }[quality]];
    case 'png':
      // 直接封装 RGBA 帧。谱面含大块纯色，关闭行预测可减小体积，压缩级别不改变像素。
      return ['-pix_fmt', 'rgba', '-pred', 'none', '-compression_level', '7'];
    case 'prores_ks':
      return ['-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16', '-vendor', 'apl0'];
  }
}

// 命令行只由受限选项生成。文件名作为独立参数传递，不经过命令解释器。
export function encodeArgs(p: ExportProfile, mix?: string, cpus = availableParallelism()): string[] {
  const args: string[] = ['-filter_threads', '2'];
  if (p.videoCodec) {
    // 为绘制、色彩转换和编辑器留出余量。透明格式的单帧占用更大，限制同时在途的帧。
    const limit = p.videoCodec === 'libx264' ? 12 : 8;
    const threads = Math.max(1, Math.min(limit, Math.floor(cpus * .75)));
    args.push('-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', p.width + 'x' + p.height,
      '-framerate', String(p.fps), '-i', 'pipe:0');
    if (mix && p.audioCodec) args.push(...pcm, '-i', mix);
    args.push('-map', '0:v:0', '-c:v', p.videoCodec, '-threads:v', String(threads), ...videoArgs(p.videoCodec, p.quality));
  } else {
    args.push(...pcm, '-i', 'pipe:0', '-rf64', 'auto');
  }
  if (p.audioCodec) {
    args.push('-map', p.videoCodec ? '1:a:0' : '0:a:0', '-c:a', p.audioCodec);
    if (p.audioCodec !== 'pcm_s24le') args.push('-b:a', '192k');
  } else {
    args.push('-an');
  }
  if (p.format === 'mp4' || p.format === 'mov') args.push('-movflags', '+faststart');
  return args;
}

export function decodeArgs(file: string, channels: number, firstFrame: number) {
  // 单声道与 Web Audio 一致地复制到左右，避免自动分配声道时产生约 3 dB 衰减。
  const copyMono = channels === 1 ? 'pan=stereo|c0=c0|c1=c0,' : '';
  const filter = copyMono + 'aresample=' + MIX_RATE + ',atrim=start_sample=' + firstFrame;
  return ['-protocol_whitelist', 'file,pipe', '-format_whitelist', 'wav,mp3,flac,ogg,aac,mov',
    '-i', file, '-map', '0:a:0', '-vn', '-sn', '-dn', '-af', filter, ...pcm, 'pipe:1'];
}
