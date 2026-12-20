import type { BankRef, Preset } from '@core/audio/mixSettings';
import type { PerformanceEvent } from '@core/audio/performancePlan';
import { getAudioContext } from './externalAudioPlayer';
import { SynthStream } from './synthStream';

let preview: SynthStream | undefined;
let cleanup: ReturnType<typeof setTimeout> | undefined;
let generation = 0;

export function stopVoicePreview() {
  generation++;
  clearTimeout(cleanup);
  preview?.close();
  preview = undefined;
}

export async function previewVoice(bank: BankRef, preset: Preset): Promise<void> {
  const ctx = getAudioContext();
  const version = ++generation;
  clearTimeout(cleanup);
  preview?.stop();
  if (ctx.state === 'suspended') await ctx.resume();
  if (version !== generation) return;
  const stream = preview ??= new SynthStream(ctx, message => { throw new Error(message); });
  const drum = preset.bank === 128;
  const keys = drum ? [36, 42, 38, 46] : [48, 55, 60, 64];
  const events: PerformanceEvent[] = [];
  keys.forEach((key, i) => {
    const time = i * 0.23;
    const end = time + (drum ? 0.16 : 0.38);
    events.push({ track: 0, channel: 0, type: 'note', time, key, velocity: 100, end });
    events.push({ track: 0, channel: 0, type: 'off', time: end, key });
  });
  events.sort((a, b) => a.time - b.time);
  try {
    await stream.play({
      events, routes: [{ track: 0, font: bank, program: preset.program, bank: preset.bank, manual: true, gain: 1 }],
      clicks: [], countGain: 0, songGain: 0, end: 1.8
    }, 0, () => ctx.currentTime + 0.015);
    // 声音由合成计划准点截止，定时器只负责释放闲置的试听资源。
    if (version === generation) cleanup = setTimeout(stopVoicePreview, 2200);
  } catch (error) {
    if (version !== generation) return;
    stopVoicePreview();
    throw error;
  }
}
