import { expect, it } from 'vitest';
import { defaultSound } from '@core/audio/mixSettings';
import { parseS2vProject, S2V_PROJECT_FORMAT, S2V_PROJECT_VERSION } from '@core/project/s2vProjectFile';
import { exportProfile } from '@core/video/exportProfile';
import { outputSettings } from '@core/video/settings';
import { encodeArgs } from '../../src/main/export/codecs';

const sheet = { height: 220, band: null, badges: [] };
function project(output?: unknown) {
  return parseS2vProject(JSON.stringify({
    format: S2V_PROJECT_FORMAT, version: S2V_PROJECT_VERSION,
    scoreSource: { kind: 'demo', embedded: 'YWJj' },
    snapshot: { initialBpm: 120, measures: [{ numerator: 4, denominator: 4 }], sound: defaultSound(), output }
  })).snapshot;
}

it('全段、无声和仅合成使用完全相同的帧轴，拍声单独跟随工程', () => {
  const p = project();
  p.countInEnabled = true;
  const full = exportProfile(p, sheet);
  expect(full).toMatchObject({ fps: 60, format: 'mp4', width: 1920, height: 1080,
    audio: { source: 'mix', countClick: true, songClick: false } });
  expect(full.start).toBeLessThan(0);
  p.output.fullSource = 'silent';
  const silent = exportProfile(p, sheet);
  expect(silent.frames).toEqual(full.frames);
  expect(silent.start).toBe(full.start);
  expect(silent.audioCodec).toBeNull();
  p.output.fullSource = 'synth';
  p.output.songClick = true;
  expect(exportProfile(p, sheet).audio.songClick).toBe(true);
  p.sound.enabled = false;
  expect(() => exportProfile(p, sheet)).toThrow(/开启/);
  p.output.fullSource = 'recording';
  expect(() => exportProfile(p, sheet)).toThrow(/录音/);
});

it('透明横条默认无声 WebM，异常的格式值同样回落到 VP9，带声时使用 Opus', () => {
  const p = project();
  p.visual.videoMode = 'overlayStrip';
  const strip = exportProfile(p, sheet);
  expect(strip).toMatchObject({ format: 'webm', videoCodec: 'libvpx-vp9', width: 1920, height: 368,
    audioCodec: null, transparent: true });
  expect(encodeArgs(strip)).toContain('yuva420p');
  expect(outputSettings({ stripFormat: '-vf' }).stripFormat).toBe('webm');
  p.output.stripSource = 'mix';
  expect(exportProfile(p, sheet).audioCodec).toBe('libopus');
});

it.each([
  ['mov-png', 'png', 'rgba'],
  ['mov', 'prores_ks', 'yuva444p10le']
] as const)('工程读回 %s 时使用相应的透明 MOV 编码，和全屏 MOV 互不影响', (id, codec, pixels) => {
  const p = project({ stripFormat: id, stripSource: 'mix', fullFormat: 'mov' });
  p.visual.videoMode = 'overlayStrip';
  const strip = exportProfile(p, sheet);
  expect(strip).toMatchObject({ format: 'mov', videoCodec: codec, audioCodec: 'pcm_s24le', transparent: true });
  const args = encodeArgs(strip, '声音.raw');
  expect(args[args.indexOf('-pix_fmt') + 1]).toBe(pixels);
  expect(args).not.toContain('-crf');
  p.output.quality = 'best';
  expect(exportProfile(p, sheet).estimatedBytes).toBe(strip.estimatedBytes);
  p.output.movAudio = 'aac';
  expect(exportProfile(p, sheet).audioCodec).toBe('aac');
  p.visual.videoMode = 'fullscreen';
  p.output.movAudio = 'pcm';
  expect(exportProfile(p, sheet)).toMatchObject({ format: 'mov', videoCodec: 'libx264',
    audioCodec: 'aac', transparent: false });
});

it('同一透明画面按实际编码分别估算体积', () => {
  const p = project();
  p.visual.videoMode = 'overlayStrip';
  const webm = exportProfile(p, sheet);
  p.output.stripFormat = 'mov-png';
  const png = exportProfile(p, sheet);
  p.output.stripFormat = 'mov';
  const prores = exportProfile(p, sheet);
  expect(png.estimatedBytes).toBeGreaterThan(webm.estimatedBytes);
  expect(png.estimatedBytes).toBeLessThan(prores.estimatedBytes);
});

it('按可用并行度为视频分配线程，预留绘制余量，编码画质保持不变', () => {
  const p = project({ quality: 'standard' });
  const profile = exportProfile(p, sheet);
  for (const [cpus, threads] of [[1, 1], [4, 3], [8, 6], [16, 12], [32, 12]]) {
    const args = encodeArgs(profile, '混音.raw', cpus);
    expect(args[args.indexOf('-threads:v') + 1]).toBe(String(threads));
    expect(args[args.indexOf('-crf') + 1]).toBe('22');
    expect(args[args.indexOf('-preset') + 1]).toBe('veryfast');
  }
});

it('按滚动谱面实测量级估计 1080p60 标准 H.264，独立计入音频且不限制编码码率', () => {
  const p = project({ quality: 'standard' });
  p.countInEnabled = false;
  const size = (quality: 'standard' | 'high' | 'best') => {
    p.output.quality = quality;
    return exportProfile(p, { ...sheet, height: 1300 });
  };
  const full = size('standard');
  const sevenMinutes = full.estimatedBytes / full.duration * 420;
  expect(sevenMinutes).toBeGreaterThan(115e6);
  expect(sevenMinutes).toBeLessThan(195e6);
  expect(encodeArgs(full, '混音.raw')).not.toContain('-b:v');
  p.output.fullSource = 'silent';
  const silent = size('standard');
  expect(full.estimatedBytes - silent.estimatedBytes).toBeCloseTo(full.duration * 24000, 0);
  const high = size('high');
  expect(high.estimatedBytes).toBeGreaterThan(silent.estimatedBytes);
  expect(size('best').estimatedBytes).toBeGreaterThan(high.estimatedBytes);
});

it('WAV 不依赖谱面绘制和当前视频格式', () => {
  const p = project();
  p.visual.videoMode = 'overlayStrip';
  p.output.kind = 'wav';
  const wav = exportProfile(p, null);
  expect(wav.format).toBe('wav');
  expect(wav.estimatedBytes).toBe(wav.samples * 6 + 1024);
  expect(encodeArgs(wav)).not.toContain('-c:v');
});

it('帧与采样以同一入点起算，禁止将外来参数透传给编码器', () => {
  const p = project();
  p.output = outputSettings({ fps: 30, range: { kind: 'time', start: .3, end: 1.004 },
    fullFormat: '-vf', quality: '-threads', fullSource: 'unknown' });
  const item = exportProfile(p, sheet);
  expect(item).toMatchObject({ frames: 22, samples: 33792, format: 'mp4' });
  expect(encodeArgs(item)).not.toContain('-vf');
  expect(() => exportProfile(p, null)).toThrow(/排版/);
  p.initialBpm = null;
  expect(() => exportProfile(p, sheet)).toThrow(/速度/);
});
