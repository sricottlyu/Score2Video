import { curveMean, fitLegacyCurve } from './curveEditing';
import { floorIndex } from '../floorIndex';
import {
  BEZIER_PRESETS, bezierParameter, evaluateCubicBezierEasing, sampleBezierAxis, sampleBezierDerivative,
  type BezierControlPoints, type BezierPresetName
} from './cubicBezier';

export const MIN_BPM = 10;
export const MAX_BPM = 500;
export function clampBpm(bpm: number): number {
  return Number.isFinite(bpm) ? Math.min(MAX_BPM, Math.max(MIN_BPM, bpm)) : 120;
}

export type SpeedSide = 'left' | 'right';
// 这里按时间从左往右描述整段，与关键帧自身的入速、出速分开。
export type CurveLock = 'both' | SpeedSide;
export type SpeedEdit = 'point' | 'span';
export type DurationMode = 'balanced' | 'curve';
export type PointerSpeedEdit = SpeedEdit | DurationMode;
export interface Alignment {
  left: SpeedEdit;
  right: SpeedEdit | 'keep';
}

// 区间记忆挂在起点。只有手动拉过的曲线才附带控制点，恢复预设只读本段。
export interface CurveMemory {
  preset: BezierPresetName;
  custom?: BezierControlPoints;
  // 缺省固定两端。仅在调曲线形状时使用，不限制直接改速与对轨。
  fixed?: SpeedSide;
  // 仅旧工程正在使用的按拍曲线保留该标记。新建和重新选择的曲线均按秒。
  legacyBeat?: true;
}

export interface TempoKeyframe {
  id: string;
  beat: number;
  leftBpm?: number;
  rightBpm?: number;
  curveToNext?: CurveMemory;
}

export function sameSpeed(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-8;
}

export function isUniform(a: TempoKeyframe, b: TempoKeyframe): boolean {
  return sameSpeed(a.rightBpm!, b.leftBpm!);
}

export function curvePoints(a: TempoKeyframe): BezierControlPoints {
  return a.curveToNext?.custom ?? BEZIER_PRESETS[a.curveToNext?.preset ?? 'linear'];
}

// 8 点高斯-勒让德积分节点与权重（定义在 [-1, 1] 区间）
const GL8_NODES = [
  -0.9602898564975363,
  -0.7966664774136267,
  -0.525532409916329,
  -0.1834346424956498,
  0.1834346424956498,
  0.525532409916329,
  0.7966664774136267,
  0.9602898564975363
];
const GL8_WEIGHTS = [
  0.1012285362903763,
  0.2223810344533745,
  0.3137066458778873,
  0.362683783378362,
  0.362683783378362,
  0.3137066458778873,
  0.2223810344533745,
  0.1012285362903763
];

export function isDiagonal(cp: BezierControlPoints) {
  return cp.x1 === cp.y1 && cp.x2 === cp.y2;
}

// 在归一化横轴上积分。秒轴累计 BPM 得到拍数，旧版拍轴累计 1/BPM 得到秒数。
// 用曲线参数 t 积分，避免每个采样点都要反解 x(t)。
function integrate(
  cp: BezierControlPoints, start: number, end: number, legacy: boolean, lo: number, hi: number
): number {
  const mid = (lo + hi) / 2;
  const half = (hi - lo) / 2;
  let sum = 0;
  for (let i = 0; i < GL8_NODES.length; i++) {
    const t = mid + half * GL8_NODES[i];
    const bpm = start + (end - start) * sampleBezierAxis(t, cp.y1, cp.y2);
    const dx = sampleBezierDerivative(t, cp.x1, cp.x2);
    sum += GL8_WEIGHTS[i] * dx * (legacy ? 1 / bpm : bpm);
  }
  return sum * half;
}

// 秒轴的被积函数是五次多项式，一次高斯积分即可。旧版的倒数曲线仍需分段。
function legacyMean(cp: BezierControlPoints, start: number, end: number, table?: number[]) {
  if (sameSpeed(start, end)) return 1 / start;
  if (isDiagonal(cp)) return Math.log1p((end - start) / start) / (end - start);
  const cells = 32;
  let sum = 0;
  table?.push(0);
  for (let i = 0; i < cells; i++) {
    sum += integrate(cp, start, end, true, i / cells, (i + 1) / cells);
    table?.push(sum);
  }
  return sum;
}

