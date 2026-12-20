import { afterEach, expect, it, vi } from 'vitest';
import type { WorkerCommand } from '@renderer/audio/audioQueue';

afterEach(() => vi.unstubAllGlobals());

it('合成器开始播放前出错时，失败通知仍对应本次请求，录音和时钟可以继续启动', async () => {
  const worker = { onmessage: null as null | ((event: {data: WorkerCommand}) => void) };
  const reply = vi.fn();
  vi.stubGlobal('self', worker);
  vi.stubGlobal('postMessage', reply);
  await import('@renderer/audio/synth.worker');
  // 模拟尚未连上输出就收到播放命令，播放位置尚不存在。
  worker.onmessage!({ data: { type: 'play', id: 7, files: new Map(), start: 0,
    plan: { events: [], routes: [], clicks: [], end: 1, countGain: 1, songGain: 1 } } });
  await vi.waitFor(() => expect(reply).toHaveBeenCalled());
  expect(reply.mock.calls[0][0]).toMatchObject({ id: 7, errors: [expect.any(String)] });
});
