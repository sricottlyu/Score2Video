import { BEZIER_PRESETS, type BezierControlPoints, type BezierPresetName } from './cubicBezier';
import { closestCurve } from './closestCurve';
import { constrainCurve, freeEndWeight, matchesDuration } from './curveEditing';
import {
  clampBpm, curvePoints, isUniform, legacyTimeCurve, MAX_BPM, MIN_BPM, sameSpeed,
  type CurveMemory, type SpeedSide, type TempoKeyframe
} from './tempoSegment';

interface RampEdit {
  start: number;
  end: number;
  curve: CurveMemory;
}

// 拖手柄是给定面积反求端速，这里反过来。选中关键帧的右侧即本段起点。
// 以另一端为基准，固定「速度差 × 被编辑端的权重」，避免微变速时两个平均量相减。
export function planCurveCompensation(a: TempoKeyframe, b: TempoKeyframe, side: SpeedSide, bpm: number) {
  if (isUniform(a, b) || a.curveToNext?.legacyBeat) return null;
  const atStart = side === 'right';
  const active = atStart ? a.rightBpm! : b.leftBpm!;
  const anchor = atStart ? b.leftBpm! : a.rightBpm!;
  const original = curvePoints(a);
  const weight = freeEndWeight(original, side);
  const offset = (active - anchor) * weight;
  // 单位方框的面积范围为 [0.05, 0.95]。切分产生的外伸手柄还应保留原解。
  const first = anchor + offset / Math.min(0.05, weight);
  const last = anchor + offset / Math.max(0.95, weight);
  const value = Math.max(Math.min(first, last), Math.min(Math.max(first, last), bpm));
  if (Math.abs(value - active) < 1e-12 || sameSpeed(value, anchor)) return { value: active };
  const next = offset / (value - anchor);
  const custom = closestCurve(original, atStart ? 1 - next : next);
  return { value, custom };
}

// 预设可用性、重置和实际提交共用同一个求解器。只返回本段向内的两个速度。
export function planRampEdit(
  a: TempoKeyframe, b: TempoKeyframe, mode: BezierPresetName | 'customBezier', requested?: BezierControlPoints
): RampEdit | null {
  if (isUniform(a, b)) return null;
  const start = a.rightBpm!, end = b.leftBpm!;
  const previous = a.curveToNext ?? { preset: 'linear' };
  const { preset, fixed } = previous;
  if (previous.legacyBeat) {
    if (mode !== 'customBezier' || requested) return null;
    const custom = legacyTimeCurve(a, b);
    return custom ? { start, end, curve: { preset, custom } } : null;
  }

  const original = curvePoints(a);
  if (!fixed) {
    if (mode !== 'customBezier') {
      return matchesDuration(original, mode) ? { start, end, curve: { preset: mode } } : null;
    }
    const custom = requested ? constrainCurve(original, requested) : original;
    if (!custom) return null;
    return { start, end, curve: requested && custom === original ? previous : { preset, custom } };
  }

  // 平均速度 = 固定端速度 + (可调端速度 - 固定端速度) × 可调端权重。
  // 保持差值与权重的乘积，可避免两端速度很接近时用平均速度做减法损失精度。
  const left = fixed === 'left';
  const anchor = left ? start : end;
  const delta = left ? end - start : start - end;
  const initial = freeEndWeight(original, fixed);
  const bound = delta > 0 ? MAX_BPM : MIN_BPM;
  const minimum = initial * (delta / (bound - anchor));
  const range = left ? { min: minimum, max: 1 } : { min: 0, max: 1 - minimum };
  const custom = mode === 'customBezier';
  const cp = custom ? (requested ? constrainCurve(original, requested, range) : original) : BEZIER_PRESETS[mode];
  if (!cp) return null;
  const next = freeEndWeight(cp, fixed);
  // 预设必须完整应用，不能把超界的形状变成另一个形状还沿用预设名。
  if (next < minimum - 1e-12) return null;
  const value = initial === next ? (left ? end : start) : clampBpm(anchor + delta * (initial / next));
  if (sameSpeed(value, anchor)) return null;
  const curve = custom ? { preset, fixed, custom: cp } : { preset: mode, fixed };
  return {
    start: left ? start : value, end: left ? value : end,
    curve: requested && cp === original ? previous : curve
  };
}
