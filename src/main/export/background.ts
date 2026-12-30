import path from 'node:path';
import { utilityProcess } from 'electron';
import type { ExportProgress } from '@shared/export';
import type { RenderJob } from './render';
import type { WorkerMessage } from './worker';

export function runInBackground(job: RenderJob, signal: AbortSignal, update: (event: ExportProgress) => void) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const child = utilityProcess.fork(path.join(__dirname, 'exportWorker.js'), [], {
      serviceName: 'Score2Video Export', stdio: 'pipe'
    });
    let message = '';
    let stderr = '';
    let forced: NodeJS.Timeout | undefined;
    child.stdout?.resume();
    child.stderr?.setEncoding('utf8').on('data', s => { stderr = (stderr + s).slice(-700); });
    const cancel = () => {
      child.postMessage('cancel');
      forced = setTimeout(() => child.kill(), 15000);
    };
    child.once('spawn', () => {
      if (signal.aborted) return void child.kill();
      signal.addEventListener('abort', cancel, { once: true });
      try {
        child.postMessage(job);
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
        child.kill();
      }
    });
    child.on('message', (event: WorkerMessage) => {
      if ('error' in event) message = event.error;
      else if (!signal.aborted) update(event);
    });
    child.once('exit', code => {
      clearTimeout(forced);
      signal.removeEventListener('abort', cancel);
      if (signal.aborted) reject(signal.reason);
      else if (code || message) reject(new Error(message || '导出进程异常退出（' + code + '）。' + stderr));
      else resolve();
    });
  });
}
