import type { TempoMapEngine } from '@core/tempo/tempoMap';
import { curvePoints, isDiagonal, isUniform, sameSpeed, MIN_BPM, MAX_BPM, type SpeedSide, type TempoKeyframe } from '@core/tempo/tempoSegment';
import type { BezierControlPoints } from '@core/tempo/cubicBezier';

// 绘图和拖动共用纵轴比例。拖动中不按十位跳动刻度，超出原范围时才扩展。
export function tempoAxis(
  frames: TempoKeyframe[], top: number, height: number, held?: { min: number; max: number } | null
) {
  let low = frames[0]?.rightBpm ?? 120;
  let high = low;
  for (const k of frames) {
    low = Math.min(low, k.leftBpm ?? Infinity, k.rightBpm ?? Infinity);
    high = Math.max(high, k.leftBpm ?? 0, k.rightBpm ?? 0);
  }
  const min = held ? Math.min(held.min, low) : Math.max(MIN_BPM, Math.floor((low - 25) / 10) * 10);
  const max = held ? Math.max(held.max, high)
    : Math.min(MAX_BPM, Math.max(min + 40, Math.ceil((high + 30) / 10) * 10));
  const pad = 14;
  const perPixel = (max - min) / Math.max(12, height - 2 * pad);
  const yAt = (bpm: number) => top + pad + (max - bpm) / perPixel;
  return { min, max, perPixel, yAt };
}

// 长段的毫秒级对轨可能只改变千分之几 BPM。保留真实速度，仅在读数相撞时补小数位。
export function segmentBpmLabels(start: number, end: number): [string, string] {
  let digits = 2;
  if (!sameSpeed(start, end)) {
    while (digits < 8 && start.toFixed(digits) === end.toFixed(digits)) digits++;
  }
  return [String(Number(start.toFixed(digits))), String(Number(end.toFixed(digits)))];
}

interface Point { x: number; y: number }
interface Marker extends Point {
  id: string;
  side: SpeedSide;
  bpm: number;
  label: string;
  uniform: boolean;
}

export interface Handle extends Point {
  id: string;
  point: 1 | 2;
  cp: BezierControlPoints;
  width: number;
  height: number;
}

interface Line { from: Point; to: Point; id: string }
export interface TempoLane {
  markers: Marker[];
  handles: Handle[];
  lines: Line[];
}
export type TempoHit =
  | { kind: 'marker'; marker: Marker; overlap: boolean }
  | { kind: 'handle'; handle: Handle }
  | { kind: 'curve'; id: string };

