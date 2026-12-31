import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { projectTiming } from '@core/project/projectTiming';
import { parseS2vProject, S2V_PROJECT_FORMAT, S2V_PROJECT_VERSION } from '@core/project/s2vProjectFile';
import { defaultSound } from '@core/audio/mixSettings';
import { prepareMix } from '@core/audio/mixPlan';
import { loadAndPrepareAlphaTex } from '@core/score/scoreLoader';
import type { VideoSheet } from '@core/video/frame';
import { exportProfile } from '@core/video/exportProfile';
import type { ExportProgress, ExportRequest } from '@shared/export';
import { DEMO_ROCK_SCORE_TEX } from '../../src/renderer/src/sample/demoRockScore';
import { recordingHash } from '../../src/main/recordings';
import { captureDestination, withDelivery } from '../../src/main/export/delivery';
import { encode, writeChunk } from '../../src/main/export/ffmpeg';
import { render } from '../../src/main/export/render';

const encoder = process.env.S2V_FFMPEG || 'ffmpeg';
const available = spawnSync(encoder, ['-version'], { windowsHide: true }).status === 0;
const demo = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX);
function project() {
  return parseS2vProject(JSON.stringify({
    format: S2V_PROJECT_FORMAT, version: S2V_PROJECT_VERSION, scoreSource: { embedded: 'YWJj' },
    snapshot: {
      measures: demo.measures, initialBpm: 120, sound: { ...defaultSound(), enabled: false, songMode: 'off' },
      visual: { showMeasureHighlight: false, videoMode: 'overlayStrip',
        canvas: { width: 640, height: 360, compact: false, stripHeight: 120 } },
      output: { range: { kind: 'time', start: 0, end: .25 }, fps: 30 }
    }
  })).snapshot;
}

const sheet: VideoSheet = {
  height: 120, band: { top: 10, bottom: 110 }, badges: [], fontSize: 36,
  map: { totalWidth: 1500, measureEntries: [
    { measure: demo.measures[0], x: 0, y: 10, width: 900, height: 100 }
  ], points: [{ beat: 0, x: 150 }, { beat: 4, x: 1400 }] },
  chunks: [{ x: 0, y: 0, width: 1500, height: 120, svg:
    '<svg xmlns="http://www.w3.org/2000/svg"><rect width="90" height="90" fill="#20242c"/></svg>' }]
};

it('慢管道写入结束前不重用画布', async () => {
  let unblock!: () => void;
  const output = new Writable({ write(_chunk, _encoding, done) { unblock = done; } });
  let complete = false;
  const task = writeChunk(output, new Uint8Array(100)).then(() => { complete = true; });
  await Promise.resolve();
  expect(complete).toBe(false);
  unblock();
  await task;
  expect(complete).toBe(true);
});

const ff = (args: string[], input?: Buffer) => execFileSync(encoder, ['-v', 'error', ...args], {
  input, windowsHide: true, maxBuffer: 16 * 1024 * 1024
});

