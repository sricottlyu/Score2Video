import type { ProjectTiming } from '../project/projectTiming';
import type { EditableProjectSnapshot, ExternalAudioSnapshot } from '../project/s2vProjectFile';
import type { LoadedScoreBundle } from '../score/scoreLoader';
import { frameCount } from '../video/frameCount';
import { dbToLinearGain } from './gain';
import type { BankRef } from './mixSettings';
import { clickGains, clickPlan, mixedVoiceRoutes, performanceEvents, type PerformanceEvent, type VoiceRoute } from './performancePlan';
import { SynthEngine, type SynthPlan } from './synthEngine';

export const MIX_RATE = 48000;
const SYNTH_FRAMES = 128;
const MAX_BLOCK_FRAMES = 65536; // 每块最多 512 KiB 的双声道浮点采样。

export interface AudioOptions {
  source: 'mix' | 'recording' | 'synth' | 'silent';
  countClick: boolean;
  songClick: boolean;
}

export interface PreparedMix {
  plan: SynthPlan;
  recording: (ExternalAudioSnapshot & { startSec: number; endSec: number }) | null;
  warnings: string[];
}

export type BankLoader = (ref: BankRef) => ArrayBuffer | Promise<ArrayBuffer>;
// 输入须已解码为 48 kHz，即使原文件采样率不同，帧号也按 48 kHz 从文件起点计。
// 每帧两个交错浮点值，先左后右。仅在文件末尾允许短读，缺失部分补零。
export type RecordingReader = (firstFrame: number, frames: number) => Float32Array | Promise<Float32Array>;

// 只检查出点前真实触键的轨道。入点前已松键的音符仍可能有余韵。
function soundingRoutes(routes: VoiceRoute[], events: PerformanceEvent[], end: number) {
  const notes = new Set<number>();
  for (const event of events) {
    if (event.time >= end) break;
    if (event.type === 'note' && event.velocity) notes.add(event.track);
  }
  return routes.filter(route => notes.has(route.track));
}

export function prepareMix(
  snapshot: EditableProjectSnapshot, score: LoadedScoreBundle, timing: ProjectTiming, options: AudioOptions
): PreparedMix {
  const { sound, externalAudio } = snapshot;
  const { tempoEngine, effectiveAudioWindow: window } = timing;
  const { source } = options;
  if (source === 'synth' && !sound.enabled) throw new Error('请先开启工程的合成音轨。');
  if (source === 'recording' && !externalAudio?.enabled) throw new Error('请先导入并开启工程的录音。');

  // 声源选择只影响发声，不重算起止秒数、预备段或谱尾。
  const recording = (source === 'mix' || source === 'recording') && externalAudio?.enabled &&
    window && window.startSec < window.endSec ? { ...externalAudio, ...window } : null;
  const clicks = source === 'silent' ? [] : clickPlan(snapshot, tempoEngine, options);
  const voices = source === 'mix' || source === 'synth'
    ? mixedVoiceRoutes(score.tracks, sound).filter(route => route.gain > 0) : [];
  const performance = voices.length ? performanceEvents(score, tempoEngine) : [];
  const routes = soundingRoutes(voices, performance, timing.renderEndSec);
  const tracks = new Set(routes.map(route => route.track));
  const events = performance.filter(event => tracks.has(event.track));
  const plan = { routes, events, clicks, end: timing.renderEndSec, ...clickGains(sound) };
  const warnings: string[] = [];
  if (source !== 'silent' && !routes.length && !recording && !clicks.length) {
    warnings.push('没有可发声的音轨或节拍，导出音频将为静音。');
  }
  return { plan, recording, warnings };
}

