// 一维单调三次贝塞尔缓动函数：用于计算渐快 / 渐慢曲线的归一化过渡进度

export interface BezierControlPoints {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export type BezierPresetName = 'linear' | 'easeIn' | 'easeOut';

// 三种内置连续变速预设曲线控制点
export const BEZIER_PRESETS: Record<BezierPresetName, BezierControlPoints> = {
  linear: { x1: 0, y1: 0, x2: 1, y2: 1 },
  easeIn: { x1: 0.42, y1: 0, x2: 1, y2: 1 },
  easeOut: { x1: 0, y1: 0, x2: 0.58, y2: 1 }
};

/**
 * 钳位贝塞尔控制点：严格约束 x1, x2 在 [0, 1] 内以保证 x(τ) 单调递增无回折
 */
export function clampBezierControlPoints(cp: BezierControlPoints): BezierControlPoints {
  const clampX = (v: number): number => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0.5));
  const clampY = (v: number): number => Math.min(1.5, Math.max(-0.5, Number.isFinite(v) ? v : 0.5));
  return {
    x1: clampX(cp.x1),
    y1: clampY(cp.y1),
    x2: clampX(cp.x2),
    y2: clampY(cp.y2)
  };
}

function sampleBezierAxis(tau: number, p1: number, p2: number): number {
  // 三次贝塞尔标准多项式，其中 P0 = 0，P3 = 1
  const inv = 1 - tau;
  return 3 * inv * inv * tau * p1 + 3 * inv * tau * tau * p2 + tau * tau * tau;
}

function sampleBezierDerivative(tau: number, p1: number, p2: number): number {
  const inv = 1 - tau;
  return 3 * inv * inv * p1 + 6 * inv * tau * (p2 - p1) + 3 * tau * tau * (1 - p2);
}

/**
 * 根据横向进度 u ∈ [0, 1] 求解对应的纵向缓动输出 E(u)
 * 采用牛顿迭代结合二分法兜底，确保全局高精度收敛
 */
export function evaluateCubicBezierEasing(u: number, rawCp: BezierControlPoints): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;

  const cp = clampBezierControlPoints(rawCp);
  if (cp.x1 === cp.y1 && cp.x2 === cp.y2) {
    return u;
  }

  // 牛顿法初值直接取 u
  let tau = u;
  for (let i = 0; i < 8; i++) {
    const err = sampleBezierAxis(tau, cp.x1, cp.x2) - u;
    if (Math.abs(err) < 1e-7) {
      return sampleBezierAxis(tau, cp.y1, cp.y2);
    }
    const deriv = sampleBezierDerivative(tau, cp.x1, cp.x2);
    if (Math.abs(deriv) < 1e-6) {
      break;
    }
    tau = Math.min(1, Math.max(0, tau - err / deriv));
  }

  // 若局部导数平缓，回退至严格区间二分查找
  let lo = 0;
  let hi = 1;
  tau = u;
  for (let i = 0; i < 32; i++) {
    const xVal = sampleBezierAxis(tau, cp.x1, cp.x2);
    const err = xVal - u;
    if (Math.abs(err) < 1e-7) {
      break;
    }
    if (err < 0) {
      lo = tau;
    } else {
      hi = tau;
    }
    tau = 0.5 * (lo + hi);
  }

  return sampleBezierAxis(tau, cp.y1, cp.y2);
}
