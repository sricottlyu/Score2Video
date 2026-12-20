import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePreviewSync } from '@renderer/audio/previewSync';
import { useProjectStore } from '@renderer/store/projectStore';
import { BEZIER_PRESETS } from '@core/tempo/cubicBezier';

const get = useProjectStore.getState;
const audio = (seconds: number) => get().importExternalAudioBytes(Uint8Array.of(seconds), 'same.wav');
let clock = 0;
let latency = 0;
let timestamp: AudioTimestamp = {};
let source: AudioBuffer | null = null;
let scheduled: number[] = [];
let release: () => void;

// Node 没有音频设备。只替代设备边界，解码后的波形、历史、调度都走应用逻辑。
class TestDevice {
  state = 'running';
  get currentTime() { return clock; }
  get outputLatency() { return latency; }
  getOutputTimestamp() { return timestamp; }
  async decodeAudioData(bytes: ArrayBuffer) {
    const duration = new Uint8Array(bytes)[0];
    if (duration === 8) await new Promise<void>(resolve => { release = resolve; });
    const data = new Float32Array(48000 * duration).fill(1 / duration);
    return { numberOfChannels: 1, sampleRate: 48000, duration, getChannelData: () => data };
  }
  createBufferSource() {
    return {
      buffer: null as AudioBuffer | null,
      connect() {}, disconnect() {},
      start(...args: number[]) { source = this.buffer; scheduled = args; },
      stop() { source = null; }
    };
  }
  createGain() {
    return { gain: { setTargetAtTime() {} }, connect() {}, disconnect() {} };
  }
}