async function prepareSynth(
  engine: SynthEngine, plan: SynthPlan, start: number, end: number, loadBank: BankLoader, signal?: AbortSignal
) {
  const routes = end >= plan.end ? plan.routes : soundingRoutes(plan.routes, plan.events, end);
  if (!routes.length && !plan.clicks.length) return;
  const fonts = new Map(routes.map(route => [route.font.id, route.font]));
  for (const ref of fonts.values()) {
    signal?.throwIfAborted();
    try {
      const bytes = await loadBank(ref);
      signal?.throwIfAborted();
      await engine.load(ref.id, bytes);
    } catch (cause) {
      signal?.throwIfAborted();
      throw new Error(`无法读取音源「${ref.name}」，请重新关联音源。`, { cause });
    }
  }
  signal?.throwIfAborted();
  engine.play({ ...plan, routes });

  // 合成器始终按与实时播放相同的 128 帧推进。以演奏起点对齐分块，避免
  // 选段入点、写文件的分块大小改变包络和控制器的计算位置。
  const left = new Float32Array(SYNTH_FRAMES);
  const right = new Float32Array(SYNTH_FRAMES);
  const first = routes.length ? frameCount(plan.events[0].time - start, MIX_RATE) : 0;
  let next = first > 0 ? first - Math.ceil(first / SYNTH_FRAMES) * SYNTH_FRAMES : first;
  function render() {
    engine.render(start + next / MIX_RATE, left.fill(0), right.fill(0));
    next += SYNTH_FRAMES;
  }

  // 从头推进到入点，丢弃已过的采样，保留音色、踏板、推弦和跨入点的长音。
  let skipped = 0;
  while (next + SYNTH_FRAMES <= 0) {
    render();
    if (++skipped % 1024 === 0 && signal) {
      await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
    }
  }
  return (out: Float32Array, frame: number) => {
    for (let i = 0; i < out.length; i += 2, frame++) {
      if (frame >= next) render();
      const index = frame + SYNTH_FRAMES - next;
      out[i] = left[index];
      out[i + 1] = right[index];
    }
  };
}

function prepareRecording(
  recording: PreparedMix['recording'], start: number, total: number, data?: RecordingReader | Float32Array | null
) {
  if (!recording) return;
  // 输出和录音文件的第零帧对应不同的工程时刻。分别确定两边的合法窗口，
  // 不能把向上取整后的输出帧号取负，当成反向换算的文件帧号。
  const { startSec, endSec, offsetSec } = recording;
  const from = Math.max(0, frameCount(startSec - start, MIX_RATE));
  const source = Math.max(frameCount(startSec - offsetSec, MIX_RATE),
    Math.round((start - offsetSec) * MIX_RATE) + from);
  const to = Math.min(total, frameCount(endSec - start, MIX_RATE),
    from + frameCount(endSec - offsetSec, MIX_RATE) - source);
  if (from >= to) return;
  if (!data) throw new Error('缺少所需录音，请重新关联录音文件。');
  const gain = dbToLinearGain(recording.gainDb);
  return async (out: Float32Array, frame: number) => {
    const begin = Math.max(from, frame);
    const count = Math.min(to, frame + out.length / 2) - begin;
    if (count <= 0) return;
    const first = source + (begin - from);
    const pcm = typeof data === 'function' ? await data(first, count)
      : data.subarray(2 * first, 2 * (first + count));
    if (pcm.length % 2 || pcm.length > count * 2) throw new Error('录音解码后的双声道采样长度无效。');
    const offset = 2 * (begin - frame);
    for (let i = 0; i < pcm.length; i++) out[offset + i] += gain * pcm[i];
  };
}

// 左右声道共用同一衰减系数，正常电平不变，过载时不改变声像。
function protectPeaks(out: Float32Array) {
  for (let i = 0; i < out.length; i += 2) {
    const peak = Math.max(Math.abs(out[i]), Math.abs(out[i + 1]));
    if (!Number.isFinite(peak)) throw new Error('音频中含有无效采样。');
    if (peak > 1) {
      out[i] /= peak;
      out[i + 1] /= peak;
    }
  }
}

export async function* createOfflineMix(
  mix: PreparedMix, start: number, end: number, loadBank: BankLoader,
  readRecording?: RecordingReader | Float32Array | null, blockFrames = 4096, signal?: AbortSignal
): AsyncGenerator<Float32Array> {
  const total = frameCount(end - start, MIX_RATE);
  if (!Number.isSafeInteger(total) || total <= 0) throw new Error('音频导出范围无效。');
  if (!Number.isInteger(blockFrames) || blockFrames <= 0 || blockFrames > MAX_BLOCK_FRAMES) {
    throw new Error(`音频分块帧数应为 1 至 ${MAX_BLOCK_FRAMES} 之间的整数。`);
  }
  signal?.throwIfAborted();
  const addRecording = prepareRecording(mix.recording, start, total, readRecording);
  const engine = mix.plan.routes.length || mix.plan.clicks.length ? new SynthEngine(MIX_RATE, (time, message) => {
    if (time < end) throw new Error(message);
  }) : null;
  try {
    const writeSynth = engine && await prepareSynth(engine, mix.plan, start, end, loadBank, signal);
    for (let frame = 0; frame < total; frame += blockFrames) {
      signal?.throwIfAborted();
      const out = new Float32Array(2 * Math.min(blockFrames, total - frame));
      writeSynth?.(out, frame);
      if (addRecording) await addRecording(out, frame);
      signal?.throwIfAborted();
      protectPeaks(out);
      yield out;
    }
  } finally {
    engine?.close();
  }
}
