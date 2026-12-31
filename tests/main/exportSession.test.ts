import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { expect, it, vi } from 'vitest';
import { IPC_CHANNELS } from '@shared/ipcTypes';
import { ExportSession } from '../../src/main/export/session';
import { protectClose } from '../../src/main/windowClose';
import type { ExportStatus } from '../../src/shared/export';

const question = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ dialog: { showMessageBox: question } }));

function testWindow() {
  question.mockReset();
  const session = new ExportSession(() => {});
  const ipc = new EventEmitter();
  const page = Object.assign(new EventEmitter(), { ipc, send: vi.fn() });
  const window = Object.assign(new EventEmitter(), {
    webContents: page, close: vi.fn(), isDestroyed: () => false
  });
  const closing = protectClose(window as unknown as BrowserWindow, session);
  const close = () => window.emit('close', { preventDefault() {} });
  ipc.emit(IPC_CHANNELS.CLOSE_READY);
  return { close, closing, ipc, page, window, session };
}

it('重复关闭只终止一次，清理完成后才询问工程，提前或迟到的答复不能关闭窗口', async () => {
  const { close, closing, ipc, page, window, session } = testWindow();
  question.mockResolvedValueOnce({ response: 1 });
  let cleanup!: () => void;
  session.start('临时文件.mov', async signal => {
    await new Promise<void>(resolve => { cleanup = resolve; });
    signal.throwIfAborted();
  });
  close();
  close();
  await new Promise(resolve => setImmediate(resolve));
  expect(question).toHaveBeenCalledOnce();
  expect(session.status?.state).toBe('canceling');
  expect(closing()).toBe(true);
  expect(page.send).not.toHaveBeenCalled();
  ipc.emit(IPC_CHANNELS.CLOSE_RESPONSE, {}, true);
  expect(window.close).not.toHaveBeenCalled();
  cleanup();
  await new Promise(resolve => setImmediate(resolve));
  expect(session.status?.state).toBe('canceled');
  expect(page.send).toHaveBeenCalledExactlyOnceWith(IPC_CHANNELS.CLOSE_REQUEST);
  expect(closing()).toBe(true);
  ipc.emit(IPC_CHANNELS.CLOSE_RESPONSE, {}, false);
  expect(closing()).toBe(false);
  ipc.emit(IPC_CHANNELS.CLOSE_RESPONSE, {}, true);
  expect(window.close).not.toHaveBeenCalled();
  close();
  ipc.emit(IPC_CHANNELS.CLOSE_RESPONSE, {}, true);
  expect(window.close).toHaveBeenCalledOnce();
});

it('界面重载使先前的关闭请求失效，旧对话框不干扰下一次关闭', async () => {
  const { close, closing, ipc, page, window, session } = testWindow();
  let oldAnswer!: (result: { response: number }) => void;
  let newAnswer!: (result: { response: number }) => void;
  question.mockReturnValueOnce(new Promise(resolve => { oldAnswer = resolve; }))
    .mockReturnValueOnce(new Promise(resolve => { newAnswer = resolve; }));
  session.start('旧任务.mp4', async signal => {
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    signal.throwIfAborted();
  });
  close();
  page.emit('render-process-gone');
  expect(closing()).toBe(false);
  ipc.emit(IPC_CHANNELS.CLOSE_READY);
  close();
  oldAnswer({ response: 1 });
  await new Promise(resolve => setImmediate(resolve));
  expect(session.status?.state).toBe('running');
  expect(closing()).toBe(true);
  newAnswer({ response: 0 });
  await new Promise(resolve => setImmediate(resolve));
  expect(closing()).toBe(false);
  expect(page.send).not.toHaveBeenCalled();
  expect(window.close).not.toHaveBeenCalled();
  await session.stop();
  close();
  page.emit('render-process-gone');
  ipc.emit(IPC_CHANNELS.CLOSE_RESPONSE, {}, true);
  expect(window.close).not.toHaveBeenCalled();
  expect(closing()).toBe(false);
});

it('界面退出且后台已在取消时，等待清理完成再关窗，无需询问已经退出的页面', async () => {
  const { close, page, window, session } = testWindow();
  const closed = new Promise<void>(resolve => window.close.mockImplementationOnce(() => resolve()));
  let cleanup!: () => void;
  session.start('取消.wav', async signal => {
    await new Promise<void>(resolve => { cleanup = resolve; });
    signal.throwIfAborted();
  });
  await Promise.resolve();
  const done = session.stop();
  page.emit('render-process-gone');
  close();
  expect(window.close).not.toHaveBeenCalled();
  expect(question).not.toHaveBeenCalled();
  cleanup();
  await Promise.all([done, closed]);
  expect(page.send).not.toHaveBeenCalled();
  expect(window.close).toHaveBeenCalledOnce();
});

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
