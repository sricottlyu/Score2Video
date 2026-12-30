import { expect, it } from 'vitest';
import { ExportSession } from '../../src/main/export/session';
import type { ExportStatus } from '../../src/shared/export';

it('同窗单任务，进度不倒退，只有写入成功才到 100%', async () => {
  const events: ExportStatus[] = [];
  const session = new ExportSession(value => events.push(value));
  session.start('新片.mov', async (_signal, report) => {
    report({ stage: 'mixing', fraction: .1 });
    report({ stage: 'rendering', fraction: .02 });
    report({ stage: 'finishing', fraction: 1 });
  });
  expect(() => session.start('第二条.mov', async () => {})).toThrow(/已有/);
  await new Promise(resolve => setImmediate(resolve));
  expect(events.map(e => e.fraction)).toEqual([0,.1,.1,.99,1]);
  expect(session.status?.state).toBe('completed');
  expect(session.busy).toBe(false);
});

it('迟到的取消不终止新任务，退出等待清理，失败不变成成功', async () => {
  const session = new ExportSession(() => {});
  session.start('错误.wav', async () => { throw new Error('无法写入'); });
  const old = session.status!.id;
  await new Promise(resolve => setImmediate(resolve));
  expect(session.status).toMatchObject({ state: 'failed', message: '无法写入' });
  let cleaned = false;
  session.start('取消.wav', async signal => {
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    await new Promise(resolve => setImmediate(resolve));
    cleaned = true;
    signal.throwIfAborted();
  });
  await session.stop(old);
  expect(session.busy).toBe(true);
  const cancel = session.stop();
  expect(session.status!.state).toBe('canceling');
  await cancel;
  expect(cleaned).toBe(true);
  expect(session.status!.state).toBe('canceled');
});
