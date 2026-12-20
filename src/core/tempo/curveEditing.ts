import { BEZIER_PRESETS, clampBezierControlPoints, type BezierControlPoints, type BezierPresetName } from './cubicBezier';

// 对三次贝塞尔的 y(t) x'(t) 在 [0,1] 上积分。固定两端 BPM 时，保持这个面积即保持时长。
function areaOffset({ x1, y1, x2, y2 }: BezierControlPoints) {
  return (1 + x2) * (y1 - x1) + (2 - x1) * (y2 - x2);
}

export function curveMean(cp: BezierControlPoints) {
  return 0.5 + 0.15 * areaOffset(cp);
}

export function freeEndWeight(cp: BezierControlPoints, fixed: 'left' | 'right') {
  return fixed === 'left' ? curveMean(cp) : 1 - curveMean(cp);
}

// 小图的纵轴随端点一起缩放，时间轴的纵轴则是实际 BPM。单侧固定时，
// 手柄距固定端的高度 = 归一化距离 × 原权重 / 新权重。新权重对 y 是一次函数。
export function timelineHandleTarget(
  cp: BezierControlPoints, point: 1 | 2, dx: number, dy: number, fixed?: 'left' | 'right'
): BezierControlPoints {
  if (!dx && !dy) return cp;
  const x = point === 1 ? 'x1' : 'x2', y = point === 1 ? 'y1' : 'y2';
  if (!fixed) return { ...cp, [x]: cp[x] + dx, [y]: cp[y] + dy };
  const moved = freeHandle(cp, point, cp[x] + dx, cp[y]);
  const anchor = fixed === 'left' ? 0 : 1;
  const distance = cp[y] + dy - anchor;
  const weightAt = (value: number) => freeEndWeight({ ...moved, [y]: value }, fixed);
  const slope = weightAt(1) - weightAt(0);
  const denominator = freeEndWeight(cp, fixed) - distance * slope;
  const target = denominator > 0 ? anchor + distance * weightAt(anchor) / denominator : Math.sign(distance) * 2;
  return freeHandle(cp, point, moved[x], target);
}

export function matchesDuration(cp: BezierControlPoints, preset: BezierPresetName) {
  return Math.abs(curveMean(cp) - curveMean(BEZIER_PRESETS[preset])) < 1e-12;
}

// 两个编辑视图都提交从按下时起算的控制点。固定两端时联动另一柄，
// 固定一端时另一柄不动，允许的面积由可调端的速度范围决定。
export function constrainCurve(
  original: BezierControlPoints, requested: BezierControlPoints, range?: { min: number; max: number }
) {
  const { x1, y1, x2, y2 } = requested;
  const first = x2 === original.x2 && y2 === original.y2;
  const second = x1 === original.x1 && y1 === original.y1;
  if (first && second) return original;
  if (!first && !second) {
    const cp = clampBezierControlPoints(requested, original);
    const mean = curveMean(cp);
    const allowed = range ? mean >= range.min - 1e-12 && mean <= range.max + 1e-12 :
      Math.abs(mean - curveMean(original)) < 1e-12;
    return allowed ? cp : null;
  }
  if (!range) return first ? moveCurveHandle(original, 1, x1, y1) : moveCurveHandle(original, 2, x2, y2);

  const point = first ? 1 : 2;
  const target = freeHandle(original, point, first ? x1 : x2, first ? y1 : y2);
  const mean = curveMean(target);
  if (mean >= range.min && mean <= range.max) return target;
  // 只有一个手柄在动时，面积沿拖动方向线性变化。精确停在速度边界，不能只截断 BPM。
  const before = curveMean(original);
  if (mean === before) return original;
  const t = ((mean < range.min ? range.min : range.max) - before) / (mean - before);
  if (t <= 0) return original;
  const x = first ? 'x1' : 'x2', y = first ? 'y1' : 'y2';
  return {
    ...original, [x]: original[x] + t * (target[x] - original[x]), [y]: original[y] + t * (target[y] - original[y])
  };
}

