import { createCanvas, loadImage } from '@napi-rs/canvas';
import { MAX_SIDE } from '@core/video/settings';
import { captureInk, type Ink } from './pixels';

// 平移只在生成笔画时量化，位置误差至多 1/64 像素。时间、游标和高亮仍采用原精度。
export const PHASES = 32;
const PAD = 2;

export interface Tile {
  left: number;
  right: number;
  y: number;
  height: number;
  offset: number;
  // 同一原谱片切出的所有小块共享对象，发给绘制线程时也只复制一份矢量数据。
  source: { content: string; scale: number };
}

export interface RasterSource {
  read(key: number): Promise<Ink>;
  close?(): Promise<void>;
}

export type RasterFactory = (tiles: Tile[]) => RasterSource;

async function open(tile: Tile) {
  const { left, right, offset, height, source } = tile;
  const width = right - left;
  // SVG 边缘也会抗锯齿。四周留出保护区，在目标画布的整像素边界裁切，消除分片接缝。
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + (width + 2 * PAD) +
    '" height="' + (height + 2 * PAD) + '"><g transform="translate(' + (PAD - offset) +
    ' ' + PAD + ') scale(' + source.scale + ')">' + source.content + '</g></svg>';
  const image = await loadImage(Buffer.from(svg));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  return (phase: number) => {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(image, phase / PHASES - PAD, tile.y - Math.floor(tile.y) - PAD);
    return captureInk(canvas);
  };
}

// 多个横向位置复用同一次解码。所有位置都画过或已经离开滚动窗口，即可释放原生图像。
export function rasterizeTiles(tiles: Tile[]): RasterSource {
  const active = new Map<Tile, { render: ReturnType<typeof open>; phases: Set<number> }>();
  return {
    async read(key) {
      const tile = tiles[Math.floor(key / PHASES)];
      const phase = key % PHASES;
      let item = active.get(tile);
      if (!item) {
        for (const old of active.keys()) {
          if (old.right < tile.left - MAX_SIDE || old.left > tile.right + MAX_SIDE) active.delete(old);
        }
        item = { render: open(tile), phases: new Set() };
        active.set(tile, item);
      }
      const paint = await item.render;
      item.phases.add(phase);
      if (item.phases.size === PHASES) active.delete(tile);
      return paint(phase);
    }
  };
}
