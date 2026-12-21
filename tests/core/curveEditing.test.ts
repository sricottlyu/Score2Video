import { describe, expect, it } from 'vitest';
import {
  BEZIER_PRESETS, clampBezierControlPoints, sampleBezierAxis, splitBezier, type BezierControlPoints
} from '@core/tempo/cubicBezier';
import { curveMean, moveCurveHandle, timelineHandleTarget } from '@core/tempo/curveEditing';
import { closestCurve } from '@core/tempo/closestCurve';

// 按小梯形独立核对面积，避免只验证求解器自己的公式。
function area(cp: BezierControlPoints) {
  let x = 0, y = 0, sum = 0;
  for (let i = 1; i <= 8192; i++) {
    const t = i / 8192;
    const nextX = sampleBezierAxis(t, cp.x1, cp.x2);
    const nextY = sampleBezierAxis(t, cp.y1, cp.y2);
    sum += (nextX - x) * (y + nextY) / 2;
    x = nextX;
    y = nextY;
  }
  return sum;
}

describe('固定两端速度和时长的手柄联动', () => {
  it('主动手柄跟随鼠标，另一端联动，两个方向均能改变段内节奏', () => {
    const cp = BEZIER_PRESETS.linear;
    const a = moveCurveHandle(cp, 1, 0.7, 0.1);
    expect(a.x1).toBeCloseTo(0.7, 12);
    expect(a.y1).toBeCloseTo(0.1, 12);
    expect(a.x2).toBeLessThan(cp.x2);
    expect(a.y2).toBeGreaterThan(cp.y2);
    const b = moveCurveHandle(cp, 2, 0.3, 0.9);
    expect(b.x2).toBeCloseTo(0.3, 12);
    expect(b.y2).toBeCloseTo(0.9, 12);
    expect(b.x1).toBeCloseTo(1 - a.x2, 12);
    expect(b.y1).toBeCloseTo(1 - a.y2, 12);
    for (const moved of [a, b]) expect(area(moved)).toBeCloseTo(0.5, 7);
    expect(moveCurveHandle(cp, 1, cp.x1, cp.y1)).toBe(cp);
  });

  const split = splitBezier({ x1: 0.25, y1: 1, x2: 0.75, y2: 0 }, 0.25);
  it.each([BEZIER_PRESETS.linear, BEZIER_PRESETS.easeIn, BEZIER_PRESETS.easeOut, ...split,
    { x1: 1, y1: 0, x2: 1, y2: 0 }, { x1: 0, y1: 1, x2: 0, y2: 1 }
  ])('预设、非对称、已切分和极端曲线到达边界后仍保持时长 %o', cp => {
    const original = { ...cp };
    expect(curveMean(cp)).toBeCloseTo(area(cp), 7);
    for (const point of [1, 2] as const) {
      for (const [x, y] of [[-1, 2], [1, 0], [0, 0], [1, 1], [0.71, 0.43]]) {
        const next = moveCurveHandle(cp, point, x, y);
        expect(clampBezierControlPoints(next, cp)).toEqual(next);
        expect(curveMean(next)).toBeCloseTo(curveMean(cp), 12);
        expect(area(next)).toBeCloseTo(area(cp), 7);
      }
    }
    expect(cp).toEqual(original);
  });

  it('非对称曲线连续交替调节一千次不漂移', () => {
    let cp = BEZIER_PRESETS.easeOut;
    const mean = curveMean(cp);
    for (let i = 0; i < 1000; i++) {
      cp = moveCurveHandle(cp, i % 2 ? 1 : 2, 0.5 + Math.cos(i), 0.5 + Math.sin(i * 1.7));
      expect(curveMean(cp)).toBeCloseTo(mean, 10);
    }
  });
});

