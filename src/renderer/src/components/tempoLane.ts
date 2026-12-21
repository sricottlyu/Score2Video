import type { TempoMap } from '@core/tempo/tempoMap';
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
  fixed?: SpeedSide;
  width: number;
  height: number;
  movingDelta: (delta: number) => number;
}

interface CurvePath { id: string; start: number; end: number; path: Path2D }
export interface TempoLane {
  markers: Marker[];
  handles: Handle[];
  curveAt: (x: number, y: number) => string | undefined;
}
export type TempoHit =
  | { kind: 'marker'; marker: Marker; overlap: boolean }
  | { kind: 'handle'; handle: Handle }
  | { kind: 'curve'; id: string };

// 同一份可见几何供离屏绘图与鼠标命中使用，垂直跳变属于前段。
export function drawTempoLane(
  ctx: CanvasRenderingContext2D, frames: TempoKeyframe[], engine: TempoMap,
  view: { width: number; pxPerSec: number; viewStartSec: number; bottom: number; yAt: (bpm: number) => number },
  selected: string | null, side: SpeedSide
): TempoLane {
  const { width, pxPerSec, viewStartSec, bottom, yAt } = view;
  const markers: Marker[] = [];
  const handles: Handle[] = [];
  const curves: CurvePath[] = [];
  const xAt = (beat: number) => (engine.beatToTimeSec(beat) - viewStartSec) * pxPerSec;
  const selectedIndex = frames.findIndex(f => f.id === selected);
  const active = side === 'left' ? selectedIndex - 1 : selectedIndex;

  ctx.save();
  for (let i = 0; i < frames.length - 1; i++) {
    const a = frames[i];
    const b = frames[i + 1];
    const x0 = xAt(a.beat);
    const x1 = (engine.beatToTimeSec(b.beat, 'start') - viewStartSec) * pxPerSec;
    const t0 = engine.movingTimeAtBeat(a.beat);
    const movingWidth = (engine.movingTimeAtBeat(b.beat) - t0) * pxPerSec;
    const interrupted = x1 - x0 - movingWidth > 1e-6;
    if (x1 < -16 || x0 > width + 16) continue;
    const y0 = yAt(a.rightBpm!);
    const y1 = yAt(b.leftBpm!);
    const uniform = isUniform(a, b);
    const [startLabel, endLabel] = segmentBpmLabels(a.rightBpm!, b.leftBpm!);
    markers.push({ x: x0 + 5, y: y0, id: a.id, side: 'right', bpm: a.rightBpm!, label: startLabel, uniform });
    markers.push({ x: x1 - 5, y: y1, id: b.id, side: 'left', bpm: b.leftBpm!, label: endLabel, uniform });

    const cp = curvePoints(a);
    const legacy = a.curveToNext?.legacyBeat;
    const path = new Path2D();
    path.moveTo(x0, y0);
    if (!uniform && (legacy || interrupted)) {
      // 旧文件按拍插值，在秒轴上不能直接画原贝塞尔，只对可见部分采样。
      for (let x = Math.max(0, x0 + 2); x < x1 && x <= width; x += 2) {
        path.lineTo(x, yAt(engine.bpmAtTimeSec(viewStartSec + x / pxPerSec)));
      }
      path.lineTo(x1, y1);
    } else if (uniform || isDiagonal(cp)) {
      path.lineTo(x1, y1);
    } else {
      // 与小图同一组控制点，只对两个轴做缩放和平移。由画布裁切离屏部分。
      path.bezierCurveTo(
        x0 + cp.x1 * (x1 - x0), y0 + cp.y1 * (y1 - y0),
        x0 + cp.x2 * (x1 - x0), y0 + cp.y2 * (y1 - y0), x1, y1
      );
    }
    if (b.rightBpm !== undefined && !engine.holds.atBeat(b.beat)) path.lineTo(x1, yAt(b.rightBpm));
    curves.push({ id: a.id, start: x0, end: x1, path });
    ctx.strokeStyle = active === i ? '#38bdf8' : '#4589ef';
    ctx.lineWidth = 2;
    ctx.stroke(path);
    const area = new Path2D(path);
    area.lineTo(x1, bottom);
    area.lineTo(x0, bottom);
    area.closePath();
    ctx.fillStyle = active === i ? 'rgba(56,189,248,0.14)' : 'rgba(59,130,246,0.09)';
    ctx.fill(area);

    if (uniform || legacy || i !== active || x1 - x0 < 56) continue;
    for (const point of [1, 2] as const) {
      const dx = cp[point === 1 ? 'x1' : 'x2'] * movingWidth;
      let x = x0 + dx;
      if (interrupted) {
        for (const h of engine.holds.windows) {
          if (h.beat > a.beat && h.beat < b.beat && h.movingTime <= t0 + dx / pxPerSec) x += h.durationSec * pxPerSec;
        }
      }
      const y = y0 + cp[point === 1 ? 'y1' : 'y2'] * (y1 - y0);
      // 与节点重合的手柄通过属性栏编辑，避免遮挡三角形。
      if (Math.hypot(x - x0, y - y0) < 15 || Math.hypot(x - x1, y - y1) < 15) continue;
      const movingDelta = (delta: number) => interrupted
        ? (engine.holds.movingTime(viewStartSec + (x + delta) / pxPerSec) - t0) * pxPerSec - dx : delta;
      handles.push({ x, y, point, id: a.id, cp, fixed: a.curveToNext?.fixed, width: movingWidth, height: y1 - y0, movingDelta });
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
  return { markers, handles, curveAt: (x, y) => engine.holds.atTime(viewStartSec + x / pxPerSec) ? undefined : curveAt(ctx, curves, x, y) };
}

// 指针是 CSS 像素，命中时去掉画布的设备缩放。按容差从小到大找最近的可见路径。
function curveAt(ctx: CanvasRenderingContext2D, curves: CurvePath[], x: number, y: number) {
  const nearby = curves.filter(c => x >= c.start - 8 && x <= c.end + 8);
  if (!nearby.length) return;
  ctx.save();
  ctx.resetTransform();
  ctx.lineCap = 'round';
  try {
    for (const width of [4, 10, 16]) {
      ctx.lineWidth = width;
      const hit = nearby.find(c => ctx.isPointInStroke(c.path, x, y));
      if (hit) return hit.id;
    }
  } finally {
    ctx.restore();
  }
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
  const id = lane.curveAt(x, y);
  return id ? { kind: 'curve', id } : null;
}
