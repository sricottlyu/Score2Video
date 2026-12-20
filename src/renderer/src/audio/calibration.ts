import { clickSamples } from '@core/audio/clickSamples';
import { outputPosition } from './outputPosition';

// 由设备循环播放一整小节，拍灯和音频共用同一组采样位置。界面掉帧不会改变节拍。
export function startCalibration(ctx: AudioContext, bpm: number) {
  const rate = ctx.sampleRate;
  const framesPerBeat = Math.round(rate * 60 / bpm);
  const buffer = ctx.createBuffer(1, 4 * framesPerBeat, rate);
  const samples = buffer.getChannelData(0);
  samples.set(clickSamples(rate, true));
  const weak = clickSamples(rate, false);
  for (let i = 1; i < 4; i++) samples.set(weak, i * framesPerBeat);

  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.connect(ctx.destination);
  const start = ctx.currentTime + 0.15;
  source.start(start);
  let beat = -1;
  return {
    readBeat() {
      const frame = Math.round((outputPosition(ctx) - start) * rate);
      // 调大补偿时等待下一拍，避免抖动或微调让拍灯倒退。
      beat = Math.max(beat, Math.floor(frame / framesPerBeat));
      return beat % 4;
    },
    stop() {
      source.stop();
      source.disconnect();
    }
  };
}
