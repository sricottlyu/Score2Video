import { loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import type { ScoreChunk } from '@core/video/sheet';
import { floorIndex } from '@core/floorIndex';

interface Tile {
  left: number;
  right: number;
  y: number;
  height: number;
  offset: number;
  content: string;
}

// 连音可能令整段落在同一个 SVG，按输出像素二次切片，防止绘制整条超宽位图。
function split(chunks: ScoreChunk[], scale: number, fontSize: number): Tile[] {
  const tiles: Tile[] = [];
  for (const part of chunks) {
    const { x, y, width, height, svg } = part;
    if (![x, y, width, height, scale, fontSize].every(Number.isFinite) ||
      x < 0 || y < 0 || width <= 0 || height <= 0 || scale <= 0 || fontSize <= 0 ||
      width * scale > 1e7 || height * scale > 8192 || !svg.startsWith('<svg ') || !svg.endsWith('</svg>') ||
      /<\s*(?:script|foreignObject|image|style)\b|\bhref\s*=|url\s*\(/i.test(svg)) {
      throw new Error('曲谱分片无效，请重新加载曲谱。');
    }

    // 保留 alphaTab 原生路径（含署名），给乐谱字形补上编辑器用的同一份 Bravura 字体。
    const content = svg.slice(svg.indexOf('>') + 1, -6)
      .replaceAll('class="at"', 'font-family="Bravura" font-size="' + fontSize + '"');
    const origin = Math.round(x * scale);
    const end = Math.round((x + width) * scale);
    const h = Math.max(1, Math.round(height * scale));
    const maxWidth = Math.min(2048, Math.floor(4194304 / h));
    for (let left = origin; left < end; left += maxWidth) {
      tiles.push({ left, right: Math.min(left + maxWidth, end), offset: left - origin,
        height: h, y: y * scale, content });
    }
  }
  return tiles.sort((a, b) => a.left - b.left);
}

export class ScoreTiles {
  private readonly tiles: Tile[];
  private readonly images = new Map<Tile, Image>();

  constructor(chunks: ScoreChunk[], private readonly scale: number, fontSize: number) {
    this.tiles = split(chunks, scale, fontSize);
    if (!this.tiles.length) throw new Error('请等待曲谱排版完成。');
  }

  private async rasterize(tile: Tile) {
    const { left, right, offset, height, content } = tile;
    const width = right - left;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
      '"><g transform="translate(' + -offset + ' 0) scale(' + this.scale + ')">' + content + '</g></svg>';
    return loadImage(Buffer.from(svg));
  }

  async draw(ctx: SKRSContext2D, scrollX: number, top: number) {
    const end = scrollX + ctx.canvas.width;
    for (const tile of this.images.keys()) {
      if (tile.left >= end || tile.right <= scrollX) this.images.delete(tile);
    }
    const first = floorIndex(this.tiles, scrollX, t => t.left);
    for (let i = first; i < this.tiles.length && this.tiles[i].left < end; i++) {
      const tile = this.tiles[i];
      if (tile.right <= scrollX) continue;
      let image = this.images.get(tile);
      if (!image) {
        image = await this.rasterize(tile);
        this.images.set(tile, image);
      }
      ctx.drawImage(image, tile.left - scrollX, top + tile.y);
    }
  }
}
