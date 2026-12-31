import { readFile, writeFile } from 'node:fs/promises';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { createOfflineMix, type BankLoader } from '@core/audio/offlineMix';
import { projectTiming } from '@core/project/projectTiming';
import { createScene } from '@core/video/frame';
import { backdrop, drawOverlay } from '@core/video/overlays';
import type { ExportProfile } from '@core/video/exportProfile';
import type { ExportProgress, ExportRequest, ExportStage } from '@shared/export';
import { readBank, type BankSource } from '../banks/source';
import { ScoreTiles } from './scoreTiles';
import { encodeArgs } from './codecs';
import { encode, openRecording } from './ffmpeg';
import type { StagingFiles } from './delivery';

export interface RenderJob {
  request: ExportRequest;
  profile: ExportProfile;
  files: StagingFiles;
  banks: BankSource[];
  encoder: string;
  font: string;
}

type Reporter = (stage: ExportStage, fraction: number) => void;

function progress(send: (value: ExportProgress) => void): Reporter {
  let last: ExportStage | null = null;
  let next = 0;
  return (stage, fraction) => {
    const now = performance.now();
    if (stage === last && now < next) return;
    send({ stage, fraction });
    next = now + 150;
    last = stage;
  };
}

async function* audio(job: RenderJob, signal: AbortSignal, report: Reporter) {
  const { request: { mix, recordingChannels }, banks, encoder, profile: p } = job;
  if (!mix) throw new Error('缺少工程混音计划。');
  const load: BankLoader = async ref => {
    const source = banks.find(bank => bank.id === ref.id);
    if (!source) throw new Error('请重新关联音源「' + ref.name + '」。');
    const bytes = await readBank(source, signal);
    return bytes.buffer.byteLength === bytes.byteLength ? bytes.buffer as ArrayBuffer : Uint8Array.from(bytes).buffer;
  };
  const recording = mix.recording ? await openRecording(encoder, mix.recording, recordingChannels, signal) : null;
  let done = 0;
  report('mixing', 0);
  try {
    for await (const pcm of createOfflineMix(mix, p.start, p.end, load, recording?.read, 4096, signal)) {
      yield new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      done += pcm.length / 2;
      report('mixing', done / p.samples * (p.videoCodec ? .15 : .98));
    }
  } finally {
    await recording?.close();
  }
}

async function* frames(job: RenderJob, signal: AbortSignal, report: Reporter) {
  const { request: { sheet, snapshot }, profile: p, font } = job;
  if (!sheet) throw new Error('没有可绘制的曲谱。');
  const face = GlobalFonts.register(await readFile(font), 'Bravura');
  if (!face) throw new Error('无法载入乐谱字体，请检查软件安装。');
  const scene = createScene(sheet, snapshot, projectTiming(snapshot));
  const { layout } = scene;
  const tiles = new ScoreTiles(sheet.chunks, layout.scale, sheet.fontSize);
  const canvas = createCanvas(layout.width, layout.height);
  const ctx = canvas.getContext('2d');
  const bg = backdrop(scene);
  const from = p.audioCodec ? .15 : 0;
  report('rendering', from);
  try {
    for (let i = 0; i < p.frames; i++) {
      signal.throwIfAborted();
      const frame = scene.at(p.start + i / p.fps);
      if (p.transparent) ctx.clearRect(0, 0, p.width, p.height);
      ctx.fillStyle = bg.color;
      ctx.fillRect(0, bg.top, p.width, bg.height);
      if (frame.highlight) {
        ctx.fillStyle = scene.visual.highlightColor;
        ctx.fillRect(frame.highlight.x, layout.top, frame.highlight.width, layout.bottom - layout.top);
      }
      await tiles.draw(ctx, frame.shift, layout.y);
      drawOverlay(ctx, scene, frame);
      // 原生内存已乘过透明度。透明视频需要独立的 RGB 和 Alpha，防止叠加时文字发黑。
      const pixels = p.transparent ? ctx.getImageData(0, 0, p.width, p.height).data : canvas.data();
      yield new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
      report('rendering', from + (i + 1) / p.frames * (.98 - from));
    }
  } finally {
    GlobalFonts.remove(face);
  }
}

export async function render(job: RenderJob, signal: AbortSignal, update: (value: ExportProgress) => void) {
  const { profile: p, files, encoder } = job;
  const report = progress(update);
  report('preparing', 0);
  signal.throwIfAborted();
  const mix = p.videoCodec && p.audioCodec ? files.mix : undefined;
  if (mix) await writeFile(mix, audio(job, signal, report), { flag: 'wx', signal });

  async function* input() {
    if (p.videoCodec) yield* frames(job, signal, report);
    else yield* audio(job, signal, report);
    report('finishing', .99);
  }
  await encode(encoder, encodeArgs(p, mix), files.output, input(), signal);
  signal.throwIfAborted();
}
