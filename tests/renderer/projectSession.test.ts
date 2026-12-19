import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useProjectStore } from '@renderer/store/projectStore';
import { BEZIER_PRESETS } from '@core/tempo/cubicBezier';

const get = useProjectStore.getState;
const audio = (seconds: number) => get().importExternalAudioBytes(Uint8Array.of(seconds), 'same.wav');
let clock = 0;
let source: AudioBuffer | null = null;
let scheduled: number[] = [];
let release: () => void;

// Node 没有音频设备。只替代设备边界，解码后的波形、历史、调度都走应用逻辑。
class TestDevice {
  state = 'running';
  get currentTime() { return clock; }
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
  get().loadDemoScore();
  get().seekToTimeSec(0.25);
});
afterEach(() => {
  get().stopAndReset();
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
    get().updateKeyframeTransition(id, 'easeIn');
    get().makeSegmentUniform(id, 'right');
    get().undo();
    const original = get().snapshot;
    get().beginInteractiveEdit();
    for (const x1 of [0.2, BEZIER_PRESETS.easeIn.x1]) {
      get().updateKeyframeTransition(id, 'customBezier', { ...BEZIER_PRESETS.easeIn, x1 }, false);
    }
    get().commitInteractiveEdit();
    expect(get().snapshot).toBe(original);
    expect(get().canRedo).toBe(true);
    get().updateKeyframeTransition(id, 'customBezier');
    expect(get().snapshot.keyframes[0].curveToNext?.custom).toEqual(BEZIER_PRESETS.easeIn);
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
