import { createCanvas } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { ScoreTiles } from '../../src/main/export/scoreTiles';

const rect = (x: number, width: number, color: string) => ({
  x, y: 0, width, height: 32,
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="32">' +
    '<rect width="' + width + '" height="16" fill="' + color + '"/></svg>'
});

describe('横向谱片', () => {
  it('超宽谱片只绘制需要的部分，平移后保留相邻片的精确边界和透明通道', async () => {
    const tiles = new ScoreTiles([rect(0, 100000, '#ff0000'), rect(100000, 40, '#00ff00')], 2, 36);
    const ctx = createCanvas(160, 64).getContext('2d');
    const pixel = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
    for (const start of [0, 3750, 199920]) {
      ctx.clearRect(0, 0, 160, 64);
      await tiles.draw(ctx, start, 0);
      expect(pixel(16, 8)).toEqual([255, 0, 0, 255]);
      expect(pixel(16, 56)).toEqual([0, 0, 0, 0]);
    }
    expect(pixel(79, 8)).toEqual([255, 0, 0, 255]);
    expect(pixel(80, 8)).toEqual([0, 255, 0, 255]);
  });

  it('不允许外部图像引用或非有限坐标进入原生解码器', () => {
    const chunk = rect(0, 50, '#ff0000');
    expect(() => new ScoreTiles([{ ...chunk, width: NaN }], 1, 36)).toThrow();
    expect(() => new ScoreTiles([{ ...chunk, svg: '<svg><image href="file:///foo"/></svg>' }], 1, 36)).toThrow();
  });
});
