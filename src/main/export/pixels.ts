import type { Canvas } from '@napi-rs/canvas';

// Windows x64 上一个小端整数依次存放 R、G、B、A。绘制全程沿用 Skia 的预乘透明度。
export function pixelsOf(canvas: Canvas) {
  const bytes = canvas.data();
  return new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}

export interface Ink {
  runs: Uint16Array;
  colors: Uint32Array;
}

// 同色的连续笔画只存一次颜色，长谱线与单个像素的开销相同。空白处不占空间。
export function captureInk(canvas: Canvas): Ink {
  const { width, height } = canvas;
  const pixels = pixelsOf(canvas);
  const runs: number[] = [];
  let count = 0;
  for (let y = 0, i = 0; y < height; y++) {
    const start = i;
    const end = start + width;
    while (i < end) {
      while (i < end && !pixels[i]) i++;
      if (i === end) break;
      const left = i;
      const color = pixels[i++];
      while (i < end && pixels[i] === color) i++;
      runs.push(y, left - start, i - left);
      pixels[count++] = color;
    }
  }
  return { runs: Uint16Array.from(runs), colors: pixels.slice(0, count) };
}

function over(src: number, dst: number) {
  // 与原生画布一致的 source-over。把分隔开的两个通道一起乘，通道间留 8 位进位空间。
  const scale = 256 - (src >>> 24);
  const rb = ((dst & 0xff00ff) * scale >>> 8) & 0xff00ff;
  const ga = ((dst >>> 8 & 0xff00ff) * scale) & 0xff00ff00;
  return src + (rb | ga);
}

function straighten(pixels: Uint32Array) {
  // 透明视频使用直通 RGBA，半透明底卡上相邻像素通常完全相同。
  let last = 0;
  let value = 0;
  for (let i = 0; i < pixels.length; i++) {
    const p = pixels[i];
    const alpha = p >>> 24;
    if (!alpha || alpha === 255) continue;
    if (p !== last) {
      const r = Math.round((p & 255) * 255 / alpha);
      const g = Math.round((p >>> 8 & 255) * 255 / alpha);
      const b = Math.round((p >>> 16 & 255) * 255 / alpha);
      value = r | g << 8 | b << 16 | alpha << 24;
      last = p;
    }
    pixels[i] = value;
  }
}

export class FrameBuffer {
  readonly pixels: Uint32Array;

  constructor(readonly width: number, readonly height: number) {
    this.pixels = new Uint32Array(width * height);
  }

  draw({ runs, colors }: Ink, x: number, y: number) {
    const { width, height, pixels } = this;
    for (let i = 0, n = 0; i < runs.length; i += 3, n++) {
      const row = y + runs[i];
      if (row >= height) break;
      const left = x + runs[i + 1];
      const length = runs[i + 2];
      if (row < 0 || left >= width || left + length <= 0) continue;
      const color = colors[n];
      const end = row * width + Math.min(width, left + length);
      for (let d = row * width + Math.max(0, left); d < end; d++) {
        pixels[d] = over(color, pixels[d]);
      }
    }
  }

  // 一帧只交付一次。下一次复用前须重绘底色。
  bytes(transparent: boolean) {
    if (transparent) straighten(this.pixels);
    return new Uint8Array(this.pixels.buffer);
  }
}