beforeEach(() => {
  vi.stubGlobal('AudioContext', TestDevice);
  clock = 10;
  latency = 0;
  timestamp = {};
  get().loadDemoScore();
  get().seekToTimeSec(0.25);
});
afterEach(() => {
  get().stopAndReset();
  usePreviewSync.setState({ trimMs: 0 });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('工程资源与历史', () => {
  it('文件选择框读完之前切谱，迟到的录音不会挂到新谱上', async () => {
    vi.stubGlobal('window', { score2videoApi: {
      openAudioDialog: async () => ({ fileName: 'old.wav', filePath: 'old.wav', bytes: Uint8Array.of(5) })
    } });
    const pending = get().pickMedia('audio');
    get().loadDemoScore();
    await pending;
    expect(get().snapshot.externalAudio).toBeNull();
    expect(get().isDecodingAudio).toBe(false);
    await get().pickMedia('audio');
    expect(get().audioAsset?.peaks.durationSec).toBe(5);
  });

  it('关联音频丢失时保留工程参数，不能复用前一个工程的声音', async () => {
    let contentJson = '';
    vi.stubGlobal('window', { score2videoApi: {
      saveProjectDialog: (p: { contentJson: string }) => { contentJson = p.contentJson; },
      openProjectDialog: () => ({ contentJson, fileName: 'demo.s2v' }),
      readAudioBytes: () => Promise.reject(new Error('missing'))
    } });
    await get().importExternalAudioBytes(Uint8Array.of(5), 'saved.wav', 'saved.wav');
    await get().saveProjectToDisk();
    await audio(3);
    await get().openProjectFromDisk();
    expect(get().snapshot.externalAudio?.fileName).toBe('saved.wav');
    expect(get().audioAsset).toBeNull();
    expect(get().canUndo).toBe(false);
    get().togglePlay();
    expect(source).toBeNull();
  });

  it('同名无路径的两段音频替换、移除和撤销后，试听与波形属于同一份资源', async () => {
    await audio(3);
    await audio(5);
    get().undo();
    expect(get().snapshot.externalAudio?.durationSec).toBe(3);
    get().togglePlay();
    expect(source?.duration).toBe(3);
    expect(get().audioAsset?.peaks.durationSec).toBe(3);
    get().redo();
    expect(source).toBeNull();
    const peaks = get().audioAsset;
    get().removeExternalAudio();
    expect(get().audioAsset).toBeNull();
    get().undo();
    expect(get().audioAsset).toBe(peaks);
    get().togglePlay();
    expect(source?.duration).toBe(5);
    get().redo();
    expect(source).toBeNull();
  });

  it('切谱后旧音频解码结果失效，不污染文档和撤销记录', async () => {
    const pending = audio(8);
    get().loadDemoScore();
    release();
    await pending;
    expect(get().snapshot.externalAudio).toBeNull();
    expect(get().canUndo).toBe(false);
    expect(get().isDecodingAudio).toBe(false);
  });

  it('只有最近一次导入可以落地，解码期间播放状态与设备一致', async () => {
    await audio(3);
    get().togglePlay();
    const old = audio(8);
    expect(get().isPlaying).toBe(false);
    expect(source).toBeNull();
    await audio(5);
    release();
    await old;
    expect(get().snapshot.externalAudio?.durationSec).toBe(5);
    get().undo();
    expect(get().snapshot.externalAudio?.durationSec).toBe(3);
  });

  it('项目异步恢复音频期间不重置历史，新谱优先于旧的打开请求', async () => {
    await audio(3);
    let contentJson = '';
    let finish!: (value: { bytes: Uint8Array }) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    vi.stubGlobal('window', { score2videoApi: {
      saveProjectDialog: (p: { contentJson: string }) => { contentJson = p.contentJson; },
      openProjectDialog: () => ({ contentJson, fileName: 'demo.s2v' }),
      readAudioBytes: () => pending
    } });
    await get().importExternalAudioBytes(Uint8Array.of(5), 'saved.wav', 'saved.wav');
    await get().saveProjectToDisk();
    expect(contentJson).not.toContain('audioBuffer');
    const opening = get().openProjectFromDisk();
    await Promise.resolve();
    get().undo();
    expect(get().snapshot.externalAudio?.durationSec).toBe(3);
    get().loadDemoScore();
    finish({ bytes: Uint8Array.of(5) });
    await opening;
    expect(get().snapshot.externalAudio).toBeNull();
  });
});

describe('播放时钟', () => {
  it('本机微调只影响听到的游标位置，播放中校准、暂停续播都不会挪动录音', async () => {
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { setItem });
    await audio(5);
    const { snapshot, isDirty } = get();
    const { setTrimMs } = usePreviewSync.getState();
    latency = 0.04;
    setTrimMs(201.1);
    expect(setItem).toHaveBeenCalledWith('score2video.previewSyncMs', '201');
    get().togglePlay();
    expect(scheduled).toEqual([10, 0.25, 4.75]);
    clock += 0.5;
    get().tickPlayback();
    expect(get().currentTimeSec).toBeCloseTo(0.509, 7);
    setTrimMs(301);
    get().tickPlayback();
    expect(get().currentTimeSec).toBeCloseTo(0.509, 7);
    clock += 0.25;
    get().togglePlay();
    expect(get().currentTimeSec).toBeCloseTo(0.659, 7);
    get().togglePlay();
    expect(scheduled[1]).toBeCloseTo(0.659, 7);
    clock += 0.5;
    setTrimMs(-1000);
    get().tickPlayback();
    expect(get().currentTimeSec).toBeCloseTo(1.159, 7);
    expect(get().snapshot).toBe(snapshot);
    expect(get().isDirty).toBe(isDirty);
  });

  it('没有排程声音的播放不等待蓝牙延迟，校准值限幅且存储不可用时仍可用', () => {
    vi.stubGlobal('localStorage', { setItem() { throw Error('只读'); } });
    usePreviewSync.getState().setTrimMs(2000);
    expect(usePreviewSync.getState().trimMs).toBe(1000);
    latency = 0.4;
    get().togglePlay();
    clock += 0.5;
    get().tickPlayback();
    expect(get().currentTimeSec).toBeCloseTo(0.75, 7);
  });

  it('画面和暂停取输出端时间戳，录音重排只按渲染时钟，定位后不倒退', async () => {
    vi.spyOn(performance, 'now').mockImplementation(() => clock * 1000);
    await audio(5);
    latency = 0.12;
    get().togglePlay();
    clock = 10.5;
    timestamp = { contextTime: 10.3, performanceTime: 10490 };
    get().tickPlayback();
    expect(get().currentTimeSec).toBeCloseTo(0.56, 7);
    get().setExternalAudioOffsetSec(0.125);
    expect(scheduled[0]).toBeCloseTo(10.5, 7);
    expect(scheduled[1]).toBeCloseTo(0.625, 7);
    clock = 10.55;
    timestamp = { contextTime: 10.34, performanceTime: 10530 };
    get().togglePlay();
    expect(get().currentTimeSec).toBeCloseTo(0.61, 7);
    expect(source).toBeNull();
    get().togglePlay();
    expect(scheduled[1]).toBeCloseTo(0.485, 7);
    get().seekToTimeSec(2);
    get().tickPlayback();
    expect(get().currentTimeSec).toBe(2);
  });

  it('空或失效的输出时间戳回退设备延迟，抖动不使游标倒走，掉帧不累积误差', async () => {
    vi.spyOn(performance, 'now').mockImplementation(() => clock * 1000);
    await audio(5);
    latency = 0.38;
    timestamp = { contextTime: 0, performanceTime: 0 };
    get().togglePlay();
    clock = 10.2;
    get().tickPlayback();
    expect(get().currentTimeSec).toBe(0.25);
    clock = 10.8;
    get().tickPlayback();
    expect(get().currentTimeSec).toBeCloseTo(0.67, 7);
    timestamp = { contextTime: 10.415, performanceTime: 10801 };
    clock = 10.801;
    get().tickPlayback();
    expect(get().currentTimeSec).toBeCloseTo(0.67, 7);
    clock = 12.123;
    get().tickPlayback();
    expect(get().currentTimeSec).toBeCloseTo(1.993, 7);
  });

  it('掉帧、变速、跳转与暂停均取设备上的实际经过时间', async () => {
    await audio(5);
    get().togglePlay();
    expect(scheduled).toEqual([10, 0.25, 4.75]);
    clock += 0.5;
    get().tickPlayback();
    expect(get().currentTimeSec).toBe(0.75);
    clock += 0.1;
    get().setInitialBpm(160);
    expect(scheduled[0]).toBe(10);
    get().seekToTimeSec(1);
    expect(scheduled[1]).toBe(1);
    clock += 0.42;
    get().togglePlay();
    expect(get().currentTimeSec).toBeCloseTo(1.42);
    expect(source).toBeNull();
  });

  it('无伴奏时也能跨过长帧，试听按指定终点停下', () => {
    vi.spyOn(performance, 'now').mockImplementation(() => clock * 1000);
    get().insertKeyframe(4);
    get().startSegmentAudition(get().snapshot.keyframes[0].id);
    const end = get().auditionEndSec;
    clock += 0.5;
    get().tickPlayback();
    expect(get().currentTimeSec).toBeCloseTo(0.5);
    clock += 30;
    get().tickPlayback();
    expect(get().currentTimeSec).toBe(end);
    expect(get().isPlaying).toBe(false);
  });
});

describe('连续编辑', () => {
  it('预设曲线的手柄拖回原位时保留预设和重做，主动选择自定义仍然有效', () => {
    const id = get().snapshot.keyframes[0].id;
    get().editSpeed(id, 'right', 'point', 112);
    get().updateKeyframeTransition(id, 'easeBoth');
    get().makeSegmentUniform(id, 'right');
    get().undo();
    const original = get().snapshot;
    get().beginInteractiveEdit();
    for (const x1 of [0.2, BEZIER_PRESETS.easeBoth.x1]) {
      get().updateKeyframeTransition(id, 'customBezier', { ...BEZIER_PRESETS.easeBoth, x1 }, false);
    }
    get().commitInteractiveEdit();
    expect(get().snapshot).toBe(original);
    expect(get().canRedo).toBe(true);
    get().updateKeyframeTransition(id, 'customBezier');
    expect(get().snapshot.keyframes[0].curveToNext?.custom).toEqual(BEZIER_PRESETS.easeBoth);
  });

  it('音量回到原值、撤销中的取消和过期预览都不改写历史', async () => {
    await audio(3);
    get().setExternalAudioOffsetSec(0.5);
    get().undo();
    const before = get().snapshot;
    get().beginInteractiveEdit();
    get().setExternalAudioGainDb(-8, false);
    get().setExternalAudioGainDb(0, false);
    get().commitInteractiveEdit();
    expect(get().snapshot).toBe(before);
    expect(get().canRedo).toBe(true);
    get().beginInteractiveEdit();
    get().setExternalAudioGainDb(-4, false);
    get().cancelInteractiveEdit();
    get().setExternalAudioGainDb(-9, false);
    expect(get().snapshot).toBe(before);
    get().redo();
    expect(get().snapshot.externalAudio?.offsetSec).toBe(0.5);
  });

  it('V 拖回原值不消耗撤销或清空重做', () => {
    const id = get().snapshot.keyframes[0].id;
    const bpm = get().snapshot.initialBpm!;
    get().insertKeyframe(4);
    get().undo();
    const before = get().snapshot;
    get().beginInteractiveEdit();
    for (const value of [bpm + 7, bpm]) get().editSpeed(id, 'right', 'span', value, false);
    get().commitInteractiveEdit();
    expect(get().canRedo).toBe(true);
    expect(get().snapshot).toBe(before);
    expect(get().canUndo).toBe(false);
  });

  it('外观和音量编辑与撤销都复用时间映射，滑动一次只记一步', async () => {
    const { tempoEngine, snapshot } = get();
    await audio(3);
    get().setExternalAudioGainDb(-6);
    get().beginInteractiveEdit();
    for (const anchorRatio of [0.4, 0.5, 0.6]) get().updateVisual({ anchorRatio }, false);
    get().commitInteractiveEdit();
    get().undo();
    expect(get().snapshot.visual).toEqual(snapshot.visual);
    expect(get().snapshot.externalAudio?.gainDb).toBe(-6);
    expect(get().tempoEngine).toBe(tempoEngine);
  });
});
