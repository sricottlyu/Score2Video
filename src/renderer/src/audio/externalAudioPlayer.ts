import {
  buildWaveformPeakPyramid,
  type WaveformPeakData
} from '@core/audio/waveformPeaks';

// 懒加载单例 Web Audio 上下文，保证桌面端实时播放零卡顿
let sharedAudioCtx: AudioContext | null = null;
let activeSourceNode: AudioBufferSourceNode | null = null;

function getAudioContext(): AudioContext {
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioContext();
  }
  return sharedAudioCtx;
}

export interface DecodedExternalAudio {
  audioBuffer: AudioBuffer;
  peaks: WaveformPeakData;
}

/**
 * 解码外部音频字节流并同步构建两级波形金字塔
 */
export async function decodeAudioFileBytes(bytes: Uint8Array): Promise<DecodedExternalAudio> {
  const ctx = getAudioContext();
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const audioBuffer = await ctx.decodeAudioData(copy);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
    channels.push(audioBuffer.getChannelData(ch));
  }
  const peaks = buildWaveformPeakPyramid(channels, audioBuffer.sampleRate);
  return { audioBuffer, peaks };
}

/**
 * 立即停止当前正在播放的外部参考音频
 */
export function stopExternalAudio(): void {
  if (activeSourceNode) {
    try {
      activeSourceNode.stop();
    } catch {
      // 已停止节点忽略重复 stop 异常
    }
    try {
      activeSourceNode.disconnect();
    } catch {
      // 忽略断连异常
    }
    activeSourceNode = null;
  }
}

/**
 * 按当前时间轴位置、外部音频偏移以及裁剪窗口预约同步播放：
 * 若未勾选“保留 0 秒前音频”且播放头处于预备拍负时间区间，会自动延迟至 0.000s 准点切入
 */
export function startSyncedExternalAudio(params: {
  audioBuffer: AudioBuffer | null;
  currentTimeSec: number;
  offsetSec: number;
  effectiveWindow: { startSec: number; endSec: number } | null;
  stopAtTimeSec?: number | null;
}): void {
  stopExternalAudio();

  const { audioBuffer, currentTimeSec, offsetSec, effectiveWindow, stopAtTimeSec } = params;
  if (!audioBuffer || !effectiveWindow) return;

  const effectiveEnd =
    stopAtTimeSec !== null && stopAtTimeSec !== undefined
      ? Math.min(effectiveWindow.endSec, stopAtTimeSec)
      : effectiveWindow.endSec;

  if (currentTimeSec >= effectiveEnd - 0.002) return;

  const timelinePlayStart = Math.max(currentTimeSec, effectiveWindow.startSec);
  if (timelinePlayStart >= effectiveEnd - 0.002) return;

  const delaySec = Math.max(0, timelinePlayStart - currentTimeSec);
  const bufferOffsetSec = Math.max(0, timelinePlayStart - offsetSec);
  if (bufferOffsetSec >= audioBuffer.duration - 0.002) return;

  const playDurationSec = Math.min(
    audioBuffer.duration - bufferOffsetSec,
    effectiveEnd - timelinePlayStart
  );
  if (playDurationSec <= 0.002) return;

  const ctx = getAudioContext();
  if (ctx.state === 'suspended') {
    void ctx.resume();
  }

  const source = ctx.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(ctx.destination);
  source.onended = () => {
    if (activeSourceNode === source) {
      activeSourceNode = null;
    }
  };
  source.start(ctx.currentTime + delaySec, bufferOffsetSec, playDurationSec);
  activeSourceNode = source;
}
