import {
  buildWaveformPeakPyramid,
  type WaveformPeakData
} from '@core/audio/waveformPeaks';
import { dbToLinearGain } from '@core/project/s2vProjectFile';

// 懒加载单例 Web Audio 上下文，保证桌面端实时播放与 dB 增益调节零卡顿
let sharedAudioCtx: AudioContext | null = null;
let activeSourceNode: AudioBufferSourceNode | null = null;
let activeGainNode: GainNode | null = null;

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
  if (activeGainNode) {
    try {
      activeGainNode.disconnect();
    } catch {
      // 忽略断连异常
    }
    activeGainNode = null;
  }
}

/**
 * 在音频播放过程中无爆音实时调节音量增益（dB），不中断或重启音频流
 */
export function updatePlayingExternalAudioGain(gainDb: number): void {
  if (!activeGainNode || !sharedAudioCtx) return;
  const linear = dbToLinearGain(gainDb);
  activeGainNode.gain.setTargetAtTime(linear, sharedAudioCtx.currentTime, 0.015);
}

/**
 * 按当前时间轴位置、外部音频偏移、dB 增益以及裁剪窗口预约同步播放：
 * 若未勾选“保留 0 秒前音频”且播放头处于预备拍负时间区间，会自动延迟至 0.000s 准点切入
 */
interface PlaybackPlan {
  audioBuffer: AudioBuffer | null;
  currentTimeSec: number;
  offsetSec: number;
  gainDb: number;
  effectiveWindow: { startSec: number; endSec: number } | null;
  stopAtTimeSec: number | null;
}

export function startPlaybackClock(params: PlaybackPlan): () => number {
  stopExternalAudio();
  const ctx = params.audioBuffer ? getAudioContext() : null;
  if (ctx?.state === 'suspended') void ctx.resume();
  const now = ctx ? () => ctx.currentTime : () => performance.now() / 1000;
  const origin = now();
  if (ctx) scheduleAudio(ctx, origin, params);
  return () => params.currentTimeSec + (now() - origin);
}

function scheduleAudio(ctx: AudioContext, origin: number, params: PlaybackPlan): void {
  const { audioBuffer, currentTimeSec, offsetSec, gainDb, effectiveWindow, stopAtTimeSec } = params;
  if (!audioBuffer || !effectiveWindow) return;

  const effectiveEnd =
    stopAtTimeSec !== null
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

  const gainNode = ctx.createGain();
  gainNode.gain.value = dbToLinearGain(gainDb);
  gainNode.connect(ctx.destination);

  const source = ctx.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(gainNode);
  source.onended = () => {
    if (activeSourceNode === source) {
      activeSourceNode = null;
      try {
        gainNode.disconnect();
      } catch {
        // 忽略断连异常
      }
      if (activeGainNode === gainNode) {
        activeGainNode = null;
      }
    }
  };
  source.start(origin + delaySec, bufferOffsetSec, playDurationSec);
  activeSourceNode = source;
  activeGainNode = gainNode;
}