describe.skipIf(!available)('本机 FFmpeg 编解码', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 's2v-媒体-')); });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  async function save(snapshot: ReturnType<typeof project>, onEvent?: (event: ExportProgress) => void) {
    const timing = projectTiming(snapshot);
    const profile = exportProfile(snapshot, sheet, timing);
    const mix = profile.audioCodec ? prepareMix(snapshot, demo, timing, profile.audio, profile) : null;
    const request: ExportRequest = { name: '测试', snapshot, sheet, mix, recordingChannels: 1 };
    const file = path.join(dir, '成片.' + profile.format);
    const controller = new AbortController();
    let previous = 0;
    const target = await captureDestination(file, profile.format);
    await withDelivery(target, controller.signal, files => render({
      request, profile, files, banks: [], encoder,
      font: path.resolve('node_modules/@coderline/alphatab/dist/font/Bravura.otf')
    }, controller.signal, progress => {
      expect(progress.fraction).toBeGreaterThanOrEqual(previous);
      previous = progress.fraction;
      onEvent?.(progress);
    }));
    expect(previous).toBe(.99);
    return file;
  }

  it.each(['webm', 'mov-png', 'mov'] as const)('解码 %s 的透明、半透明和不透明像素，出点前恰好 8 帧', async format => {
    const p = project();
    p.output.stripFormat = format;
    const file = await save(p);
    const rgba = ff([...(format === 'webm' ? ['-c:v', 'libvpx-vp9'] : []),
      '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
    expect(rgba.length).toBe(640 * 360 * 4 * 8);
    const alpha = (x: number, y: number) => rgba[(640 * y + x) * 4 + 3];
    expect(alpha(120, 90)).toBeLessThan(4);
    expect(Math.abs(alpha(600, 300) - 179)).toBeLessThan(4);
    expect(alpha(20, 300)).toBeGreaterThan(250);
    if (format === 'mov-png') {
      const pixel = (x: number, y: number) => {
        const i = (640 * y + x) * 4;
        return [...rgba.subarray(i, i + 4)];
      };
      expect(pixel(120, 90)).toEqual([0, 0, 0, 0]);
      expect(pixel(600, 300)).toEqual([255, 255, 255, 179]);
      expect(pixel(20, 300)).toEqual([32, 36, 44, 255]);
    }
  }, 30000);

  it('完全不透明的小节高亮仍在谱线与原生字形后方', async () => {
    const p = project();
    p.visual.showMeasureHighlight = true;
    p.visual.highlightColor = '#ff0000ff';
    const file = await save(p);
    const pixels = ff(['-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
    const red = (x: number) => pixels[(640 * 300 + x) * 4];
    expect(red(130)).toBeGreaterThan(240);
    expect(red(20)).toBeLessThan(55);
  });

  it('单声道原电平、负偏移和 48 kHz WAV，后移 100 ms 仅改变 4800 帧', async () => {
    const p = project();
    p.output.kind = 'wav';
    p.output.wavSource = 'recording';
    const source = path.join(dir, '单声道 1.wav');
    const samples = new Float32Array(48000);
    samples[7200] = .75;
    ff(['-f', 'f32le', '-ac', '1', '-ar', '48000', '-i', 'pipe:0', source], Buffer.from(samples.buffer));
    p.externalAudio = { enabled: true, fileName: '测试', filePath: source, fingerprint: await recordingHash(source),
      sampleRate: 48000, gainDb: 0, durationSec: 1, offsetSec: -.1, clipStartSec: -.1, clipEndSec: .9, keepPreZeroAudio: true };
    for (const pos of [2400, 7200]) {
      const file = await save(p);
      const pcm = ff(['-i', file, '-f', 'f32le', 'pipe:1']);
      expect(pcm.length).toBe(12000 * 8);
      expect(pcm.readFloatLE(pos * 8)).toBeCloseTo(.75, 4);
      expect(pcm.readFloatLE(pos * 8 + 4)).toBeCloseTo(.75, 4);
      expect(pcm.readFloatLE((pos - 1) * 8)).toBe(0);
      p.externalAudio.offsetSec = 0;
    }
    p.externalAudio.fingerprint = 'bad';
    await expect(save(p)).rejects.toThrow(/重新关联/);
    expect((await readdir(dir)).length).toBe(2);
  }, 30000);

  it('编码器异常和取消会终止编码，不会留下半成品', async () => {
    const target = await captureDestination(path.join(dir, '失败.mp4'), 'mp4');
    const c = new AbortController();
    async function* bytes() { yield new Uint8Array(65536); }
    await expect(withDelivery(target, c.signal, ({ output }) =>
      encode(encoder, ['-not-a-format'], output, bytes(), c.signal))).rejects.toThrow(/FFmpeg/);
    async function* cancelled() { yield new Uint8Array(4096); c.abort(); yield new Uint8Array(4096); }
    await expect(withDelivery(target, c.signal, ({ output }) =>
      encode(encoder, ['-f', 'f32le', '-i', 'pipe:0'], output, cancelled(), c.signal))).rejects.toThrow();
    expect(await readdir(dir)).toEqual([]);
  }, 15000);
});
