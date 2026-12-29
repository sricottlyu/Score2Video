import {
  buildWaveformPeakPyramid,
  type WaveformPeakData
} from '@core/audio/waveformPeaks';
import { dbToLinearGain } from '@core/audio/gain';

// 设备上下文共享，录音节点由各自的播放时钟持有。
let sharedAudioCtx: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioContext({ latencyHint: 'interactive' });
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

export interface Recording {
  stop(): void;
  setGain(db: number): void;
}

interface PlaybackPlan {
  audioBuffer: AudioBuffer | null;
  currentTimeSec: number;
  offsetSec: number;
  gainDb: number;
  effectiveWindow: { startSec: number; endSec: number } | null;
  stopAtTimeSec: number | null;
}

// 保留录音的原始速度和裁剪范围。预备拍早于有效窗口时推迟发声。
export function scheduleAudio(ctx: AudioContext, origin: number, params: PlaybackPlan): Recording | undefined {
  const { audioBuffer, currentTimeSec, offsetSec, gainDb, effectiveWindow, stopAtTimeSec } = params;
  if (!audioBuffer || !effectiveWindow) return;
  const start = Math.max(currentTimeSec, effectiveWindow.startSec);
  const end = Math.min(effectiveWindow.endSec, stopAtTimeSec ?? Infinity);
  const offset = Math.max(0, start - offsetSec);
  const duration = Math.min(audioBuffer.duration - offset, end - start);
  if (duration <= 0.002) return;

  const source = ctx.createBufferSource();
  const gain = ctx.createGain();
  let active: { source: AudioBufferSourceNode; gain: GainNode } | undefined = { source, gain };
  function disconnect() {
    if (!active) return;
    active.source.onended = null;
    active.source.disconnect();
    active.gain.disconnect();
    active = undefined;
  }
  try {
    source.buffer = audioBuffer;
    gain.gain.value = dbToLinearGain(gainDb);
    source.connect(gain);
    gain.connect(ctx.destination);
    source.onended = disconnect;
    source.start(origin + (start - currentTimeSec), offset, duration);
  } catch (error) {
    disconnect();
    throw error;
  }
  return {
    stop() {
      const node = active?.source;
      disconnect();
      node?.stop();
    },
    setGain(db) {
      active?.gain.gain.setTargetAtTime(dbToLinearGain(db), ctx.currentTime, 0.015);
    }
  };
}
