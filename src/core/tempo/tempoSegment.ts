import {
  BEZIER_PRESETS, bezierParameter, sampleBezierAxis, sampleBezierDerivative,
  type BezierControlPoints, type BezierPresetName
} from './cubicBezier';

export const MIN_BPM = 10;
export const MAX_BPM = 500;
export function clampBpm(bpm: number): number {
  return Number.isFinite(bpm) ? Math.min(MAX_BPM, Math.max(MIN_BPM, bpm)) : 120;
}

export type SpeedSide = 'left' | 'right';
export type SpeedEdit = 'point' | 'span';
export interface Alignment {
  left: SpeedEdit;
  right: SpeedEdit | 'keep';
}

// 区间记忆挂在起点。只有手动拉过的曲线才附带控制点，恢复预设只读本段。
export interface CurveMemory {
  preset: BezierPresetName;
  custom?: BezierControlPoints;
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

// 在贝塞尔参数 t 上积分 60 × 拍数 × x'(t) / BPM(y(t))。
// 无需对每个积分采样点再反解贝塞尔。每段计算量不随小节数增加。
const CELLS = 32;

function integrate(cp: BezierControlPoints, start: number, end: number, lo: number, hi: number): number {
  const mid = (lo + hi) / 2;
  const half = (hi - lo) / 2;
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const t = mid + half * GL8_NODES[i];
    const bpm = start + (end - start) * sampleBezierAxis(t, cp.y1, cp.y2);
    sum += GL8_WEIGHTS[i] * sampleBezierDerivative(t, cp.x1, cp.x2) / bpm;
  }
  return sum * half;
}

// 匀速和线性用解析解，其他曲线仅在构建播放映射时保存分段积分表。
function duration(beats: number, start: number, end: number, cp: BezierControlPoints, table?: number[]) {
  if (sameSpeed(start, end)) return 60 * beats / start;
  if (cp.x1 === cp.y1 && cp.x2 === cp.y2) {
    return 60 * beats * Math.log1p((end - start) / start) / (end - start);
  }
  let sum = 0;
  table?.push(0);
  for (let i = 0; i < CELLS; i++) {
    sum += beats * 60 * integrate(cp, start, end, i / CELLS, (i + 1) / CELLS);
    table?.push(sum);
  }
  return sum;
}

export function floorIndex<T>(array: T[], value: number, key: (item: T) => number) {
  let lo = 0;
  let hi = array.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (key(array[mid]) <= value) lo = mid;
    else hi = mid;
  }
  return lo;
}

export class TempoSegment {
  private readonly table: number[] = [];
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
    this.seconds = duration(this.beats, this.start, this.end, this.cp, this.table);
  }

  timeAt(beat: number): number {
    const offset = beat - this.a.beat;
    if (!this.table.length) {
      const delta = (this.end - this.start) * offset / this.beats;
      return this.startTime + duration(offset, this.start, this.start + delta, BEZIER_PRESETS.linear);
    }
    const t = bezierParameter(offset / this.beats, this.cp);
    const i = Math.min(CELLS - 1, Math.floor(t * CELLS));
    return this.startTime + this.table[i] +
      this.beats * 60 * integrate(this.cp, this.start, this.end, i / CELLS, t);
  }

  beatAt(time: number): number {
    const elapsed = time - this.startTime;
    if (sameSpeed(this.start, this.end)) return this.a.beat + elapsed * this.start / 60;
    if (!this.table.length) {
      const slope = (this.end - this.start) / this.beats;
      return this.a.beat + this.start * Math.expm1(elapsed * slope / 60) / slope;
    }

    const i = Math.min(CELLS - 1, floorIndex(this.table, elapsed, x => x));
    let lo = i / CELLS;
    let hi = (i + 1) / CELLS;
    let t = lo + (hi - lo) * (elapsed - this.table[i]) / (this.table[i + 1] - this.table[i]);
    for (let n = 0; n < 32; n++) {
      const err = this.table[i] + this.beats * 60 * integrate(this.cp, this.start, this.end, i / CELLS, t) - elapsed;
      if (Math.abs(err) < 1e-10) break;
      if (err < 0) lo = t;
      else hi = t;
      const bpm = this.start + (this.end - this.start) * sampleBezierAxis(t, this.cp.y1, this.cp.y2);
      const next = t - err * bpm / (60 * this.beats * sampleBezierDerivative(t, this.cp.x1, this.cp.x2));
      t = next > lo && next < hi ? next : (lo + hi) / 2;
    }
    return this.a.beat + this.beats * sampleBezierAxis(t, this.cp.x1, this.cp.x2);
  }
}

// 点操作只解靠近鼠标的一端。先算左右两段的可行时间交集，再反算速度。
export function durationEditor(segment: TempoSegment, side: SpeedSide, edit: SpeedEdit) {
  const { a, b, beats, start, end, cp } = segment;
  const span = edit === 'span' && isUniform(a, b);
  const changeStart = span || side === 'right';
  const changeEnd = span || side === 'left';
  const at = (value: number) => duration(beats, changeStart ? value : start, changeEnd ? value : end, cp);

  return {
    min: at(MAX_BPM),
    max: at(MIN_BPM),
    apply(seconds: number) {
      if (Math.abs(seconds - segment.seconds) < 1e-11) return;
      let value = beats * 60 / seconds;
      if (!span) {
        let lo = MIN_BPM;
        let hi = MAX_BPM;
        for (let i = 0; i < 48; i++) {
          value = (lo + hi) / 2;
          const actual = at(value);
          if (Math.abs(actual - seconds) < 1e-11) break;
          if (actual > seconds) lo = value;
          else hi = value;
        }
      }
      if (changeStart) a.rightBpm = clampBpm(value);
      if (changeEnd) b.leftBpm = clampBpm(value);
    }
  };
}
