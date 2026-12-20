import { describe, expect, it } from 'vitest';
import { AudioQueue } from '@renderer/audio/audioQueue';

function block(id: number, frame: number) {
  return { id, frame, left: Float32Array.of(1, 2, 3, 4), right: Float32Array.of(5, 6, 7, 8) };
}
function read(queue: AudioQueue, time: number, n: number) {
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  queue.read(time, left, right);
  return [Array.from(left), Array.from(right)];
}

describe('音频线程以设备采样位置消费后台合成数据', () => {
  it('允许预约处于音频块中间的起点，每耗尽一块才申请补充一块', () => {
    const requests: number[] = [];
    const queue = new AudioQueue(id => requests.push(id));
    queue.push(block(1, 0));
    queue.push(block(1, 4));
    queue.start(1, 101);
    expect(read(queue, 100, 3)).toEqual([[0, 1, 2], [0, 5, 6]]);
    expect(requests).toEqual([]);
    expect(read(queue, 103, 6)).toEqual([[3, 4, 1, 2, 3, 4], [7, 8, 5, 6, 7, 8]]);
    expect(requests).toEqual([1, 1]);
  });

  it('队列欠载时跳过迟到的采样，换计划和停止后旧数据失效', () => {
    const queue = new AudioQueue(() => {});
    queue.start(1, 0);
    expect(read(queue, 0, 6)[0]).toEqual([0, 0, 0, 0, 0, 0]);
    queue.push(block(1, 0));
    queue.push(block(1, 4));
    expect(read(queue, 6, 2)[0]).toEqual([3, 4]);
    queue.push(block(1, 8));
    queue.push(block(2, 0));
    queue.start(2, 9);
    queue.push(block(1, 12));
    expect(read(queue, 8, 2)[0]).toEqual([0, 1]);
    queue.stop(3);
    queue.push(block(2, 4));
    expect(read(queue, 10, 4)[0]).toEqual([0, 0, 0, 0]);
  });
});
