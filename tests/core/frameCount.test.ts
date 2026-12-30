import { expect, it } from 'vitest';
import { frameCount } from '@core/video/frameCount';

it('音视频按左闭右开区间取帧，负时间也向上取整', () => {
  expect(frameCount(60 / 85, 48000)).toBe(33883);
  expect(frameCount(-60 / 85, 48000)).toBe(-33882);
  expect(frameCount(60 / 85, 60)).toBe(43);
  expect(frameCount(-0.01, 30)).toBe(0);
});

it('整数边界附近消除秒数运算误差，实际超过边界的时间仍计入下一帧', () => {
  expect(frameCount(0.1 + 0.2 - 0.3, 48000)).toBe(0);
  expect(frameCount(0.1 + 0.2, 30)).toBe(9);
  expect(frameCount(3600.01 - 3600, 48000)).toBe(480);
  expect(frameCount(-0.3 + 0.1, 60)).toBe(-12);
  expect(frameCount(0.3 + 1e-7, 60)).toBe(19);
});
