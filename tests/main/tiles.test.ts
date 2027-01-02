import { FrameBuffer } from '../../src/main/export/pixels';
import { describe, expect, it } from 'vitest';
import { ScoreTiles } from '../../src/main/export/scoreTiles';
import { rasterizeTiles } from '../../src/main/export/raster';

const rect = (x: number, width: number, color: string) => ({
  x, y: 0, width, height: 32,
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="32">' +
    '<rect width="' + width + '" height="16" fill="' + color + '"/></svg>'
});

describe('横向谱片', () => {
  it('超宽谱片只绘制需要的部分，平移后保留相邻片的精确边界和透明通道', async () => {
    const tiles = new ScoreTiles([rect(0, 100000, '#ff0000'), rect(100000, 40, '#00ff00')], 2, 36);
    const frame = new FrameBuffer(160, 64);
    const pixel = (x: number, y: number) => {
      const i = 4 * (x + y * frame.width);
      return [...frame.bytes(false).subarray(i, i + 4)];
    };
    for (const start of [0, 3750, 199920]) {
      frame.pixels.fill(0);
      await tiles.draw(frame, start);
      expect(pixel(16, 8)).toEqual([255, 0, 0, 255]);
      expect(pixel(16, 56)).toEqual([0, 0, 0, 0]);
    }
    expect(pixel(79, 8)).toEqual([255, 0, 0, 255]);
    expect(pixel(80, 8)).toEqual([0, 255, 0, 255]);
  });

  it('非整数平移时超宽图形中途没有裂缝或半透明重叠', async () => {
    const tiles = new ScoreTiles([rect(0, 16000, '#0011ff80')], 1, 36, .25);
    const frame = new FrameBuffer(4096, 32);
    for (const x of [31.5, 4111.25, 100.875]) {
      frame.pixels.fill(0);
      await tiles.draw(frame, x);
      const row = frame.pixels.subarray(8 * frame.width, 9 * frame.width);
      expect(row.every(p => p >>> 24 === 128)).toBe(true);
    }
  });

  it('纵向分开的谱片共享横坐标时，滚到中间仍保留上下两层', async () => {
    const top = rect(0, 900, '#ff0000');
    const bottom = { ...rect(50, 500, '#00ff00'), y: 32 };
    const tiles = new ScoreTiles([top, bottom], 1, 36);
    const frame = new FrameBuffer(128, 64);
    await tiles.draw(frame, 254.25);
    expect(frame.pixels[5 * frame.width + 10]).toBe(0xff0000ff);
    expect(frame.pixels[37 * frame.width + 10]).toBe(0xff00ff00);
  });

  it('滚动细线保持亚像素位置和线宽，反向跳回也一致', async () => {
    const chunk = rect(0, 8000, '#000000');
    chunk.svg = '<svg xmlns="http://www.w3.org/2000/svg"><rect x="100.5" width="1" height="1"/></svg>';
    const tiles = new ScoreTiles([chunk], 1, 36, 4.25);
    const frame = new FrameBuffer(64, 32);
    for (const x of [60.5, 60.25, 60.84, 60.01, 3072, 60.5]) {
      frame.pixels.fill(0);
      await tiles.draw(frame, x);
      const rgba = frame.bytes(false);
      const opacity = (col: number, y: number) => rgba[4 * (col + y * 64) + 3] / 255;
      const start = 100.5 - x;
      for (let col = 38; col <= 42; col++) {
        const coverage = Math.max(0, 1 - Math.abs(start - col));
        expect(Math.abs(opacity(col, 4) - coverage * .75)).toBeLessThan(.02);
        expect(Math.abs(opacity(col, 5) - coverage * .25)).toBeLessThan(.02);
      }
    }
  });

  it('不允许外部图像引用或非有限坐标进入原生解码器', () => {
    const chunk = rect(0, 50, '#ff0000');
    expect(() => new ScoreTiles([{ ...chunk, width: NaN }], 1, 36)).toThrow();
    expect(() => new ScoreTiles([chunk, { ...chunk, x: Number.MAX_VALUE }], 1, 36)).toThrow();
    expect(() => new ScoreTiles([chunk], 1, 36, NaN)).toThrow();
    expect(() => new ScoreTiles([{ ...chunk, svg: '<svg><image href="file:///foo"/></svg>' }], 1, 36)).toThrow();
  });

  it('提前准备和实际显示共用同一笔画，整数位移不重画，远处没有请求的分片不解码', async () => {
    let count = 0;
    const tiles = new ScoreTiles([rect(0, 90000, '#ff0000')], 1, 36, 0, plan => {
      const source = rasterizeTiles(plan);
      return { read(key) { count++; return source.read(key); } };
    });
    const frame = new FrameBuffer(160, 32);
    tiles.prepare(15.25, frame.width);
    tiles.prepare(25.25, frame.width);
    await tiles.draw(frame, 17.25);
    await tiles.draw(frame, 19.25);
    expect(count).toBe(1);
    await tiles.draw(frame, 19.75);
    expect(count).toBe(2);
    expect(frame.pixels[0]).toBe(0xff0000ff);
  });

  it('预绘错误由导出任务接收，不漏画、不跳过出错的帧', async () => {
    const tiles = new ScoreTiles([rect(0, 9000, '#ff0000')], 1, 36, 0, () => ({
      async read() { throw new Error('矢量图绘制失败'); }
    }));
    tiles.prepare(0, 64);
    await new Promise(resolve => setImmediate(resolve));
    await expect(tiles.draw(new FrameBuffer(64, 32), 0)).rejects.toThrow('矢量图绘制失败');
  });
});
