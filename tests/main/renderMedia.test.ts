import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { Writable } from 'node:stream';
import { createCanvas } from '@napi-rs/canvas';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { projectTiming } from '@core/project/projectTiming';
import { parseS2vProject, S2V_PROJECT_FORMAT, S2V_PROJECT_VERSION } from '@core/project/s2vProjectFile';
import { defaultSound } from '@core/audio/mixSettings';
import { prepareMix } from '@core/audio/mixPlan';
import { loadAndPrepareAlphaTex } from '@core/score/scoreLoader';
import { createScene, type VideoSheet } from '@core/video/frame';
import { backdrop, drawOverlay } from '@core/video/overlays';
import { exportProfile } from '@core/video/exportProfile';
import type { ExportProgress, ExportRequest } from '@shared/export';
import { DEMO_ROCK_SCORE_TEX } from '../../src/renderer/src/sample/demoRockScore';
import { recordingHash } from '../../src/main/recordings';
import { captureDestination, withDelivery } from '../../src/main/export/delivery';
import { encode, writeInput } from '../../src/main/export/ffmpeg';
import { render } from '../../src/main/export/render';
import { FramePainter } from '../../src/main/export/framePainter';
import { rasterizeTiles } from '../../src/main/export/raster';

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

it.each(['fullscreen', 'overlayStrip'] as const)('%s 复用帧缓冲仍与逐帧绘制的底色、高亮、游标、拍灯和轨名一致', async mode => {
  const p = project();
  p.visual.videoMode = mode;
  p.visual.canvas.stripPosition = 37;
  p.visual.canvas.meterPosition = 'bottom';
  p.visual.showMeasureHighlight = true;
  p.sound.songMode = 'both';
  const scene = createScene({ ...sheet, badges: [{ shortName: 'Bass', yCenter: 50 }],
    chunks: [{ ...sheet.chunks[0], svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }]
  }, p, projectTiming(p));
  const { width, height, top, bottom } = scene.layout;
  const painter = new FramePainter(scene);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const bg = backdrop(scene);
  for (const [i, [x, w]] of [[-100, 50], [-23.25, 113.5], [50, 70], [12.1, .5], [25.25, 1.1],
    [500.3, 502], [641, 12], [100, 0]].entries()) {
    const frame = scene.at(i / 2);
    frame.cursor = 2.25 + i * 65.25;
    frame.highlight = w ? { unrolledMeasureIndex: 0, x, width: w } : null;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = bg.color;
    ctx.fillRect(0, bg.top, width, bg.height);
    if (frame.highlight) {
      ctx.fillStyle = scene.visual.highlightColor;
      ctx.fillRect(x, top, w, bottom - top);
    }
    drawOverlay(ctx, scene, frame);
    const expected = ctx.getImageData(0, 0, width, height).data;
    const actual = await painter.paint(frame);
    let different = 0;
    for (let j = 0; j < actual.length; j++) {
      if (Math.abs(actual[j] - expected[j]) > 3) different++;
    }
    expect(different, '第 ' + i + ' 帧').toBeLessThan(30);
  }
});

it('预绘始终按原始帧序采样，取消后释放绘制线程，未交付的帧不再输出', async () => {
  const p = project();
  const scene = createScene(sheet, p, projectTiming(p));
  let closed = false;
  const control = new AbortController();
  const painter = new FramePainter(scene, tiles => ({
    ...rasterizeTiles(tiles),
    async close() { closed = true; }
  }));
  const interval = { start: .033, frames: 1800, fps: 60 } as const;
  const source = painter.sequence(interval, control.signal);
  const direct = new FramePainter(scene);
  for (let i = 0; i < 3; i++) {
    const frame = scene.at(interval.start + i / interval.fps);
    const expected = await direct.paint(frame);
    const result = await source.next();
    expect(result.done).toBe(false);
    expect(Buffer.from(result.value as Uint8Array).equals(expected)).toBe(true);
  }
  control.abort(new Error('取消测试'));
  await expect(source.next()).rejects.toThrow('取消测试');
  expect(closed).toBe(true);
});

it('慢管道只允许提前绘制一帧，双缓冲逐帧写完再复用，最后一帧也等待写完', async () => {
  const received: number[] = [];
  let produced = 0;
  let complete = false;
  let unblock!: () => void;
  const output = new Writable({ write(chunk, _encoding, done) {
    unblock = () => { received.push(chunk[0]); done(); };
  } });
  async function* frames() {
    const buffers = [new Uint8Array(4), new Uint8Array(4)];
    while (produced < 5) yield buffers[produced % 2].fill(++produced);
  }
  const task = writeInput(output, frames(), new AbortController().signal).then(() => { complete = true; });
  for (let i = 0; i < 5; i++) {
    await new Promise(resolve => setImmediate(resolve));
    expect(complete).toBe(false);
    expect(produced).toBe(Math.min(i + 2, 5));
    unblock();
  }
  await task;
  expect(received).toEqual([1, 2, 3, 4, 5]);
});

it.each(['同步', '异步'])('%s写入失败会关闭正在预绘的帧源，保留原始错误', async mode => {
  const output = new Writable({ write(_chunk, _encoding, done) {
    if (mode === '同步') throw new Error('断管');
    done(new Error('断管'));
  } });
  output.on('error', () => {});
  let closed = false;
  async function* frames() {
    try {
      yield new Uint8Array(10);
      await new Promise(resolve => setImmediate(resolve));
      yield new Uint8Array(10);
    } finally {
      closed = true;
    }
  }
  await expect(writeInput(output, frames(), new AbortController().signal)).rejects.toThrow('断管');
  expect(closed).toBe(true);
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
