import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SynthEngine, type SynthPlan } from '@core/audio/synthEngine';
import type { PerformanceEvent } from '@core/audio/performancePlan';
import type { VoiceRoute } from '@core/audio/voiceRoutes';

const rate = 48000;
const font = (ext: 'sf2' | 'sf3') => Uint8Array.from(
  readFileSync('node_modules/@coderline/alphatab/dist/soundfont/sonivox.' + ext)
).buffer;
const patch = (track = 0, program = 30, id = 'a'): VoiceRoute => ({
  track, program, bank: 0, gain: 1, manual: false, font: { id, name: id }
});
function note(track = 0, time = 0, end = 0.6, key = 60): PerformanceEvent[] {
  return [
    { type: 'note', track, channel: 0, time, end, key, velocity: 100 },
    { type: 'off', track, channel: 0, time: end, key }
  ];
}
function plan(events = note(), routes = [patch()]): SynthPlan {
  return { events, routes, clicks: [], end: 1, countGain: 1, songGain: 1 };
}

function render(synth: SynthEngine, start = 0, duration = 0.2) {
  const samples = new Float32Array(Math.round(rate * duration));
  const right = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 128) {
    synth.render(start + i / rate, samples.subarray(i, i + 128), right.subarray(i, i + 128));
  }
  return samples;
}

function peak(samples: Float32Array) {
  return samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
}

describe('48 kHz 每次 128 帧的真实合成', () => {
  it.each(['sf2', 'sf3'] as const)('%s 在准确拍点起音，试听截止于帧内，停止后不残留', async ext => {
    const synth = new SynthEngine(rate);
    await synth.load('a', font(ext));
    synth.play({ ...plan(note(0, 0.101)), end: 0.17 });
    const samples = render(synth);
    expect(peak(samples.subarray(0, rate * 0.101))).toBe(0);
    expect(peak(samples.subarray(rate * 0.101, rate * 0.135))).toBeGreaterThan(0.01);
    expect(peak(samples.subarray(rate * 0.17))).toBe(0);
    synth.stop();
    expect(peak(render(synth))).toBe(0);
  });

  it('只恢复未结束的长音，同时还原控制器、自动换音色和手动覆盖', async () => {
    const synth = new SynthEngine(rate);
    await synth.load('a', font('sf2'));
    const program: PerformanceEvent = { type: 'program', time: 0.1, track: 0, channel: 0, program: 50 };
    synth.play(plan([program, ...note(0, 0.2, 0.8)]));
    const auto = render(synth, 0.4);
    expect(peak(auto)).toBeGreaterThan(0.005);
    synth.play(plan([program, ...note(0, 0.2, 0.8)], [{ ...patch(), manual: true }]));
    const manual = render(synth, 0.4);
    expect(peak(manual)).toBeGreaterThan(0.005);
    expect(manual.some((s, i) => Math.abs(s - auto[i]) > 0.005)).toBe(true);
    synth.play(plan([{ type: 'cc', time: 0.1, track: 0, channel: 0, controller: 7, value: 0 }, ...note(0, 0.2)]));
    expect(peak(render(synth, 0.3))).toBeLessThan(0.0001);
    synth.play(plan());
    expect(peak(render(synth, 0.7))).toBe(0);
  });

  it('两库同通道隔离，鼓组可用，实时更改增益保留长音，缺失音色不会换成钢琴', async () => {
    const synth = new SynthEngine(rate);
    await synth.load('a', font('sf2'));
    await synth.load('b', font('sf3'));
    const piano = patch(0, 0);
    const drum = { ...patch(1, 0, 'b'), bank: 128 };
    const events = [...note(), ...note(1, 0.2, 0.52, 38)].sort((a, b) => a.time - b.time);
    synth.play(plan(events, [{ ...piano, gain: 0 }, drum]));
    expect(peak(render(synth))).toBe(0);
    expect(peak(render(synth, 0.2))).toBeGreaterThan(0.01);
    synth.mix([1, 0], 1, 1);
    expect(peak(render(synth, 0.4).subarray(2400))).toBeGreaterThan(0.001);
    synth.play(plan(note(), [{ ...piano, manual: true, bank: 119 }]));
    expect(peak(render(synth))).toBe(0);
    synth.play(plan(note(), [patch(0, 0, 'missing')]));
    expect(peak(render(synth))).toBe(0);
  });

  it('预备与曲中点击声按独立增益发声，主拍更强，谱前和尾部无额外点击', () => {
    const synth = new SynthEngine(rate);
    synth.play({ ...plan([], []), countGain: 0.1, clicks: [
      { time: -0.1, strong: true, countIn: true }, { time: 0, strong: true, countIn: false },
      { time: 0.1, strong: false, countIn: false }
    ] });
    const audio = render(synth, -0.2, 0.5);
    const peaks = Array.from({ length: 5 }, (_, i) => peak(audio.subarray(i * 4800, (i + 1) * 4800)));
    expect(peaks[0]).toBe(0);
    expect(peaks[1] / peaks[2]).toBeCloseTo(0.1);
    expect(peaks[2]).toBeGreaterThan(peaks[3]);
    expect(peaks[3]).toBeGreaterThan(0.01);
    expect(peaks[4]).toBe(0);
  });

  it('相邻等待拍不足 35 毫秒时，前一拍尾音不能遮掉后一拍起音', () => {
    const synth = new SynthEngine(rate);
    const click = { time: 0, strong: true, countIn: false };
    synth.play({ ...plan([], []), clicks: [click] });
    const one = render(synth, 0, 0.06);
    synth.play({ ...plan([], []), clicks: [click, { ...click, time: 0.01 }] });
    const two = render(synth, 0, 0.06);
    expect(two.every((value, i) => value === Math.fround(one[i] + (one[i - 480] ?? 0)))).toBe(true);
  });

  it('拍声在首个不早于拍点的采样开始，出点前不足一个采样周期的尾帧仍发声', () => {
    const synth = new SynthEngine(rate);
    const cue = { time: 0.2 / rate, strong: true, countIn: false };
    synth.play({ ...plan([], []), clicks: [cue], end: 2.2 / rate });
    const pcm = render(synth, 0, 4 / rate);
    expect(pcm[1]).toBe(0);
    expect(pcm[2]).toBeGreaterThan(0.1);
    expect(pcm[3]).toBe(0);
  });
});
