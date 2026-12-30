import { expect, it } from 'vitest';
import { defaultSound } from '@core/audio/mixSettings';
import { parseS2vProject, S2V_PROJECT_FORMAT, S2V_PROJECT_VERSION } from '@core/project/s2vProjectFile';
import { exportProfile } from '@core/video/exportProfile';
import { outputSettings } from '@core/video/settings';
import { encodeArgs } from '../../src/main/export/codecs';

const sheet = { height: 220, band: null, badges: [] };
function project() {
  return parseS2vProject(JSON.stringify({
    format: S2V_PROJECT_FORMAT, version: S2V_PROJECT_VERSION,
    scoreSource: { kind: 'demo', embedded: 'YWJj' },
    snapshot: { initialBpm: 120, measures: [{ numerator: 4, denominator: 4 }], sound: defaultSound() }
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

it('透明横条默认无声，切换格式时音轨与容器匹配，WAV 不依赖谱面绘制', () => {
  const p = project();
  p.visual.videoMode = 'overlayStrip';
  const strip = exportProfile(p, sheet);
  expect(strip).toMatchObject({ format: 'mov', width: 1920, height: 368, audioCodec: null, transparent: true });
  expect(encodeArgs(strip)).toContain('yuva444p10le');
  p.output.stripSource = 'mix';
  expect(exportProfile(p, sheet).audioCodec).toBe('pcm_s24le');
  p.output.movAudio = 'aac';
  expect(exportProfile(p, sheet).audioCodec).toBe('aac');
  p.output.stripFormat = 'webm';
  const webm = exportProfile(p, sheet);
  expect(webm.audioCodec).toBe('libopus');
  expect(encodeArgs(webm)).toContain('yuva420p');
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