export function legacyTimeCurve(a: TempoKeyframe, b: TempoKeyframe) {
  const start = a.rightBpm!, end = b.leftBpm!;
  const cp = curvePoints(a);
  const meanBpm = 1 / legacyMean(cp, start, end);
  return fitLegacyCurve(cp, (meanBpm - start) / (end - start));
}

export class TempoSegment {
  private readonly table: number[] = [];
  private readonly mean: number;
  private readonly linear: boolean;
  readonly legacy: boolean;
  readonly seconds: number;
  readonly beats: number;
  readonly start: number;
  readonly end: number;
  readonly cp: BezierControlPoints;

  constructor(readonly a: TempoKeyframe, readonly b: TempoKeyframe, readonly startTime: number) {
    this.beats = b.beat - a.beat;
    this.start = a.rightBpm!;
    this.end = b.leftBpm!;
    this.cp = curvePoints(a);
    this.linear = isDiagonal(this.cp);
    this.legacy = !!a.curveToNext?.legacyBeat;
    if (this.legacy) {
      this.mean = legacyMean(this.cp, this.start, this.end, this.table);
      this.seconds = 60 * this.beats * this.mean;
    } else {
      const weight = curveMean(this.cp);
      this.mean = this.start * (1 - weight) + this.end * weight;
      this.seconds = 60 * this.beats / this.mean;
    }
  }

  // 将曲线横坐标换成另一轴上的累计进度。两者都归一化至 [0, 1]。
  private cumulative(x: number): number {
    if (x <= 0 || x >= 1 || sameSpeed(this.start, this.end)) return x;
    if (this.linear) {
      const delta = this.end - this.start;
      return this.legacy
        ? Math.log1p(x * delta / this.start) / (delta * this.mean)
        : x * (this.start + x * delta / 2) / this.mean;
    }
    const t = bezierParameter(x, this.cp);
    if (!this.legacy) return integrate(this.cp, this.start, this.end, false, 0, t) / this.mean;
    const cells = this.table.length - 1;
    const i = Math.min(cells - 1, Math.floor(t * cells));
    return (this.table[i] + integrate(this.cp, this.start, this.end, true, i / cells, t)) / this.mean;
  }

  private inverse(fraction: number): number {
    if (fraction <= 0 || fraction >= 1 || sameSpeed(this.start, this.end)) return fraction;
    const delta = this.end - this.start;
    if (this.linear) {
      if (this.legacy) return this.start * Math.expm1(fraction * this.mean * delta) / delta;
      // 用有理化的二次方程根，避免两端速度接近时相减丢精度。
      const bpm = Math.sqrt(this.start ** 2 + fraction * (this.end ** 2 - this.start ** 2));
      return 2 * fraction * this.mean / (this.start + bpm);
    }

    const target = fraction * this.mean;
    const cells = this.legacy ? this.table.length - 1 : 1;
    const i = this.legacy ? floorIndex(this.table, target, x => x) : 0;
    const base = this.table[i] ?? 0;
    let lo = i / cells;
    let hi = (i + 1) / cells;
    let t = lo + (hi - lo) * (target - base) / ((this.table[i + 1] ?? this.mean) - base);
    // 牛顿迭代遇到水平切线或越出区间时退回二分。
    for (let n = 0; n < 48; n++) {
      const err = base + integrate(this.cp, this.start, this.end, this.legacy, i / cells, t) - target;
      if (Math.abs(err) <= this.mean * 1e-14) break;
      if (err < 0) lo = t;
      else hi = t;
      const bpm = this.start + delta * sampleBezierAxis(t, this.cp.y1, this.cp.y2);
      const slope = sampleBezierDerivative(t, this.cp.x1, this.cp.x2) * (this.legacy ? 1 / bpm : bpm);
      const next = t - err / slope;
      t = next > lo && next < hi ? next : (lo + hi) / 2;
    }
    return sampleBezierAxis(t, this.cp.x1, this.cp.x2);
  }

