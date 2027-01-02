import { readFile, writeFile } from 'node:fs/promises';
import { GlobalFonts } from '@napi-rs/canvas';
import { createOfflineMix, type BankLoader } from '@core/audio/offlineMix';
import { projectTiming } from '@core/project/projectTiming';
import { createScene } from '@core/video/frame';
import type { ExportProfile } from '@core/video/exportProfile';
import type { ExportProgress, ExportRequest, ExportStage } from '@shared/export';
import { readBank, type BankSource } from '../banks/source';
import { FramePainter } from './framePainter';
import type { RasterFactory } from './raster';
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

async function* frames(job: RenderJob, signal: AbortSignal, report: Reporter, open?: RasterFactory) {
  const { request: { sheet, snapshot }, profile: p, font } = job;
  if (!sheet) throw new Error('没有可绘制的曲谱。');
  const face = GlobalFonts.register(await readFile(font), 'Bravura');
  if (!face) throw new Error('无法载入乐谱字体，请检查软件安装。');
  try {
    const scene = createScene(sheet, snapshot, projectTiming(snapshot));
    const from = p.audioCodec ? .15 : 0;
    report('rendering', from);
    const painter = new FramePainter(scene, open);
    let done = 0;
    for await (const bytes of painter.sequence(p, signal)) {
      yield bytes;
      done++;
      report('rendering', from + done / p.frames * (.98 - from));
    }
  } finally {
    GlobalFonts.remove(face);
  }
}

export async function render(
  job: RenderJob, signal: AbortSignal, update: (value: ExportProgress) => void, open?: RasterFactory
) {
  const { profile: p, files, encoder } = job;
  const report = progress(update);
  report('preparing', 0);
  signal.throwIfAborted();
  const mix = p.videoCodec && p.audioCodec ? files.mix : undefined;
  if (mix) await writeFile(mix, audio(job, signal, report), { flag: 'wx', signal });

  async function* input() {
    if (p.videoCodec) yield* frames(job, signal, report, open);
    else yield* audio(job, signal, report);
    report('finishing', .99);
  }
  await encode(encoder, encodeArgs(p, mix), files.output, input(), signal);
  signal.throwIfAborted();
}
