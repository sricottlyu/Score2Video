import { BEZIER_PRESETS, clampBezierControlPoints, type BezierControlPoints, type BezierPresetName } from './cubicBezier';

// 对三次贝塞尔的 y(t) x'(t) 在 [0,1] 上积分。固定两端 BPM 时，保持这个面积即保持时长。
function areaOffset({ x1, y1, x2, y2 }: BezierControlPoints) {
  return (1 + x2) * (y1 - x1) + (2 - x1) * (y2 - x2);
}

export function curveMean(cp: BezierControlPoints) {
  return 0.5 + 0.15 * areaOffset(cp);
}

export function matchesDuration(cp: BezierControlPoints, preset: BezierPresetName) {
  return Math.abs(curveMean(cp) - curveMean(BEZIER_PRESETS[preset])) < 1e-12;
}

// 两个编辑视图都提交从按下时起算的目标控制点。单柄交互由另一端补偿，
// 一次替换两柄只接受已经等面积的曲线。
export function constrainCurve(original: BezierControlPoints, requested: BezierControlPoints) {
  const { x1, y1, x2, y2 } = requested;
  if (x2 === original.x2 && y2 === original.y2) return moveCurveHandle(original, 1, x1, y1);
  if (x1 === original.x1 && y1 === original.y1) return moveCurveHandle(original, 2, x2, y2);
  const cp = clampBezierControlPoints(requested, original);
  return Math.abs(curveMean(cp) - curveMean(original)) < 1e-12 ? cp : null;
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
