import { withOpacity } from './appearance';
import type { VideoFrame, VideoScene } from './frame';

// 浏览器 Canvas 和原生 Skia 画布共用的绘制子集。绘图单位始终是输出像素。
interface Painter {
  fillStyle: unknown;
  font: string;
  textBaseline: string;
  fillRect(x: number, y: number, width: number, height: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  roundRect(x: number, y: number, w: number, h: number, radius: number): void;
  arc(x: number, y: number, r: number, from: number, to: number): void;
  fill(): void;
  measureText(text: string): { width: number };
  fillText(text: string, x: number, y: number, maxWidth: number): void;
}

export function backdrop(scene: VideoScene) {
  const { visual, layout } = scene;
  if (visual.videoMode === 'fullscreen') return { color: visual.backgroundColor, top: 0, height: layout.height };
  return { color: withOpacity(visual.backdropCardColor, visual.overlayBackdropOpacity), top: layout.stripTop, height: layout.stripHeight };
}

function pill(ctx: Painter, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = 'rgba(17, 19, 24, 0.82)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(h / 4, w / 2));
  ctx.fill();
}

export function drawBadges(ctx: Painter, scene: VideoScene) {
  const { visual: { canvas }, sheet, layout: l } = scene;
  const size = Math.min(canvas.badgeSize * l.unit, (l.bottom - l.top) / Math.max(1, sheet.badges.length) * .52);
  const h = size * 1.75;
  ctx.font = '600 ' + size + 'px "Microsoft YaHei UI", "Segoe UI", sans-serif';
  ctx.textBaseline = 'middle';
  for (const { shortName, yCenter } of sheet.badges) {
    const w = Math.min(l.width * .3, ctx.measureText(shortName).width + size * 1.2);
    const x = canvas.badgeSide === 'left' ? size * .6 : l.width - w - size * .6;
    const y = Math.min(l.bottom - h, Math.max(l.top, l.y + yCenter * l.scale - h / 2));
    pill(ctx, x, y, w, h);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(shortName, x + size * .6, y + h / 2, Math.max(1, w - size * 1.2));
  }
}

export function drawMeter(ctx: Painter, scene: VideoScene, meter: NonNullable<VideoFrame['meter']>) {
  const { layout: l } = scene;
  const n = meter.totalBeats;
  const u = Math.min(l.meterHeight / 48, l.width / (104 + n * 24));
  const w = (84 + n * 24) * u;
  const h = 36 * u;
  const x = (l.width - w) / 2;
  const y = l.meterTop + (l.meterHeight - h) / 2;
  pill(ctx, x, y, w, h);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 ' + 16 * u + 'px "Microsoft YaHei UI", "Segoe UI", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(meter.isPreRoll ? '预备拍' : '节拍', x + 12 * u, y + h / 2, 52 * u);
  for (let i = 0; i < n; i++) {
    const active = i === meter.activeBeatIdx;
    ctx.fillStyle = active ? i === 0 ? '#f59e0b' : '#38bdf8' : '#526177';
    ctx.beginPath();
    ctx.arc(x + (78 + i * 24) * u, y + h / 2, (active ? 9 : 6) * u, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function cursorShape(scene: VideoScene) {
  const { layout: l, visual } = scene;
  const h = l.bottom - l.top;
  const thickness = visual.canvas.cursorWidth * l.unit;
  const arrow = Math.min(9 * l.unit, h * .08);
  const top = Math.max(l.y, l.top - arrow / 2);
  return { thickness, arrow, top, h };
}

export function drawCursor(ctx: Painter, scene: VideoScene, cursor: number) {
  const { thickness, arrow, top, h } = cursorShape(scene);
  ctx.fillStyle = scene.visual.cursorColor;
  ctx.fillRect(cursor - thickness / 2, scene.layout.top, thickness, h);
  ctx.beginPath();
  ctx.moveTo(cursor - arrow, top);
  ctx.lineTo(cursor + arrow, top);
  ctx.lineTo(cursor, top + arrow * 1.4);
  ctx.fill();
}

export function drawOverlay(ctx: Painter, scene: VideoScene, frame: VideoFrame) {
  drawCursor(ctx, scene, frame.cursor);
  if (scene.visual.showPinnedTrackBadges) drawBadges(ctx, scene);
  if (frame.meter) drawMeter(ctx, scene, frame.meter);
}
