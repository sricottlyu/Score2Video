import { SynthEngine } from '@core/audio/synthEngine';
import { frameCount } from '@core/video/frameCount';
import type { AudioBlock, WorkerCommand, WorkerReply } from './audioQueue';

// 合成和 SF3 首次解压都在后台做。由音频线程直接补货，不依赖页面动画帧或定时器。
let output: MessagePort;
let engine: SynthEngine;
let rate: number;
let playing: { id: number; frame: number; start: number; end: number } | undefined;
const loaded = new Set<string>();

function sendBlock(id: number) {
  if (!playing || playing.id !== id || playing.frame >= playing.end) return;
  const { start, frame } = playing;
  const left = new Float32Array(1024);
  const right = new Float32Array(left.length);
  for (let i = 0; i < left.length; i += 128) {
    engine.render(start + (frame + i) / rate, left.subarray(i, i + 128), right.subarray(i, i + 128));
  }
  playing.frame += left.length;
  output.postMessage({ id, frame, left, right } satisfies AudioBlock, [left.buffer, right.buffer]);
}

async function handle(command: WorkerCommand) {
  switch (command.type) {
    case 'link':
      output = command.port;
      rate = command.rate;
      engine = new SynthEngine(rate);
      output.onmessage = ({ data }: MessageEvent<number>) => sendBlock(data);
      break;
    case 'stop':
      playing = undefined;
      engine.stop();
      break;
    case 'mix': {
      const { gains, countGain, songGain } = command.mix;
      engine.mix(gains, countGain, songGain);
      break;
    }
    case 'play': {
      const { id, start, plan, files } = command;
      const errors: string[] = [];
      for (const [font, bytes] of files) {
        try {
          await engine.load(font, bytes);
          loaded.add(font);
        } catch {
          const name = plan.routes.find(r => r.font.id === font)?.font.name;
          errors.push(`无法解析音源「${name}」`);
        }
      }
      for (const font of loaded) if (!plan.routes.some(r => r.font.id === font)) loaded.delete(font);
      engine.play(plan);
      playing = { id, start, frame: 0, end: frameCount(plan.end - start, rate) };
      // 48 kHz 时预备约 85 ms，此后每播完一块才会生成下一块。
      for (let i = 0; i < 4; i++) sendBlock(id);
      postMessage({ id, loaded: [...loaded], errors } satisfies WorkerReply);
      break;
    }
  }
}

// 异步解码完成前收到停止或跳转，也按请求顺序处理，避免旧结果覆盖新计划。
let done = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<WorkerCommand>) => {
  done = done.then(() => handle(data)).catch(error => {
    // 初始化失败时还没有本轮 playing，回报旧编号会让新请求永久等待。
    const id = data.type === 'play' ? data.id : playing?.id ?? 0;
    playing = undefined;
    postMessage({ id, loaded: [...loaded], errors: [String(error)] } satisfies WorkerReply);
  });
};
