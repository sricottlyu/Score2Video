import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultSound } from '@core/audio/mixSettings';
import { createReviewMetronome } from '@renderer/components/alignment/auditionMetronome';
import { PlaybackClock, type PlaybackSource } from '@renderer/audio/playbackClock';

// 只接管设备接口，检查播放起点、合成计划和增益消息。实际采样另由桌面测试核对。
const device = vi.hoisted(() => ({
  ctx: { currentTime: 10, outputLatency: .04, sampleRate: 48000 },
  recording: vi.fn(() => ({ stop: vi.fn(), setGain: vi.fn() })), play: vi.fn(), mix: vi.fn(), close: vi.fn()
}));
vi.mock('@renderer/audio/externalAudioPlayer', () => ({
  getAudioContext: () => device.ctx, scheduleAudio: device.recording
}));
vi.mock('@renderer/audio/synthStream', () => ({
  canStream: () => true,
  SynthStream: class { play = device.play; update = device.mix; close = device.close; stop() {} }
}));
vi.mock('@core/audio/performancePlan', async importActual => ({
  ...await importActual<typeof import('@core/audio/performancePlan')>(), performanceEvents: () => []
}));

const clicks = [1, 1.5, 2, 2.5].map(time => ({ time, strong: time === 1, countIn: false }));
function clock(score = false, plan?: PlaybackSource['plan']) {
  const state = {
    scoreBundle: { tracks: [{ index: 0, program: 24, bank: 0 }] },
    snapshot: { measures: [], sound: { ...defaultSound(), enabled: score }, externalAudio: score || plan ? null : { enabled: true } },
    plan, audioAsset: {}, renderEndSec: 4
  } as unknown as PlaybackSource;
  return new PlaybackClock(() => state, message => { throw Error(message); });
}
beforeEach(() => {
  vi.stubGlobal('AudioContext', class {});
  device.ctx.currentTime = 10;
  device.ctx.sampleRate = 48000;
  device.play.mockImplementation(async (_, _start, ready) => { ready(); });
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); });

it.each([
  { start: .002, end: .1, gain: .4, audible: true },
  { start: .035, end: .1, gain: .4, audible: false },
  { start: 0, end: .1, gain: 0, audible: false },
  { start: -.1, end: 1 / 48000, gain: 1, audible: false },
  { start: -.1, end: 1.2 / 48000, gain: 1, audible: true }
])('导出试听只为实际覆盖的拍声启动合成 · [$start, $end) 增益 $gain', ({ start, end, gain, audible }) => {
  const plan = {
    clicks: [{ time: 0, strong: true, countIn: false }], routes: [], events: [], end: 4, countGain: 1, songGain: gain
  };
  const player = clock(false, plan);
  player.start(start, end);
  expect(device.play).toHaveBeenCalledTimes(audible ? 1 : 0);
  if (audible) expect(device.play).toHaveBeenCalledWith({ ...plan, end }, start, expect.any(Function));
  player.release();
});

it('44.1 kHz 按设备采样数保留预备拍的最后一帧，关闭预备拍增益后不播放', () => {
  device.ctx.sampleRate = 44100;
  const plan = {
    clicks: [{ time: -.5, strong: true, countIn: true }], routes: [], events: [], end: 4, countGain: 1, songGain: 0
  };
  const player = clock(false, plan);
  player.start(-.5 + 1543 / 44100, -.4);
  player.start(-.5 + 1544 / 44100, -.4);
  plan.countGain = 0;
  player.start(-.5, -.4);
  expect(device.play).toHaveBeenCalledTimes(1);
  expect(device.play.mock.calls[0][1]).toBe(-.5 + 1543 / 44100);
  player.release();
});

it('听录音时按需加入节拍，不重启录音，切换使用渲染位置而非滞后的输出位置', () => {
  const player = clock();
  player.start(.5, 4, { clicks, gain: 0 });
  expect(device.play).not.toHaveBeenCalled();
  device.ctx.currentTime += .25;
  const before = player.read();
  player.setAuditionClickGain(.5);
  expect(device.play).toHaveBeenCalledWith(expect.objectContaining({ clicks, songGain: .5 }), .75, expect.any(Function));
  expect(player.read()).toBe(before);
  player.setAuditionClickGain(1.25);
  expect(device.mix).toHaveBeenCalledWith(expect.objectContaining({ songGain: 1.25 }));
  player.setAuditionClickGain(0);
  expect(device.close).toHaveBeenCalledOnce();
  device.ctx.currentTime += .1;
  player.setAuditionClickGain(1);
  expect(player.read() - before).toBeCloseTo(.1);
  expect(device.recording).toHaveBeenCalledOnce();
  player.stop();
  player.setAuditionClickGain(.5);
  expect(device.play).toHaveBeenCalledTimes(2);
});

it('听曲谱中途切换只更新节拍增益，不重奏长音、不改变乐器混音', () => {
  const player = clock(true);
  player.start(1, 3, { clicks, gain: 0 });
  player.setAuditionClickGain(1);
  player.setAuditionClickGain(0);
  expect(device.mix.mock.calls.map(([mix]) => [mix.gains, mix.songGain])).toEqual([[[1], 1], [[1], 0]]);
  expect(device.play).toHaveBeenCalledOnce();
  expect(device.recording).not.toHaveBeenCalled();
  expect(device.close).not.toHaveBeenCalled();
  player.release();
  expect(device.close).toHaveBeenCalledOnce();
});

it('没有候选或试听起点之后没有拍点时不启动空的合成线程', () => {
  const player = clock();
  player.start(0, 4, { clicks: [], gain: 1 });
  player.start(2.75, 4, { clicks, gain: 1 });
  expect(device.play).not.toHaveBeenCalled();
  expect(device.recording).toHaveBeenCalledTimes(2);
  player.release();
});

it('拍灯取当前输出的强弱拍，跳到半拍不补亮，开关和音量只在本窗口有效', () => {
  const meter = createReviewMetronome(-6);
  expect(meter.gain()).toBe(0);
  const light = (now: number, start = 1) => {
    meter.display(clicks, now, start);
    return meter.settings.getState().light;
  };
  expect(light(1.01)).toBeNull();
  meter.settings.setState({ enabled: true });
  expect(meter.gain()).toBeCloseTo(10 ** (-6 / 20));
  expect(light(1)).toBeNull();
  expect(light(1.01)).toBe('strong');
  expect(light(1.12)).toBeNull();
  expect(light(1.51)).toBe('weak');
  expect(light(1.52, 1.51)).toBeNull();
  meter.settings.setState({ db: 0 });
  expect(meter.gain()).toBe(1);
  expect(light(2.01)).toBe('weak');
  meter.clear();
  expect(meter.settings.getState().light).toBeNull();
  const next = createReviewMetronome(-6);
  expect(next.settings.getState()).toEqual({ enabled: false, db: -6, light: null });
});