// 从按拍曲线显式转为按秒曲线时，向可用的极限形状收拢，保留原平均速度。
// 超出单位方框能表示的面积范围时不能强行转换。
export function fitLegacyCurve(original: BezierControlPoints, target: number) {
  if (Math.abs(curveMean(original) - target) < 1e-12) return original;
  if (target < 0.05 || target > 0.95) return null;
  const cp = clampBezierControlPoints(original);
  const x = curveMean(cp) < target ? 0 : 1;
  const mix = (t: number) => ({
    x1: cp.x1 + t * (x - cp.x1), y1: cp.y1 + t * (1 - x - cp.y1),
    x2: cp.x2 + t * (x - cp.x2), y2: cp.y2 + t * (1 - x - cp.y2)
  });
  let lo = 0, hi = 1;
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    if ((curveMean(mix(mid)) < target) === (x === 0)) lo = mid;
    else hi = mid;
  }
  return mix(hi);
}

function reverse(cp: BezierControlPoints) {
  return { x1: 1 - cp.x2, y1: 1 - cp.y2, x2: 1 - cp.x1, y2: 1 - cp.y1 };
}

// 正常手柄在单位方框内。切分得到的外伸手柄允许保留，范围由该轴导数非负给出。
function oppositeBounds(first: number, second: number) {
  if (first <= 1 && second >= 0) return [0, 1];
  const d = Math.sqrt(Math.max(0, first * (4 - 3 * first)));
  return [Math.max(Math.min(0, second), (first - d) / 2), first <= 1 ? 1 : (first + d) / 2];
}

// 对切分后可能外伸的手柄，仅限制主动手柄，保持另一柄的归一化位置。
function freeHandle(cp: BezierControlPoints, point: 1 | 2, x: number, y: number) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return cp;
  function limit(value: number, first: number, second: number) {
    const [lo, hi] = point === 1 ? oppositeBounds(1 - second, 1 - first) : oppositeBounds(first, second);
    return point === 1 ? Math.max(1 - hi, Math.min(1 - lo, value)) : Math.max(lo, Math.min(hi, value));
  }
  const px = limit(x, cp.x1, cp.x2), py = limit(y, cp.y1, cp.y2);
  if (point === 1 ? px === cp.x1 && py === cp.y1 : px === cp.x2 && py === cp.y2) return cp;
  return point === 1 ? { ...cp, x1: px, y1: py } : { ...cp, x2: px, y2: py };
}

export function moveCurveHandle(
  original: BezierControlPoints, point: 1 | 2, x: number, y: number
): BezierControlPoints {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return original;
  // 反向拖动等价于把两轴同时翻转。只求解主动手柄是第一个的情形。
  const cp = point === 1 ? original : reverse(original);
  const dx = Math.max(0, Math.min(point === 1 ? x : 1 - x, Math.max(1, cp.x1))) - cp.x1;
  const dy = Math.max(0, Math.min(point === 1 ? y : 1 - y, Math.max(1, cp.y1))) - cp.y1;
  if (!dx && !dy) return original;
  const offset = areaOffset(cp);

  function solve(progress: number) {
    const x1 = cp.x1 + dx * progress;
    const y1 = cp.y1 + dy * progress;
    const [xmin, xmax] = oppositeBounds(x1, cp.x2);
    const [ymin, ymax] = oppositeBounds(y1, cp.y2);
    // 给定第一手柄后，等面积条件是一条直线 a*y2 - b*x2 = c。
    // 将第二手柄投影到直线与合法范围的交集，尽量少移动它。
    const a = 2 - x1, b = 2 - y1, c = offset + x1 - y1;
    const lo = Math.max(xmin, (a * ymin - c) / b);
    const hi = Math.min(xmax, (a * ymax - c) / b);
    if (lo > hi + 1e-14) return null;
    const projection = cp.x2 + b * (a * cp.y2 - b * cp.x2 - c) / (a * a + b * b);
    const x2 = Math.max(xmin, Math.min(xmax, Math.max(lo, Math.min(hi, projection))));
    const y2 = Math.max(ymin, Math.min(ymax, (b * x2 + c) / a));
    return { x1, y1, x2, y2 };
  }

  let result = solve(1);
  if (!result) {
    // 只有触及补偿边界才沿本次拖动方向回退，不能单独截断另一端而改变面积。
    let lo = 0, hi = 1;
    for (let i = 0; i < 44; i++) {
      const mid = (lo + hi) / 2;
      const candidate = solve(mid);
      if (candidate) {
        lo = mid;
        result = candidate;
      } else hi = mid;
    }
    if (!result || lo < 1e-12) return original;
  }
  return point === 1 ? result : reverse(result);
}
