import { createCanvas } from '@napi-rs/canvas';
import type { ExportProfile } from '@core/video/exportProfile';
import type { VideoFrame, VideoScene } from '@core/video/frame';
import { backdrop, cursorShape, drawBadges, drawCursor, drawMeter } from '@core/video/overlays';
import { captureInk, FrameBuffer, pixelsOf, type Ink } from './pixels';
import type { RasterFactory } from './raster';
import { ScoreTiles } from './scoreTiles';

// 底卡和高亮都是矩形。只有上下沿处的行会改变颜色，完整保留这些行的亚像素覆盖率，
// 相同的连续行只让原生画布画一次，再整行复制。横向裁切由画布处理。
function paperLayer(scene: VideoScene) {
  const { width, height, top, bottom } = scene.layout;
  const bg = backdrop(scene);
  const edges = [bg.top, bg.top + bg.height, top, bottom].map(y => Math.max(0, Math.min(height, y)));
  const rows = [...new Set([0, height, ...edges.flatMap(y => [Math.floor(y), Math.ceil(y)])])]
    .sort((a, b) => a - b);
  const sampleY = (y: number) => rows.indexOf(Math.floor(y)) + y - Math.floor(y);
  const [paperTop, paperBottom, barTop, barBottom] = edges.map(sampleY);
  const sample = createCanvas(width, rows.length - 1);
  const ctx = sample.getContext('2d');
  return ({ pixels }: FrameBuffer, bar: VideoFrame['highlight']) => {
    ctx.clearRect(0, 0, width, sample.height);
    ctx.fillStyle = bg.color;
    ctx.fillRect(0, paperTop, width, paperBottom - paperTop);
    if (bar) {
      ctx.fillStyle = scene.visual.highlightColor;
      ctx.fillRect(bar.x, barTop, bar.width, barBottom - barTop);
    }
    const colors = pixelsOf(sample);
    for (let i = 0; i < rows.length - 1; i++) {
      const line = colors.subarray(i * width, (i + 1) * width);
      for (let y = rows[i]; y < rows[i + 1]; y++) pixels.set(line, y * width);
    }
  };
}

function pinnedBadges(scene: VideoScene) {
  if (!scene.visual.showPinnedTrackBadges || !scene.sheet.badges.length) return;
  const canvas = createCanvas(scene.layout.width, scene.layout.height);
  drawBadges(canvas.getContext('2d'), scene);
  return captureInk(canvas);
}

function overlayLayer(scene: VideoScene) {
  const { width, height, meterTop, meterHeight } = scene.layout;
  const badges = pinnedBadges(scene);
  const { thickness, arrow } = cursorShape(scene);
  const radius = Math.ceil(Math.max(thickness / 2, arrow)) + 1;
  const needle = createCanvas(2 * radius + 1, height);
  const meterY = Math.floor(meterTop);
  const lights = createCanvas(width, Math.ceil(meterHeight) + 1);
  lights.getContext('2d').translate(0, -meterY);
  let lastCursor: number | undefined;
  let cursorInk: Ink;
  let lastMeter: VideoFrame['meter'] = null;
  let meterInk: Ink;

  return (target: FrameBuffer, { cursor, meter }: VideoFrame) => {
    // 游标固定、谱面滚动时直接复用。首尾移动只需绘制一条窄带。
    const x = Math.floor(cursor) - radius;
    if (lastCursor !== cursor) {
      const ctx = needle.getContext('2d');
      ctx.clearRect(0, 0, needle.width, height);
      drawCursor(ctx, scene, cursor - x);
      cursorInk = captureInk(needle);
      lastCursor = cursor;
    }
    target.draw(cursorInk, x, 0);
    if (badges) target.draw(badges, 0, 0);
    if (!meter) return;
    if (meter.isPreRoll !== lastMeter?.isPreRoll || meter.totalBeats !== lastMeter.totalBeats ||
        meter.activeBeatIdx !== lastMeter.activeBeatIdx) {
      const ctx = lights.getContext('2d');
      ctx.clearRect(0, meterY, width, lights.height);
      drawMeter(ctx, scene, meter);
      meterInk = captureInk(lights);
      lastMeter = meter;
    }
    target.draw(meterInk, 0, meterY);
  };
}

export class FramePainter {
  private readonly paper;
  private readonly tiles;
  private readonly overlay;
  private readonly buffers: FrameBuffer[];
  private next = 0;

  constructor(private readonly scene: VideoScene, open?: RasterFactory) {
    const { sheet, layout: l } = scene;
    this.paper = paperLayer(scene);
    this.overlay = overlayLayer(scene);
    this.buffers = [new FrameBuffer(l.width, l.height), new FrameBuffer(l.width, l.height)];
    this.tiles = new ScoreTiles(sheet.chunks, l.scale, sheet.fontSize, l.y, open);
  }

  async *sequence({ start, frames, fps }: Pick<ExportProfile, 'start' | 'frames' | 'fps'>, signal: AbortSignal) {
    const { width, height } = this.scene.layout;
    // 提前计算一小段时间与坐标，不提前合成整帧。高分辨率的笔画更占内存，缩短预取窗口。
    const ahead = Math.min(720, Math.ceil(720 * 1920 * 1080 / (width * height)));
    const planned: VideoFrame[] = [];
    let next = 0;
    try {
      while (next < frames || planned.length) {
        signal.throwIfAborted();
        while (next < frames && planned.length < ahead) {
          const frame = this.scene.at(start + next++ / fps);
          planned.push(frame);
          if (!this.tiles.prepare(frame.shift, width)) break;
        }
        yield await this.paint(planned.shift()!);
      }
    } finally {
      await this.tiles.close();
    }
  }

  // 写入方最多提前取一帧。始终按底色与高亮、曲谱、前景的次序合成。
  async paint(frame: VideoFrame) {
    const target = this.buffers[this.next];
    this.next = 1 - this.next;
    this.paper(target, frame.highlight);
    await this.tiles.draw(target, frame.shift);
    this.overlay(target, frame);
    return target.bytes(this.scene.visual.videoMode === 'overlayStrip');
  }
}
