import { randomUUID } from 'node:crypto';
import type { ExportProgress, ExportStatus } from '@shared/export';

export type ExportTask = (signal: AbortSignal, report: (event: ExportProgress) => void) => Promise<void>;

// 任务只归属于当前窗口，与编辑中的工程、播放时钟以及可撤销历史相互独立。
export class ExportSession {
  private active?: { controller: AbortController; done: Promise<void> };
  private current?: ExportStatus;

  constructor(private readonly notify: (status: ExportStatus) => void) {}

  get busy() { return !!this.active; }
  get status() { return this.current; }

  private publish(status: ExportStatus) {
    this.current = status;
    this.notify(status);
  }

  start(path: string, task: ExportTask) {
    if (this.active) throw new Error('已有一个导出任务正在进行。');
    const controller = new AbortController();
    const start = performance.now();
    const elapsed = () => (performance.now() - start) / 1000;
    const status: ExportStatus = {
      id: randomUUID(), path, state: 'running', stage: 'preparing', elapsed: 0, remaining: null, fraction: 0
    };
    let stageStart = 0;
    let baseline = 0;
    const report = (progress: ExportProgress) => {
      if (controller.signal.aborted) return;
      const previous = this.current!;
      const time = elapsed();
      const fraction = Math.min(.99, Math.max(previous.fraction, progress.fraction));
      if (progress.stage !== previous.stage) {
        stageStart = time;
        baseline = fraction;
      }
      const remaining = fraction > baseline && time - stageStart > .5
        ? (time - stageStart) * (1 - fraction) / (fraction - baseline) : null;
      this.publish({ ...status, stage: progress.stage, elapsed: time, remaining, fraction });
    };
    const finish = (state: ExportStatus['state'], message?: string) => {
      this.active = undefined;
      this.publish({ ...this.current!, state, message, elapsed: elapsed(), remaining: null,
        fraction: state === 'completed' ? 1 : this.current!.fraction });
    };
    const done = Promise.resolve().then(() => task(controller.signal, report)).then(() => finish('completed'),
      error => {
        if (controller.signal.aborted) finish('canceled');
        else finish('failed', error instanceof Error ? error.message : String(error));
      });
    this.active = { controller, done };
    this.publish(status);
  }

  async stop(id = this.current?.id) {
    if (!this.active || !this.current || id !== this.current.id) return;
    const { controller, done } = this.active;
    if (!controller.signal.aborted) {
      this.publish({ ...this.current, state: 'canceling', remaining: null });
      controller.abort();
    }
    await done;
  }
}
