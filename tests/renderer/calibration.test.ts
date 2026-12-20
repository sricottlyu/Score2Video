import { afterEach, describe, expect, it, vi } from 'vitest';
import { SynthEngine } from '@core/audio/synthEngine';
import { startCalibration } from '@renderer/audio/calibration';
import { usePreviewSync } from '@renderer/audio/previewSync';

function device(sampleRate: number) {
  const source = {
    loop: false, buffer: null as AudioBuffer | null, connect: vi.fn(),
    start: vi.fn<(time: number) => void>(), stop: vi.fn(), disconnect: vi.fn()
  };
  const ctx = {
    sampleRate, currentTime: 20, outputLatency: 0.04, destination: {},
    createBufferSource: () => source,
    createBuffer(_channels: number, frames: number) {
      const data = new Float32Array(frames);
      return { getChannelData: () => data };
    }
  };
  return { ctx, source };
}

afterEach(() => usePreviewSync.setState({ trimMs: 0 }));

describe('独立校准节拍器', () => {
  it.each([[44100, 60], [48000, 90], [48000, 120]])('%i Hz、%i BPM 与工程节拍声逐采样相同，循环后拍灯仍在拍点切换', (rate, bpm) => {
    const { ctx, source } = device(rate);
    const session = startCalibration(ctx as unknown as AudioContext, bpm);
    const start = source.start.mock.calls[0][0];
    expect(source.loop).toBe(true);
    const samples = source.buffer!.getChannelData(0);
    const beat = 60 / bpm;
    expect(samples.length).toBe(4 * rate * beat);
    const synth = new SynthEngine(rate);
    const reference = new Float32Array(samples.length);
    synth.play({
      events: [], routes: [], clicks: [0, 1, 2, 3].map(i => ({ time: beat * i, strong: i === 0, countIn: false })),
      countGain: 0, songGain: 1, end: beat * 4
    });
    synth.render(0, reference, new Float32Array(reference.length));
    expect(reference.some(x => x > 0.01)).toBe(true);
    expect(samples.every((x, i) => x === reference[i])).toBe(true);
    for (const i of [0, 1, 2, 3, 4, 5003, 5004]) {
      ctx.currentTime = start + i * beat + ctx.outputLatency - 0.001;
      expect(session.readBeat()).toBe(i === 0 ? -1 : (i - 1) % 4);
      ctx.currentTime += 0.001;
      expect(session.readBeat()).toBe(i % 4);
    }
    session.stop();
    expect(source.stop).toHaveBeenCalledOnce();
    expect(source.disconnect).toHaveBeenCalledOnce();
  });

  it('微调实时作用于灯，不能重放上一拍或重新启动拍声', () => {
    const { ctx, source } = device(48000);
    const session = startCalibration(ctx as unknown as AudioContext, 60);
    const start = source.start.mock.calls[0][0];
    usePreviewSync.setState({ trimMs: 250 });
    ctx.currentTime = start + 1.289;
    expect(session.readBeat()).toBe(0);
    ctx.currentTime += 0.002;
    expect(session.readBeat()).toBe(1);
    usePreviewSync.setState({ trimMs: 500 });
    expect(session.readBeat()).toBe(1);
    ctx.currentTime = start + 2.20;
    expect(session.readBeat()).toBe(1);
    usePreviewSync.setState({ trimMs: 0 });
    expect(session.readBeat()).toBe(2);
    expect(source.start).toHaveBeenCalledOnce();
    session.stop();
  });
});