describe('等时调速的曲线补偿', () => {
  const extreme = { x1: 1, y1: 0, x2: 1, y2: 0 };
  const [, split] = splitBezier({ x1: 0.25, y1: 1, x2: 0.75, y2: 0 }, 0.25);
  it.each([...Object.values(BEZIER_PRESETS), extreme, split, { x1: 1.2, y1: 0.5, x2: 0.8, y2: -0.2 }])(
    '各面积下保持单调，外伸控制点不跳变，原位返回原对象 %o', original => {
      const mean = curveMean(original);
      expect(closestCurve(original, mean)).toBe(original);
      for (const target of [0.05, 0.0501, 0.25, 0.47, 0.5, 0.61, 0.88, 0.9499, 0.95]) {
        const cp = closestCurve(original, target);
        expect(curveMean(cp)).toBeCloseTo(target, 12);
        expect(area(cp)).toBeCloseTo(target, 7);
        expect(clampBezierControlPoints(cp, original)).toEqual(cp);
      }
      const near = closestCurve(original, mean + (mean < 0.5 ? 1 : -1) * 1e-7);
      for (const k of Object.keys(original) as (keyof BezierControlPoints)[]) {
        expect(near[k]).toBeCloseTo(original[k], 5);
      }
    });

  it('四个坐标共同参与最小形变，在无边界处位移垂直于等面积曲面', () => {
    const source = BEZIER_PRESETS.linear;
    const cp = closestCurve(source, 0.6);
    const { x1, y1, x2, y2 } = cp;
    const scale = (source.x1 - x1) / (1 + y2);
    expect(scale).toBeGreaterThan(0);
    expect((y1 - source.y1) / (1 + x2)).toBeCloseTo(scale, 12);
    expect((source.x2 - x2) / (2 - y1)).toBeCloseTo(scale, 12);
    expect((y2 - source.y2) / (2 - x1)).toBeCloseTo(scale, 12);
  });

  it('手柄碰边后仍取最近解，连续扫过整个可行范围不会跳变', () => {
    for (const source of [extreme, BEZIER_PRESETS.easeIn, BEZIER_PRESETS.easeMiddle]) {
      let previous = closestCurve(source, 0.05);
      for (let i = 1; i < 450; i++) {
        const target = 0.05 + 0.002 * i;
        const cp = closestCurve(source, target);
        const { x1, y1, x2, y2 } = cp;
        const grad = { x1: -1 - y2, y1: 1 + x2, x2: y1 - 2, y2: 2 - x1 };
        const keys = Object.keys(grad) as (keyof BezierControlPoints)[];
        const free = keys.find(k => cp[k] > 1e-10 && cp[k] < 1 - 1e-10)!;
        const scale = (cp[free] - source[free]) / grad[free];
        for (const k of keys) {
          expect(cp[k]).toBeCloseTo(Math.max(0, Math.min(1, source[k] + scale * grad[k])), 10);
          expect(Math.abs(cp[k] - previous[k])).toBeLessThan(0.02);
        }
        previous = cp;
      }
    }
  });
});

describe('单侧模式的时间轴拖动', () => {
  it.each(['left', 'right'] as const)('固定 %s，另一端变速时手柄在速度轴上跟随指针', fixed => {
    const cp = BEZIER_PRESETS.linear;
    const weight = (c: BezierControlPoints) => fixed === 'left' ? curveMean(c) : 1 - curveMean(c);
    const anchor = fixed === 'left' ? 0 : 1;
    for (const point of [1, 2] as const) {
      const x = point === 1 ? 'x1' : 'x2', y = point === 1 ? 'y1' : 'y2';
      for (const dy of [-0.07, 0, 0.08]) {
        const target = timelineHandleTarget(cp, point, 0.06, dy, fixed);
        expect(target[x]).toBeCloseTo(cp[x] + 0.06, 10);
        const height = weight(cp) / weight(target);
        expect(anchor + (target[y] - anchor) * height).toBeCloseTo(cp[y] + dy, 10);
      }
      expect(timelineHandleTarget(cp, point, 0, 0, fixed)).toBe(cp);
    }
  });
});
