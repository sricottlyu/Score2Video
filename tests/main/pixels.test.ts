import { createCanvas } from '@napi-rs/canvas';
import { expect, it } from 'vitest';
import { captureInk, FrameBuffer } from '../../src/main/export/pixels';

it('小图层越过左上、右下边界，逐行裁切和合成结果与原生画布一致', () => {
  const stamp = createCanvas(13, 8);
  const ctx = stamp.getContext('2d');
  ctx.fillStyle = '#a7bfd280';
  ctx.fillRect(0, 0, 3, 5);
  ctx.fillStyle = '#e43611';
  ctx.fillRect(9, 1, 4, 3);
  ctx.fillStyle = '#52172055';
  ctx.fillRect(0, 6, 12, 2);
  const expected = createCanvas(17, 11);
  const paint = expected.getContext('2d');
  const frame = new FrameBuffer(17, 11);
  const ink = captureInk(stamp);
  for (const [x, y] of [[-5, -2], [2, 2], [9, 6], [22, -10], [-13, 0], [0, 11]]) {
    paint.drawImage(stamp, x, y);
    frame.draw(ink, x, y);
    expect([...frame.bytes(false)]).toEqual([...expected.data()]);
  }
  const rgba = paint.getImageData(0, 0, 17, 11).data;
  const result = frame.bytes(true);
  expect(result.every((v, i) => Math.abs(v - rgba[i]) <= 1)).toBe(true);
});

it('空白大面积透明的图层缓存只保留笔画，重复使用不依赖原画布', () => {
  const layer = createCanvas(1920, 1080);
  const ctx = layer.getContext('2d');
  ctx.fillStyle = '#113355';
  ctx.fillRect(100, 0, 3, 1080);
  const ink = captureInk(layer);
  expect(ink.colors.byteLength + ink.runs.byteLength).toBeLessThan(32 * 1024);
  ctx.clearRect(0, 0, 1920, 1080);
  const frame = new FrameBuffer(7, 5);
  frame.draw(ink, -100, 0);
  expect([...frame.bytes(false).subarray(8, 16)]).toEqual([17, 51, 85, 255, 0, 0, 0, 0]);
});

it('长谱线按连续颜色保存，起止和交叉笔画都能还原', () => {
  const layer = createCanvas(4096, 64);
  const ctx = layer.getContext('2d');
  ctx.fillStyle = '#8a99aa99';
  for (let y = 0; y < 64; y += 4) ctx.fillRect(0, y, 4096, 1);
  ctx.fillStyle = '#11223a';
  ctx.fillRect(88.25, 0, 1, 64);
  ctx.fillRect(4095, 0, 1, 64);
  const expected = Buffer.from(layer.data());
  const ink = captureInk(layer);
  expect(ink.colors.byteLength + ink.runs.byteLength).toBeLessThan(4096);
  const frame = new FrameBuffer(layer.width, layer.height);
  frame.draw(ink, 0, 0);
  expect(expected.equals(frame.bytes(false))).toBe(true);
});
