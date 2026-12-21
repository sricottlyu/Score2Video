import type { MatchRequest, Match } from '@core/alignment/guide';
import { SAMPLE_RATE } from '@core/alignment/features';
import type { Reply } from './alignment.worker';

// Web Audio 在原生线程重采样。不转移工程的 AudioBuffer，也不复制完整的多轨 PCM。
export class AlignmentSession {
  private worker?: Worker;
  private reject?: (e: Error) => void;

  constructor(private readonly buffer: AudioBuffer) {}

  close() {
    this.worker?.terminate();
    this.worker = undefined;
    this.reject?.(new Error('已取消分析。'));
    this.reject = undefined;
  }

  async analyze(request: MatchRequest, progress: (value: number) => void) {
    let samples: Float32Array | undefined;
    if (!this.worker) {
      const worker = new Worker(new URL('./alignment.worker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      const context = new OfflineAudioContext(1, Math.ceil(this.buffer.duration * SAMPLE_RATE), SAMPLE_RATE);
      const node = context.createBufferSource();
      node.buffer = this.buffer;
      node.connect(context.destination);
      node.start();
      const rendered = await context.startRendering();
      if (worker !== this.worker) throw new Error('已取消分析。');
      samples = rendered.getChannelData(0);
    }
    const worker = this.worker;
    return new Promise<Match[]>((resolve, reject) => {
      this.reject = reject;
      worker.onerror = e => reject(new Error(e.message || '分析线程无法启动。'));
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if ('progress' in data) return progress(data.progress);
        this.reject = undefined;
        if ('error' in data) reject(new Error(data.error));
        else resolve(data.matches);
      };
      worker.postMessage({ samples, request }, samples ? [samples.buffer] : []);
    });
  }
}
