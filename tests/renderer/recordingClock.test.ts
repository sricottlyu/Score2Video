import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultSound } from '@core/audio/mixSettings';
import { TempoMap } from '@core/tempo/tempoMap';
import { PlaybackClock } from '@renderer/audio/playbackClock';
import { scheduleAudio } from '@renderer/audio/externalAudioPlayer';

// 只替换浏览器的声卡和节点，播放时钟与录音排程走正式代码。
function sourceNode() {
  return { start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), onended: null as (() => void) | null };
}
function gainNode() {
  return { gain: { value: 0, setTargetAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
}
const sources: ReturnType<typeof sourceNode>[] = [];
const gains: ReturnType<typeof gainNode>[] = [];
class Device {
  currentTime = 10;
  createBufferSource() {
    const node = sourceNode();
    sources.push(node);
    return node;
  }
  createGain() {
    const node = gainNode();
    gains.push(node);
    return node;
  }
}
const audioBuffer = { duration: 10 } as AudioBuffer;
const windowSec = { startSec: 0, endSec: 7 };
function player() {
  const externalAudio = { enabled: true, gainDb: 0, offsetSec: -2, clipStartSec: 0, clipEndSec: 7,
    fileName: 'test', filePath: null, durationSec: 10, sampleRate: 48000, keepPreZeroAudio: false };
  const state = {
    scoreBundle: null, audioAsset: { audioBuffer }, effectiveAudioWindow: windowSec, renderEndSec: 7,
    tempoEngine: new TempoMap({ measures: [], keyframes: [] }),
    snapshot: { sound: defaultSound(), measures: [], countInEnabled: false, countInBars: 1, externalAudio },
    currentTimeSec: 0, auditionEndSec: null, isPlaying: true
  };
  const clock = new PlaybackClock(() => state, message => { throw Error(message); });
  return { clock, gain(gainDb: number) {
    clock.update({ ...state, snapshot: { ...state.snapshot, externalAudio: { ...externalAudio, gainDb } } }, state);
  } };
}

beforeEach(() => {
  sources.length = gains.length = 0;
  vi.stubGlobal('AudioContext', Device);
});
afterEach(() => { vi.unstubAllGlobals(); });

it('空闲试听释放设备、另一时钟启停和调音量，都只影响自己的录音', () => {
  const a = player(), b = player();
  a.clock.start(0, null);
  b.clock.release();
  expect(sources[0].stop).not.toHaveBeenCalled();
  b.clock.start(1, null);
  a.gain(-6);
  expect(gains[0].gain.setTargetAtTime).toHaveBeenCalledWith(10 ** (-6 / 20), 10, .015);
  expect(gains[1].gain.setTargetAtTime).not.toHaveBeenCalled();
  a.clock.release();
  expect(sources[0].stop).toHaveBeenCalledOnce();
  expect(sources[1].stop).not.toHaveBeenCalled();
  b.clock.release();
  expect(sources[1].stop).toHaveBeenCalledOnce();
});

it('预备拍等待至零秒，保留录音偏移与试听截止，结束和停止只释放一次', () => {
  const a = player();
  a.clock.start(-1, 3);
  const source = sources[0];
  expect(source.start).toHaveBeenCalledWith(11, 2, 3);
  source.onended!();
  a.gain(-3);
  a.clock.stop();
  a.clock.release();
  expect(source.onended).toBeNull();
  expect(source.stop).not.toHaveBeenCalled();
  expect(source.disconnect).toHaveBeenCalledOnce();
  expect(gains[0].disconnect).toHaveBeenCalledOnce();
  expect(gains[0].gain.setTargetAtTime).not.toHaveBeenCalled();
});

it('跳转替换旧录音，裁剪线外不创建节点，旧回调不影响当前播放', () => {
  const a = player();
  a.clock.start(1, null);
  const ended = sources[0].onended!;
  a.clock.start(2, null);
  ended();
  expect(sources[0].disconnect).toHaveBeenCalledOnce();
  expect(sources[1].disconnect).not.toHaveBeenCalled();
  a.clock.start(7, null);
  expect(sources).toHaveLength(2);
  expect(sources[1].stop).toHaveBeenCalledOnce();
  a.clock.release();
});

it('设备拒绝启动时也断开两个节点', () => {
  const device = new Device();
  const create = device.createBufferSource.bind(device);
  device.createBufferSource = () => {
    const node = create();
    node.start.mockImplementation(() => { throw Error('启动失败'); });
    return node;
  };
  expect(() => scheduleAudio(device as unknown as AudioContext, 10, {
    audioBuffer, currentTimeSec: 0, offsetSec: 0, gainDb: 0, effectiveWindow: windowSec, stopAtTimeSec: null
  })).toThrow('启动失败');
  expect(sources[0].disconnect).toHaveBeenCalledOnce();
  expect(gains[0].disconnect).toHaveBeenCalledOnce();
});
