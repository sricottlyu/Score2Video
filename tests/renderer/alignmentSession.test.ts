import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Reply } from '@renderer/audio/alignment.worker';
import { AlignmentSession } from '@renderer/audio/alignmentSession';

const request = { bars: [], pins: {}, startSec: 0, endSec: 1 };
const buffer = { duration: 1 } as AudioBuffer;
const samples = new Float32Array([.1]);
const render = vi.fn(async () => ({ getChannelData: () => samples }));
const workers: Thread[] = [];

class Thread {
  constructor() { workers.push(this); }
  onmessage?: (event: { data: Reply }) => void;
  onerror?: (event: { message: string }) => void;
  postMessage = vi.fn();
  terminate = vi.fn();
  reply(data: Reply) { this.onmessage?.({ data }); }
}

beforeEach(() => {
  workers.length = 0;
  render.mockClear();
  vi.stubGlobal('Worker', Thread);
  vi.stubGlobal('OfflineAudioContext', class {
    createBufferSource() { return { connect() {}, start() {} }; }
    startRendering = render;
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('锚点冲突保留就绪的录音特征，重试只提交小节与锚点', async () => {
  const session = new AlignmentSession(buffer);
  const progress = vi.fn();
  const first = session.analyze(request, progress);
  await vi.waitFor(() => expect(workers[0].postMessage).toHaveBeenCalledOnce());
  const worker = workers[0];
  worker.reply({ progress: .5 });
  worker.reply({ error: '锚点冲突', hasFeatures: true });
  await expect(first).rejects.toThrow('锚点冲突');
  expect(progress).toHaveBeenCalledWith(.5);
  const second = session.analyze(request, vi.fn());
  expect(worker.postMessage.mock.calls[1][0].samples).toBeUndefined();
  worker.reply({ matches: [] });
  await expect(second).resolves.toEqual([]);
  expect(render).toHaveBeenCalledOnce();
  session.close();
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it('提取失败或线程异常都销毁失效的缓存，下一次从录音重新准备', async () => {
  const session = new AlignmentSession(buffer);
  const first = session.analyze(request, vi.fn());
  await vi.waitFor(() => expect(workers[0].postMessage).toHaveBeenCalledOnce());
  workers[0].reply({ error: '无共同起音', hasFeatures: false });
  await expect(first).rejects.toThrow('无共同起音');
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  const second = session.analyze(request, vi.fn());
  workers[1].onerror!({ message: '线程异常' });
  await expect(second).rejects.toThrow('线程异常');
  expect(workers[1].terminate).toHaveBeenCalledOnce();
  const third = session.analyze(request, vi.fn());
  await vi.waitFor(() => expect(workers[2].postMessage).toHaveBeenCalledOnce());
  expect(workers[2].postMessage.mock.calls[0][0].samples).toBe(samples);
  workers[2].reply({ matches: [] });
  await expect(third).resolves.toEqual([]);
  session.close();
});

it('重采样中取消并立即重开，旧任务的输出和迟到错误不能污染新会话', async () => {
  let finish!: () => void;
  render.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ getChannelData: () => samples }); }));
  const session = new AlignmentSession(buffer);
  const cancelled = expect(session.analyze(request, vi.fn())).rejects.toThrow('已取消');
  const old = workers[0];
  const staleError = old.onerror;
  session.close();
  const current = session.analyze(request, vi.fn());
  await cancelled;
  finish();
  staleError?.({ message: '迟到错误' });
  await vi.waitFor(() => expect(workers[1].postMessage).toHaveBeenCalledOnce());
  expect(old.postMessage).not.toHaveBeenCalled();
  workers[1].reply({ matches: [] });
  await expect(current).resolves.toEqual([]);
  session.close();
});

it('重采样失败允许重试，连续分析只接收最后一次结果', async () => {
  const session = new AlignmentSession(buffer);
  render.mockRejectedValueOnce(new Error('读取失败'));
  await expect(session.analyze(request, vi.fn())).rejects.toThrow('读取失败');
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  const previous = vi.fn();
  const superseded = expect(session.analyze(request, previous)).rejects.toThrow('已取消');
  await vi.waitFor(() => expect(workers[1].postMessage).toHaveBeenCalledOnce());
  const last = session.analyze(request, vi.fn());
  await superseded;
  workers[1].reply({ progress: .9 });
  workers[1].reply({ error: '旧请求报错', hasFeatures: false });
  expect(previous).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(workers[2].postMessage).toHaveBeenCalledOnce());
  workers[2].reply({ matches: [] });
  await expect(last).resolves.toEqual([]);
  session.close();
});