// 同一份可见几何供离屏绘图与鼠标命中使用，垂直跳变属于前段。
export function drawTempoLane(
  ctx: CanvasRenderingContext2D, frames: TempoKeyframe[], engine: TempoMapEngine,
  view: { width: number; pxPerSec: number; viewStartSec: number; bottom: number; yAt: (bpm: number) => number },
  selected: string | null, side: SpeedSide
): TempoLane {
  const { width, pxPerSec, viewStartSec, bottom, yAt } = view;
  const markers: Marker[] = [];
  const handles: Handle[] = [];
  const lines: Line[] = [];
  const xAt = (beat: number) => (engine.beatToTimeSec(beat) - viewStartSec) * pxPerSec;
  const selectedIndex = frames.findIndex(f => f.id === selected);
  const active = side === 'left' ? selectedIndex - 1 : selectedIndex;

  ctx.save();
  function line(from: Point, to: Point, id: string) {
    ctx.lineTo(to.x, to.y);
    lines.push({ from, to, id });
  }
  for (let i = 0; i < frames.length - 1; i++) {
    const a = frames[i];
    const b = frames[i + 1];
    const x0 = xAt(a.beat);
    const x1 = xAt(b.beat);
    if (x1 < -16 || x0 > width + 16) continue;
    const y0 = yAt(a.rightBpm!);
    const y1 = yAt(b.leftBpm!);
    const uniform = isUniform(a, b);
    const [startLabel, endLabel] = segmentBpmLabels(a.rightBpm!, b.leftBpm!);
    markers.push({ x: x0 + 5, y: y0, id: a.id, side: 'right', bpm: a.rightBpm!, label: startLabel, uniform });
    markers.push({ x: x1 - 5, y: y1, id: b.id, side: 'left', bpm: b.leftBpm!, label: endLabel, uniform });

    const sample = (x: number) => yAt(engine.bpmAtTimeSec(viewStartSec + x / pxPerSec));
    const cp = curvePoints(a);
    const legacy = a.curveToNext?.legacyBeat;
    let prev = { x: Math.max(0, x0), y: x0 < 0 ? sample(0) : y0 };
    const start = prev.x;
    const end = Math.min(width, x1);
    ctx.beginPath();
    ctx.moveTo(start, prev.y);
    // 秒轴上的线性段只需一条线，绘图与命中共用相同端点。
    if (!uniform && (legacy || !isDiagonal(cp))) {
      for (let x = start + 2; x < end; x += 2) {
        const point = { x, y: sample(x) };
        line(prev, point, a.id);
        prev = point;
      }
    }
    const last = { x: end, y: x1 > width ? sample(end) : y1 };
    line(prev, last, a.id);
    if (b.rightBpm !== undefined && x1 <= width) line(last, { x: x1, y: yAt(b.rightBpm) }, a.id);
    ctx.strokeStyle = active === i ? '#38bdf8' : '#4589ef';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.lineTo(end, bottom);
    ctx.lineTo(start, bottom);
    ctx.closePath();
    ctx.fillStyle = active === i ? 'rgba(56,189,248,0.14)' : 'rgba(59,130,246,0.09)';
    ctx.fill();

    if (uniform || legacy || i !== active || x1 - x0 < 56) continue;
    for (const point of [1, 2] as const) {
      const x = x0 + cp[point === 1 ? 'x1' : 'x2'] * (x1 - x0);
      const y = y0 + cp[point === 1 ? 'y1' : 'y2'] * (y1 - y0);
      // 与节点重合的手柄通过属性栏编辑，避免遮挡三角形。
      if (Math.hypot(x - x0, y - y0) < 15 || Math.hypot(x - x1, y - y1) < 15) continue;
      handles.push({ x, y, point, id: a.id, cp, width: x1 - x0, height: y1 - y0 });
      ctx.beginPath();
      ctx.setLineDash([3, 3]);
      ctx.moveTo(point === 1 ? x0 : x1, point === 1 ? y0 : y1);
      ctx.lineTo(x, y);
      ctx.strokeStyle = '#678eaa';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = point === 1 ? '#38bdf8' : '#f59e0b';
      ctx.fill();
    }
  }

  ctx.font = '600 10px "Segoe UI", sans-serif';
  for (const marker of markers) {
    const { id, side: which, x, y, label: text } = marker;
    if (x < -10 || x > width + 10) continue;
    const sign = which === 'left' ? -1 : 1;
    const selectedSide = id === selected && which === side;
    ctx.globalAlpha = id === selected && !selectedSide ? 0.4 : 1;
    ctx.beginPath();
    ctx.moveTo(x + sign * 6, y);
    ctx.lineTo(x - sign * 3, y - 6);
    ctx.lineTo(x - sign * 3, y + 6);
    ctx.closePath();
    ctx.fillStyle = selectedSide ? '#38bdf8' : '#f1f5f9';
    ctx.strokeStyle = selectedSide ? '#ffffff' : '#2563eb';
    ctx.lineWidth = 1.3;
    ctx.fill();
    ctx.stroke();
    const label = sign === 1 ? x + 10 : x - 10 - ctx.measureText(text).width;
    ctx.fillStyle = selectedSide ? '#7dd3fc' : '#e2e8f0';
    ctx.fillText(text, label, y - 5);
  }
  ctx.restore();
  return { markers, handles, lines };
}

export function hitTempo(lane: TempoLane, x: number, y: number): TempoHit | null {
  const distance = (p: Point) => Math.hypot(p.x - x, p.y - y);
  const handle = lane.handles.find(p => distance(p) <= 8);
  if (handle) return { kind: 'handle', handle };
  const hits = lane.markers.filter(p => distance(p) <= 9).sort((a, b) => distance(a) - distance(b));
  if (hits.length) {
    const same = hits.filter(p => p.id === hits[0].id);
    return { kind: 'marker', marker: same.find(p => p.side === 'right') ?? hits[0], overlap: same.length > 1 };
  }
  let best = 8;
  let hit: TempoHit | null = null;
  for (const { from, to, id } of lane.lines) {
    if (x < from.x - 8 || x > to.x + 8) continue;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const u = Math.max(0, Math.min(1, ((x - from.x) * dx + (y - from.y) * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(x - from.x - u * dx, y - from.y - u * dy);
    if (d <= best) {
      hit = { kind: 'curve', id };
      best = d;
    }
  }
  return hit;
}
