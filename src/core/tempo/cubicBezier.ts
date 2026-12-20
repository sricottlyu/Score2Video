// 一维单调三次贝塞尔缓动函数：用于计算渐快 / 渐慢曲线的归一化过渡进度

export interface BezierControlPoints {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type BezierPresetName = 'linear' | 'easeBoth' | 'easeMiddle' | 'easeIn' | 'easeOut';

// 前三种预设的平均进度都是 1/2。保留缓入、缓出供已有的非对称区间使用。
export const BEZIER_PRESETS: Record<BezierPresetName, BezierControlPoints> = {
  // 对角线上等分，保持严格线性，同时让手柄和端点可分别命中。
  linear: { x1: 1 / 3, y1: 1 / 3, x2: 2 / 3, y2: 2 / 3 },
  easeBoth: { x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
  easeMiddle: { x1: 0, y1: 0.42, x2: 1, y2: 0.58 },
  easeIn: { x1: 0.42, y1: 0, x2: 1, y2: 1 },
  easeOut: { x1: 0, y1: 0, x2: 0.58, y2: 1 }
};

// 普通编辑把手柄限制在单位方框内。分割交叉手柄后，子曲线的手柄可能
// 超出方框，曲线本身仍单调。保留这种合法形状，避免加点或读档改变节奏。
export function clampBezierControlPoints(
  cp: BezierControlPoints, bounds: BezierControlPoints = BEZIER_PRESETS.linear
): BezierControlPoints {
  const unit = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0.5));
  function axis(first: number, second: number, maxFirst: number, minSecond: number) {
    const a = Math.min(first, Math.max(1, maxFirst));
    const b = Math.max(second, Math.min(0, minSecond));
    // 导数除以 3 是 a(1-t)² + 2(b-a)t(1-t) + (1-b)t²，检查它在整段非负。
    if (a >= 0 && a <= 4 / 3 + 1e-12 && b <= 1 && b >= -1 / 3 - 1e-12 &&
        a - b <= Math.sqrt(a * (1 - b)) + 1e-12) return [a, b];
    return [unit(first), unit(second)];
  }
  const [x1, x2] = axis(cp.x1, cp.x2, bounds.x1, bounds.x2);
  const [y1, y2] = axis(cp.y1, cp.y2, bounds.y1, bounds.y2);
  return { x1, y1, x2, y2 };
}

export function sampleBezierAxis(tau: number, p1: number, p2: number): number {
  // 三次贝塞尔标准多项式，其中 P0 = 0，P3 = 1
  const inv = 1 - tau;
  return 3 * inv * inv * tau * p1 + 3 * inv * tau * tau * p2 + tau * tau * tau;
}

export function sampleBezierDerivative(tau: number, p1: number, p2: number): number {
  const inv = 1 - tau;
  return 3 * inv * inv * p1 + 6 * inv * tau * (p2 - p1) + 3 * tau * tau * (1 - p2);
}

// 求曲线参数，再从同一参数计算纵坐标、时间或分割点。
export function bezierParameter(u: number, cp: BezierControlPoints): number {
  if (u <= 0 || u >= 1) return Math.min(1, Math.max(0, u));
  let lo = 0;
  let hi = 1;
  let t = u;
  for (let i = 0; i < 48; i++) {
    const err = sampleBezierAxis(t, cp.x1, cp.x2) - u;
    if (err === 0) return t;
    if (err < 0) lo = t;
    else hi = t;
    const next = t - err / sampleBezierDerivative(t, cp.x1, cp.x2);
    if (Math.abs(t - next) < 1e-13) return t;
    t = next > lo && next < hi ? next : (lo + hi) / 2;
  }
  return t;
}

export function evaluateCubicBezierEasing(u: number, cp: BezierControlPoints): number {
  return sampleBezierAxis(bezierParameter(u, cp), cp.y1, cp.y2);
}

// de Casteljau 分割后各自归一化，插入关键帧不会把缓入曲线重新从头播放。
export function splitBezier(cp: BezierControlPoints, u: number): [BezierControlPoints, BezierControlPoints] {
  const t = bezierParameter(u, cp);
  const lerp = (a: number, b: number) => a + t * (b - a);
  function splitAxis(a: number, b: number) {
    const p = lerp(0, a);
    const q = lerp(a, b);
    const r = lerp(b, 1);
    const l = lerp(p, q);
    const h = lerp(q, r);
    const v = lerp(l, h);
    return [v ? p / v : 0, v ? l / v : 1,
      v < 1 ? (h - v) / (1 - v) : 0, v < 1 ? (r - v) / (1 - v) : 1];
  }
  const x = splitAxis(cp.x1, cp.x2);
  const y = splitAxis(cp.y1, cp.y2);
  return [0, 2].map(i => ({
    x1: x[i], y1: y[i], x2: x[i + 1], y2: y[i + 1]
  })) as [BezierControlPoints, BezierControlPoints];
}
