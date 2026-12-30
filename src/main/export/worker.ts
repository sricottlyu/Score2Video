import { render, type RenderJob } from './render';
import type { ExportProgress } from '@shared/export';

export type WorkerMessage = ExportProgress | { error: string };

const controller = new AbortController();
const send = (message: WorkerMessage) => process.parentPort.postMessage(message);

// 单个进程只接收一次快照。退出之前等待所有解码、写入和编码管道关闭。
process.parentPort.once('message', async ({ data }: { data: RenderJob }) => {
  process.parentPort.on('message', ({ data }) => {
    if (data === 'cancel') controller.abort();
  });
  try {
    await render(data, controller.signal, send);
    process.exit(0);
  } catch (error) {
    if (!controller.signal.aborted) send({ error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
  }
});
