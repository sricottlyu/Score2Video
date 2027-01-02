import { Worker } from 'node:worker_threads';
import type { Ink } from './pixels';
import type { RasterFactory } from './raster';

type Reply = { key: number; ink: Ink } | { error: string };

export function rasterThread(entry: string, signal: AbortSignal): RasterFactory {
  return tiles => {
    signal.throwIfAborted();
    const worker = new Worker(entry, { workerData: tiles });
    const waiting = new Map<number, { resolve: (ink: Ink) => void; reject: (reason: Error) => void }>();
    let failure: Error | undefined;
    let stopped: Promise<number> | undefined;

    function stop(reason: Error) {
      if (failure) return;
      failure = reason;
      signal.removeEventListener('abort', cancel);
      for (const request of waiting.values()) request.reject(reason);
      waiting.clear();
      stopped = worker.terminate();
    }
    const cancel = () => stop(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    worker.once('error', stop);
    worker.once('exit', code => stop(new Error('曲谱绘制线程已退出（' + code + '）。')));
    worker.on('message', (reply: Reply) => {
      if ('error' in reply) return stop(new Error(reply.error));
      waiting.get(reply.key)?.resolve(reply.ink);
      waiting.delete(reply.key);
    });
    return {
      read(key) {
        if (failure) return Promise.reject(failure);
        return new Promise<Ink>((resolve, reject) => {
          waiting.set(key, { resolve, reject });
          worker.postMessage(key);
        });
      },
      async close() {
        stop(new Error('曲谱绘制已结束。'));
        await stopped;
      }
    };
  };
}