  progressAtBeat(beat: number): number {
    const fraction = (beat - this.a.beat) / this.beats;
    return this.legacy ? fraction : this.inverse(fraction);
  }

  bpmAtProgress(x: number): number {
    if (sameSpeed(this.start, this.end)) return this.start;
    const weight = this.linear ? x : evaluateCubicBezierEasing(x, this.cp);
    return this.start + (this.end - this.start) * weight;
  }

  bpmAtTime(time: number): number {
    const fraction = (time - this.startTime) / this.seconds;
    return this.bpmAtProgress(this.legacy ? this.inverse(fraction) : fraction);
  }

  timeAt(beat: number): number {
    const fraction = (beat - this.a.beat) / this.beats;
    return this.startTime + this.seconds * (this.legacy ? this.cumulative(fraction) : this.inverse(fraction));
  }

  beatAt(time: number): number {
    const fraction = (time - this.startTime) / this.seconds;
    return this.a.beat + this.beats * (this.legacy ? this.inverse(fraction) : this.cumulative(fraction));
  }
}

// 对轨与等时调速共用同一套正反算。未指定另一端时，两端一起变为匀速。
function durationSolver(segment: TempoSegment, side: SpeedSide, other?: number) {
  const { beats, cp } = segment;
  const changeStart = side === 'right';
  // 秒轴平均速度是两端速度的加权和，权重只由曲线形状决定。
  const weight = curveMean(cp);
  const coefficient = other === undefined ? 1 : changeStart ? 1 - weight : weight;
  const fixed = other === undefined ? 0 : other * (changeStart ? weight : 1 - weight);
  const legacy = segment.legacy && other !== undefined;
  const at = (value: number) => legacy
    ? 60 * beats * legacyMean(cp, changeStart ? value : other, changeStart ? other : value)
    : 60 * beats / (fixed + coefficient * value);

  return {
    min: at(MAX_BPM),
    max: at(MIN_BPM),
    solve(seconds: number) {
      if (!legacy) return clampBpm((beats * 60 / seconds - fixed) / coefficient);
      let lo = MIN_BPM;
      let hi = MAX_BPM;
      for (let i = 0; i < 48; i++) {
        const value = (lo + hi) / 2;
        const actual = at(value);
        if (Math.abs(actual - seconds) <= seconds * 1e-14) return value;
        if (actual > seconds) lo = value;
        else hi = value;
      }
      return (lo + hi) / 2;
    }
  };
}

// 先算对轨时左右两段的可行时间交集，再反算速度。
export function durationEditor(segment: TempoSegment, side: SpeedSide, edit: SpeedEdit) {
  const { a, b, start, end } = segment;
  const span = edit === 'span' && isUniform(a, b);
  const solver = durationSolver(segment, side, span ? undefined : side === 'right' ? end : start);
  return {
    min: solver.min,
    max: solver.max,
    apply(seconds: number) {
      if (Math.abs(seconds - segment.seconds) < 1e-11) return;
      const value = solver.solve(seconds);
      if (span || side === 'right') a.rightBpm = value;
      if (span || side === 'left') b.leftBpm = value;
    }
  };
}

export function balancedTempos(segment: TempoSegment, side: SpeedSide, bpm: number) {
  const { start, end, seconds } = segment;
  const atStart = side === 'right';
  if (bpm === (atStart ? start : end)) return { start, end };
  const compensation = durationSolver(segment, atStart ? 'left' : 'right', bpm);
  // 另一端超界时固定在边界，再反解选中端。只截断另一端会破坏对轨。
  const bound = seconds < compensation.min ? MAX_BPM : seconds > compensation.max ? MIN_BPM : null;
  if (bound === (atStart ? end : start)) return { start, end };
  const other = bound ?? compensation.solve(seconds);
  const selected = bound === null ? bpm : durationSolver(segment, side, bound).solve(seconds);
  return atStart ? { start: selected, end: other } : { start: other, end: selected };
}
