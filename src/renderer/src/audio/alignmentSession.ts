import type { MatchRequest, Match } from '@core/alignment/guide';
import { SAMPLE_RATE } from '@core/alignment/features';
import type { Reply } from './alignment.worker';

interface Pending {
  progress: (value: number) => void;
  resolve: (rows: Match[]) => void;
  reject: (error: Error) => void;
}

// 原生重采样后只交出单声道副本，工程里的多轨音频仍可用于试听。
async function recordingSamples(buffer: AudioBuffer) {
  const context = new OfflineAudioContext(1, Math.ceil(buffer.duration * SAMPLE_RATE), SAMPLE_RATE);
  const node = context.createBufferSource();
  node.buffer = buffer;
  node.connect(context.destination);
  node.start();
  return (await context.startRendering()).getChannelData(0);
}

export class AlignmentSession {
  private worker?: Worker;
  private pending?: Pending;

  constructor(private readonly buffer: AudioBuffer) {}

  close(reason = new Error('已取消分析。')) {
    this.worker?.terminate();
    this.worker = undefined;
    this.pending?.reject(reason);
    this.pending = undefined;
  }

  private openWorker() {
    const worker = new Worker(new URL('./alignment.worker.ts', import.meta.url), { type: 'module' });
    worker.onerror = e => {
      if (this.worker === worker) this.close(new Error(e.message || '分析线程无法启动。'));
    };
    worker.onmessageerror = () => {
      if (this.worker === worker) this.close(new Error('无法读取分析结果。'));
    };
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      const job = this.pending;
      if (this.worker !== worker || !job) return;
      if ('progress' in data) return job.progress(data.progress);
      this.pending = undefined;
      if ('error' in data) {
        // 锚点或范围冲突不影响已提取的录音特征，可以直接重试匹配。
        if (!data.hasFeatures) this.close();
        job.reject(new Error(data.error));
      } else job.resolve(data.matches);
    };
    return worker;
  }

  analyze(request: MatchRequest, progress: (value: number) => void) {
    if (this.pending) this.close();
    return new Promise<Match[]>((resolve, reject) => {
      const fresh = !this.worker;
      const worker = this.worker ??= this.openWorker();
      this.pending = { progress, resolve, reject };

      const send = async () => {
        const samples = fresh ? await recordingSamples(this.buffer) : undefined;
        // 重采样期间可能已取消并重新开始，只向原来的线程交付。
        if (this.worker === worker) worker.postMessage({ samples, request }, samples ? [samples.buffer] : []);
      };
      void send().catch(error => {
        if (this.worker === worker) this.close(error);
      });
    });
  }
}
