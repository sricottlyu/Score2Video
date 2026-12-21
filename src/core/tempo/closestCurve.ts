import type { BezierControlPoints as Curve } from './cubicBezier';
import { curveMean } from './curveEditing';

const unit = (n: number) => Math.max(0, Math.min(1, n));

// 在归一化小图中最小化两个手柄位移的平方和。略去常数后，面积为
// F = (2-x1)(1+y2) - (2-y1)(1+x2)。最小化 |P-P0|²/2 - kF 时，
// |k| < 1 保证严格凸。按 k 搜索到目标面积，则该点也就是等面积解中的最近点。
// 两组乘积互不耦合，每组解 u = u0 + k*v, v = v0 + k*u，触边时用边界值反算。
function pair(u: number, v: number, k: number) {
  const limit = (n: number) => Math.max(1, Math.min(2, n));
  const d = 1 - k * k;
  return [limit(u + k * limit((v + k * u) / d)), limit(v + k * limit((u + k * v) / d))];
}

function inBox(cp: Curve, k: number): Curve {
  const [p, q] = pair(2 - cp.x1, 1 + cp.y2, k);
  const [r, s] = pair(2 - cp.y1, 1 + cp.x2, -k);
  return { x1: 2 - p, y1: 2 - r, x2: s - 1, y2: q - 1 };
}

// 切分后的某一轴可能伸出单位方框。允许该轴在方框与原点对 (a,b) 的凸包内移动，
// 混合两条单调曲线仍单调。超出三角形时投影到最近的斜边，反向时翻转两端。
function projectAxis(a: number, b: number, u: number, v: number): number[] {
  if (b < 0 && a <= 1) {
    const [x, y] = projectAxis(1 - b, 1 - a, 1 - v, 1 - u);
    return [1 - y, 1 - x];
  }
  if (a <= 1 || u <= 1) return [unit(u), unit(v)];
  const fraction = (u - 1) / (a - 1);
  if (v >= fraction * b && v <= 1 - fraction * (1 - b)) return [u, v];
  const edge = v > b ? 1 : 0;
  const dx = a - 1, dy = b - edge;
  const t = unit(((u - 1) * dx + (v - edge) * dy) / (dx * dx + dy * dy));
  return [1 + dx * t, edge + dy * t];
}

// 只有外伸手柄才需交替投影两轴。每轮误差至多缩小到原来的 k²。
function withOverhang(cp: Curve, k: number): Curve {
  let { x1, x2, y1, y2 } = cp;
  for (let i = 0; i < 64; i++) {
    const first = y1, second = y2;
    [x1, x2] = projectAxis(cp.x1, cp.x2, cp.x1 - k * (1 + y2), cp.x2 - k * (2 - y1));
    [y1, y2] = projectAxis(cp.y1, cp.y2, cp.y1 + k * (1 + x2), cp.y2 + k * (2 - x1));
    if (Math.abs(first - y1) + Math.abs(second - y2) < 1e-14) break;
  }
  return { x1, y1, x2, y2 };
}

// 调用方先把速度限制到可实现区间。单位方框内的两个极端面积是 0.05 和 0.95。
export function closestCurve(cp: Curve, target: number): Curve {
  const initial = curveMean(cp);
  if (Math.abs(initial - target) < 1e-15) return cp;
  const solve = cp.x1 > 1 || cp.x2 < 0 || cp.y1 > 1 || cp.y2 < 0 ? withOverhang : inBox;
  const up = target > initial;
  const x = up ? 0 : 1;
  let near = cp, far = { x1: x, y1: 1 - x, x2: x, y2: 1 - x };
  let lo = 0, hi = 1;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    const point = solve(cp, up ? mid : -mid);
    const error = curveMean(point) - target;
    if (Math.abs(error) < 1e-15) return point;
    if ((error < 0) === up) { lo = mid; near = point; }
    else { hi = mid; far = point; }
  }
  // 外伸手柄接近极限时可能先碰到迭代上限。沿已包围目标的两条合法曲线收敛到指定面积。
  if (Math.abs(curveMean(near) - target) < 1e-14) return near;
  for (let i = 0; i < 50; i++) {
    const point = {
      x1: (near.x1 + far.x1) / 2, x2: (near.x2 + far.x2) / 2,
      y1: (near.y1 + far.y1) / 2, y2: (near.y2 + far.y2) / 2
    };
    if ((curveMean(point) < target) === up) near = point;
    else far = point;
  }
  return far;
}
