import { assertScoreSvg, type ScoreChunk } from '@core/video/sheet';
import { floorIndex } from '@core/floorIndex';
import type { FrameBuffer, Ink } from './pixels';
import { PHASES, rasterizeTiles, type RasterFactory, type RasterSource, type Tile } from './raster';

const CACHE_BYTES = 192 * 1024 * 1024;
const MAX_PENDING = 32;
const MAX_TILE_WIDTH = 2048;

// 连音可能令整段落在同一个 SVG，按输出像素二次切片，防止绘制整条超宽位图。
function split(chunks: ScoreChunk[], scale: number, fontSize: number, top: number): Tile[] {
  const tiles: Tile[] = [];
  for (const part of chunks) {
    const { x, y, width, height, svg } = part;
    // 每个原始 SVG 的末端多留一列，容纳小数平移后的最后一个像素。
    const end = Math.ceil((x + width) * scale) + 1;
    const tileY = top + y * scale;
    if (![x, y, width, height, scale, fontSize].every(Number.isFinite) ||
      x < 0 || y < 0 || width <= 0 || height <= 0 || scale <= 0 || fontSize <= 0 ||
      !Number.isSafeInteger(end) || !Number.isSafeInteger(Math.floor(tileY)) ||
      width * scale > 1e7 || height * scale > 8192) {
      throw new Error('曲谱分片无效，请重新加载曲谱。');
    }

    assertScoreSvg(svg);
    // 保留 alphaTab 原生路径（含署名），给乐谱字形补上编辑器用的同一份 Bravura 字体。
    const content = svg.slice(svg.indexOf('>') + 1, -6)
      .replaceAll('class="at"', 'font-family="Bravura" font-size="' + fontSize + '"');
    const source = { content, scale };
    const origin = x * scale;
    const h = Math.ceil(height * scale) + 1;
    const maxWidth = Math.min(MAX_TILE_WIDTH, Math.floor(4194304 / h));
    for (let left = Math.floor(origin); left < end; left += maxWidth) {
      tiles.push({ left, right: Math.min(left + maxWidth, end), offset: left - origin,
        height: h, y: tileY, source });
    }
  }
  return tiles.sort((a, b) => a.left - b.left);
}

function inkBytes(ink: Ink) {
  return ink.colors.byteLength + ink.runs.byteLength;
}

export class ScoreTiles {
  private readonly tiles: Tile[];
  private readonly source: RasterSource;
  private readonly cache = new Map<number, Ink>();
  private readonly pending = new Map<number, Promise<Ink | Error>>();
  private bytes = 0;
  private failure?: Error;

  constructor(chunks: ScoreChunk[], scale: number, fontSize: number, top = 0, open: RasterFactory = rasterizeTiles) {
    this.tiles = split(chunks, scale, fontSize, top);
    if (!this.tiles.length) throw new Error('请等待曲谱排版完成。');
    this.source = open(this.tiles);
  }

  private *visible(scrollX: number, width: number) {
    const shift = Math.round(-scrollX * PHASES);
    const x = Math.floor(shift / PHASES);
    const phase = shift - x * PHASES;
    // 不同纵向区域的谱片可能横向重叠。回看一片的最大宽度，再按实际右边界判断。
    const first = floorIndex(this.tiles, -x - MAX_TILE_WIDTH, t => t.left);
    for (let i = first; i < this.tiles.length && this.tiles[i].left < width - x; i++) {
      const tile = this.tiles[i];
      if (tile.right > -x) yield { key: i * PHASES + phase, x: x + tile.left, y: Math.floor(tile.y) };
    }
  }

  private request(key: number) {
    const current = this.pending.get(key);
    if (current) return current;
    const task = this.source.read(key).then(ink => {
      this.pending.delete(key);
      this.bytes += inkBytes(ink);
      // 按笔画的实际字节数淘汰最久未用的缓存，不随曲长积累。
      for (const [old, data] of this.cache) {
        if (this.bytes <= CACHE_BYTES) break;
        this.cache.delete(old);
        this.bytes -= inkBytes(data);
      }
      this.cache.set(key, ink);
      return ink;
    }, (error: Error) => {
      this.pending.delete(key);
      this.failure = error;
      return error;
    });
    this.pending.set(key, task);
    return task;
  }

  // 预绘只提交实际要用的横向位置。队列已满时先交付前面的画面。
  prepare(scrollX: number, width: number) {
    for (const { key } of this.visible(scrollX, width)) {
      if (this.failure || this.pending.size >= MAX_PENDING) return false;
      if (!this.cache.has(key)) this.request(key);
    }
    return true;
  }

  async draw(frame: FrameBuffer, scrollX: number) {
    if (this.failure) throw this.failure;
    for (const { key, x, y } of this.visible(scrollX, frame.width)) {
      const ink = this.cache.get(key) ?? await this.request(key);
      if (ink instanceof Error) throw ink;
      this.cache.delete(key);
      this.cache.set(key, ink);
      frame.draw(ink, x, y);
    }
  }

  close() {
    return this.source.close?.();
  }
}
