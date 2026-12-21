import { planCurveCompensation, planRampEdit } from './rampEdit';
import { HoldMap, validateHolds, type ScoreHold } from './scoreHolds';
import { floorIndex } from '../floorIndex';
import { measureIndexAt, mapWrittenOffset, pulseCount, pulseLength, type MeasureTimingInfo } from './measureTiming';
import {
  splitBezier, type BezierControlPoints, type BezierPresetName
} from './cubicBezier';
import {
  TempoSegment, balancedTempos, clampBpm, durationEditor, isUniform,
  type Alignment, type CurveLock, type PointerSpeedEdit, type SpeedSide, type TempoKeyframe
} from './tempoSegment';

export { clampBpm, type TempoKeyframe } from './tempoSegment';

export type { MeasureTimingInfo } from './measureTiming';

export interface CountInWindow {
  countInBeats: number;
  countInDurationSec: number;
  preStartSec: number;
}

export interface AuditionWindow {
  startBeat: number;
  endBeat: number;
}

type KeyframeMove =
  | { ok: false; reason: 'boundary' | 'outside' | 'unchanged' }
  | { ok: true; index: number; beat: number; timeSec: number; shiftSec: number };

const EPS = 1e-8;

// 统一为有明确首尾的长卷。缺省左速表示之前一直匀速，首尾没有朝外的一侧。
export function completeKeyframes(input: TempoKeyframe[], total: number, initial = 120): TempoKeyframe[] {
  if (total <= 0) return [];
  const frames: TempoKeyframe[] = [];
  const ids = new Set<string>();
  for (const raw of [...input].sort((a, b) => a.beat - b.beat)) {
    if (raw.beat < 0 || raw.beat > total + EPS) continue;
    const k = { ...raw };
    if (k.beat < EPS) k.beat = 0;
    if (total - k.beat < EPS) k.beat = total;
    const prev = frames.at(-1);
    if (prev && k.beat - prev.beat < EPS) {
      prev.rightBpm = k.rightBpm;
      prev.curveToNext = k.curveToNext;
      continue;
    }
    if (!k.id || ids.has(k.id)) throw new Error('关键帧编号缺失或重复');
    ids.add(k.id);
    frames.push(k);
  }
  if (frames[0]?.beat !== 0) frames.unshift({ id: 'start', beat: 0, rightBpm: initial });
  if (frames.at(-1)?.beat !== total) frames.push({ id: 'end', beat: total });
  for (const [i, k] of frames.entries()) {
    if (i > 0) k.leftBpm = clampBpm(k.leftBpm ?? frames[i - 1].rightBpm!);
    else delete k.leftBpm;
    if (i < frames.length - 1) k.rightBpm = clampBpm(k.rightBpm ?? k.leftBpm ?? initial);
    else {
      delete k.rightBpm;
      delete k.curveToNext;
    }
  }
  return frames;
}

// 已发布的时间图只暴露查询。编辑从同一基线创建草稿，不能改写旧的映射。
export class TempoMap {
  protected measures: MeasureTimingInfo[];
  protected readonly keyframes: TempoKeyframe[];
  private segments: TempoSegment[] = [];
  protected totalBeats = 0;
  protected totalTime = 0;
  private holdMap!: HoldMap;
  protected scoreHolds: ScoreHold[];
  public get holds() { return this.holdMap; }
  public getHolds() { return this.scoreHolds.map(h => ({ ...h })); }

  constructor(init: TempoMap | { measures: MeasureTimingInfo[]; keyframes: TempoKeyframe[]; holds?: ScoreHold[] }) {
    if (init instanceof TempoMap) {
      this.measures = init.measures;
      this.keyframes = init.getKeyframes();
      this.segments = init.segments;
      this.totalBeats = init.totalBeats;
      this.totalTime = init.totalTime;
      this.scoreHolds = init.getHolds();
      this.holdMap = init.holds;
      return;
    }
    this.measures = init.measures.map(m => ({ ...m }));
    this.recomputeMeasureStarts();
    this.keyframes = completeKeyframes(init.keyframes, this.totalBeats);
    this.scoreHolds = validateHolds(init.holds ?? [], this.totalBeats);
    this.rebuild();
  }

  protected rebuild() {
    this.segments = [];
    let time = 0;
    for (let i = 1; i < this.keyframes.length; i++) {
      const segment = new TempoSegment(this.keyframes[i - 1], this.keyframes[i], time);
      this.segments.push(segment);
      time += segment.seconds;
    }
    this.totalTime = time;
    this.holdMap = new HoldMap(this.scoreHolds, beat => this.movingTimeAtBeat(beat));
  }

  public getMeasures() { return this.measures.map(m => ({ ...m })); }
  public getKeyframes() { return this.keyframes.map(k => ({ ...k })); }
  public getTotalBeats() { return this.totalBeats; }
  public getScoreEndTimeSec() { return this.totalTime + this.holds.duration; }
  public sharesTimingWith(other: TempoMap) { return this.segments === other.segments; }

  public getBarStartBeat(index: number): number {
    return index <= 0 ? 0 : this.measures[index]?.startBeat ?? this.totalBeats;
  }

  public get measureCount() { return this.measures.length; }
  public measureAt(index: number): Readonly<MeasureTimingInfo> | undefined { return this.measures[index]; }
  public measureIndexAt(beat: number) { return measureIndexAt(this.measures, beat); }

  public hasKeyframeAt(beat: number) {
    const i = floorIndex(this.keyframes, beat + EPS, k => k.beat);
    return !!this.keyframes[i] && Math.abs(this.keyframes[i].beat - beat) < EPS;
  }

  // 移动的是变速点本身。两段的端速和形状不变，段长与拍数成正比。
  // 变速点向后移动 Δ 拍，前段增加 Δ 拍、后段减少 Δ 拍，两者的时长变化之和就是后续偏移。
  public planKeyframeMove(id: string, beat: number): KeyframeMove {
    const index = this.keyframes.findIndex(k => k.id === id);
    const before = this.segments[index - 1], after = this.segments[index];
    if (!before || !after) return { ok: false, reason: 'boundary' };
    const left = before.seconds / before.beats;
    const right = after.seconds / after.beats;
    if (!Number.isFinite(beat) || beat <= before.a.beat + EPS || beat >= after.b.beat - EPS) {
      return { ok: false, reason: 'outside' };
    }
    const delta = beat - after.a.beat;
    if (Math.abs(delta) < EPS) return { ok: false, reason: 'unchanged' };
    return { ok: true, index, beat, timeSec: after.startTime + delta * left + this.holds.offset(beat), shiftSec: delta * (left - right) };
  }

  public positionAtTime(time: number, countInBars = 0, customBeats?: number) {
    const beat = this.timeSecToBeat(time);
    const measure = this.measureAt(this.measureIndexAt(beat));
    if (!measure) return null;
    const unit = pulseLength(measure.denominator);
    const lead = time < 0 && countInBars > 0 ? this.computeCountInWindow(countInBars, customBeats) : null;
    const inCountIn = lead !== null && time >= lead.preStartSec;
    const offset = inCountIn ? beat + lead.countInBeats : beat - measure.startBeat;
    const pulses = Math.floor(offset / unit + EPS);
    const pulseIndex = inCountIn ? pulses % measure.numerator
      : Math.min(pulseCount(measure) - 1, Math.max(0, pulses));
    return { measure, beat, pulseIndex, inCountIn };
  }

  protected atBeat(beat: number) {
    return this.segments[floorIndex(this.segments, beat, s => s.a.beat)];
  }

  private atTime(time: number) {
    return this.segments[floorIndex(this.segments, time, s => s.startTime)];
  }

  public bpmAtTimeSec(time: number): number {
    time = this.holds.movingTime(time);
    if (!this.segments.length) return 120;
    if (time <= 0) return this.segments[0].start;
    if (time >= this.totalTime) return this.segments.at(-1)!.end;
    return this.atTime(time).bpmAtTime(time);
  }

  public bpmAtBeat(beat: number): number {
    if (!this.segments.length) return 120;
    if (beat >= this.totalBeats) return this.segments.at(-1)!.end;
    const s = this.atBeat(beat);
    if (beat <= s.a.beat || isUniform(s.a, s.b)) return s.start;
    return s.bpmAtProgress(s.progressAtBeat(beat));
  }

  public beatToTimeSec(beat: number, edge: 'start' | 'resume' = 'resume'): number {
    if (!Number.isFinite(beat)) return 0;
    return this.movingTimeAtBeat(beat) + this.holds.offset(beat, edge === 'start');
  }

  public movingTimeAtBeat(beat: number): number {
    if (!Number.isFinite(beat)) return 0;
    if (beat <= 0) return beat * 60 / this.bpmAtBeat(0);
    if (beat >= this.totalBeats) return this.totalTime + (beat - this.totalBeats) * 60 / this.bpmAtBeat(this.totalBeats);
    return this.atBeat(beat).timeAt(beat);
  }

  public timeSecToBeat(time: number): number {
    const hold = this.holds.atTime(time);
    if (hold) return hold.beat;
    time = this.holds.movingTime(time);
    if (!Number.isFinite(time)) return 0;
    if (time <= 0) return time * this.bpmAtBeat(0) / 60;
    if (time >= this.totalTime) return this.totalBeats + (time - this.totalTime) * this.bpmAtBeat(this.totalBeats) / 60;
    return this.atTime(time).beatAt(time);
  }

  /**
   * 计算开头预备拍窗口：默认按开头拍号敲满 1 整小节，兼容弱起小节
   */
  public computeCountInWindow(countInBars = 1, customBeats?: number): CountInWindow {
    const first = this.measures[0];
    const num = first ? first.numerator : 4;
    const den = first ? first.denominator : 4;
    const beatsPerFullBar = num * pulseLength(den);
    const countInBeats = customBeats !== undefined ? Math.max(pulseLength(den), customBeats) : Math.max(1, countInBars) * beatsPerFullBar;
    const openingBpm = this.bpmAtBeat(0);
    const countInDurationSec = countInBeats * (60 / openingBpm);
    return {
      countInBeats,
      countInDurationSec,
      preStartSec: -countInDurationSec
    };
  }

  /**
   * 计算变速段局部试听区间：自动往前带 1 整小节助跑，并在结束后延长 1 拍收尾
   */
  public computeAuditionWindow(segmentStartBeat: number, segmentEndBeat: number): AuditionWindow {
    const startMeasureIdx = this.measureIndexAt(segmentStartBeat);
    const leadInMeasureIdx = Math.max(0, startMeasureIdx - 1);
    const startBeat = this.measures[leadInMeasureIdx]?.startBeat ?? 0;
    const endMeasure = this.measureAt(this.measureIndexAt(segmentEndBeat));
    const endBeat = Math.min(this.totalBeats, segmentEndBeat + pulseLength(endMeasure?.denominator ?? 4));
    return { startBeat, endBeat };
  }

  public forEditing() { return new TempoMapEngine(this); }

  protected recomputeMeasureStarts(): void {
    let cursorBeat = 0;
    for (let i = 0; i < this.measures.length; i++) {
      this.measures[i].measureIndex = i;
      this.measures[i].startBeat = cursorBeat;
      cursorBeat += this.measures[i].durationBeats;
    }
    this.totalBeats = cursorBeat;
  }
}

export class TempoMapEngine extends TempoMap {
  public moveKeyframe(id: string, beat: number): boolean {
    const move = this.planKeyframeMove(id, beat);
    if (!move.ok) return false;
    this.keyframes[move.index].beat = move.beat;
    this.rebuild();
    return true;
  }

  public insertKeyframe(beat: number): string {
    const count = this.keyframes.length;
    const id = this.insertPoint(beat);
    if (this.keyframes.length !== count) this.rebuild();
    return id;
  }

  // 对轨会同时插点和求解相邻段，等两端数值都确定后再发布一次完整时间图。
  private insertPoint(beat: number): string {
    const existing = this.keyframes.find(k => Math.abs(k.beat - beat) < EPS);
    if (existing) return existing.id;
    if (!(beat > 0 && beat < this.totalBeats)) throw new Error('关键帧超出曲谱范围');
    const s = this.atBeat(beat);
    const bpm = this.bpmAtBeat(beat);
    const k: TempoKeyframe = { id: 'beat-' + beat, beat, leftBpm: bpm, rightBpm: bpm };
    while (this.keyframes.some(frame => frame.id === k.id)) k.id += '-';
    const i = floorIndex(this.keyframes, beat, frame => frame.beat);
    const start = this.keyframes[i];
    const memory = start.curveToNext;
    if (memory) {
      k.curveToNext = memory;
      if (!isUniform(s.a, s.b) && (memory.custom || memory.preset !== 'linear')) {
        const [left, right] = splitBezier(s.cp, s.progressAtBeat(beat));
        start.curveToNext = { ...memory, custom: left };
        k.curveToNext = { ...memory, custom: right };
      }
    }
    this.keyframes.splice(i + 1, 0, k);
    return k.id;
  }

  public deleteTempoKeyframe(id: string): boolean {
    const i = this.keyframes.findIndex(k => k.id === id);
    if (i < 1 || i === this.keyframes.length - 1) return false;
    this.keyframes.splice(i, 1);
    // 合并段只继承外端速度，异速时自然回到线性。
    delete this.keyframes[i - 1].curveToNext;
    this.rebuild();
    return true;
  }

  private segmentForSide(id: string, side: SpeedSide) {
    const i = this.keyframes.findIndex(k => k.id === id);
    const start = side === 'left' ? i - 1 : i;
    const a = this.keyframes[start];
    const b = this.keyframes[start + 1];
    return a && b ? { a, b } : null;
  }

  // 默认以选中端为准。等时调速时用原段平均速度，两种方式均保留曲线记忆。
  public makeSegmentUniform(id: string, side: SpeedSide, keepDuration = false): boolean {
    const s = this.segmentForSide(id, side);
    if (!s || isUniform(s.a, s.b)) return false;
    const segment = this.atBeat(s.a.beat);
    const value = keepDuration ? clampBpm(60 * segment.beats / segment.seconds)
      : side === 'left' ? segment.end : segment.start;
    s.a.rightBpm = value;
    s.b.leftBpm = value;
    this.rebuild();
    return true;
  }

  public editSpeed(id: string, side: SpeedSide, edit: PointerSpeedEdit, bpm: number): false | { limited: boolean } {
    const s = this.segmentForSide(id, side);
    if (!s || !Number.isFinite(bpm) || (edit === 'span' && !isUniform(s.a, s.b))) return false;
    let value = clampBpm(bpm);
    if (edit === 'balanced') {
      const pair = balancedTempos(this.atBeat(s.a.beat), side, value);
      s.a.rightBpm = pair.start;
      s.b.leftBpm = pair.end;
    } else {
      if (edit === 'curve') {
        const plan = planCurveCompensation(s.a, s.b, side, value);
        if (!plan) return false;
        value = plan.value;
        if (plan.custom) s.a.curveToNext = { preset: 'linear', ...s.a.curveToNext, custom: plan.custom };
      }
      if (side === 'left' || edit === 'span') s.b.leftBpm = value;
      if (side === 'right' || edit === 'span') s.a.rightBpm = value;
    }
    this.rebuild();
    const actual = side === 'right' ? s.a.rightBpm! : s.b.leftBpm!;
    return { limited: Math.abs(actual - bpm) > EPS };
  }

  // 切换约束不改曲线、拍点或速度。保留原计时段，试听无需重排。
  public setCurveLock(id: string, lock: CurveLock): boolean {
    const s = this.segmentForSide(id, 'right');
    if (!s || isUniform(s.a, s.b) || s.a.curveToNext?.legacyBeat) return false;
    const curve = { preset: 'linear' as const, ...s.a.curveToNext };
    if ((curve.fixed ?? 'both') === lock) return false;
    if (lock === 'both') delete curve.fixed;
    else curve.fixed = lock;
    s.a.curveToNext = curve;
    return true;
  }

  public setCurve(id: string, mode: BezierPresetName | 'customBezier', cp?: BezierControlPoints): boolean {
    const s = this.segmentForSide(id, 'right');
    if (!s) return false;
    const edit = planRampEdit(s.a, s.b, mode, cp);
    if (!edit) return false;
    s.a.rightBpm = edit.start;
    s.b.leftBpm = edit.end;
    s.a.curveToNext = edit.curve;
    this.rebuild();
    return true;
  }

  public alignBarline(index: number, target: number, options: Alignment) {
    if (!Number.isInteger(index) || index < 1 || index > this.measures.length || !Number.isFinite(target)) return null;
    const beat = this.getBarStartBeat(index);
    const id = this.insertPoint(beat);
    const i = this.keyframes.findIndex(k => k.id === id);
    const a = this.keyframes[i - 1];
    const b = this.keyframes[i];
    const c = this.keyframes[i + 1];
    const before = new TempoSegment(a, b, this.atBeat(a.beat).startTime);
    const after = c && new TempoSegment(b, c, before.startTime + before.seconds);
    const left = durationEditor(before, 'left', options.left);
    const right = after && options.right !== 'keep' ? durationEditor(after, 'right', options.right) : null;
    const end = after ? after.startTime + after.seconds : this.totalTime;
    const min = Math.max(before.startTime + left.min, right ? end - right.max : -Infinity);
    const max = Math.min(before.startTime + left.max, right ? end - right.min : Infinity);
    const offset = this.holds.offset(beat);
    const time = Math.min(max, Math.max(min, target - offset));
    left.apply(time - before.startTime);
    right?.apply(end - time);
    this.rebuild();
    return { id, time: time + offset, limited: Math.abs(time + offset - target) > 1e-8 };
  }

  /**
   * 覆盖自指定小节起的拍号（严格保持时间轴与谱面小节 1:1 对应），直到下一个拍号变化或曲尾
   */
  public applyTimeSignatureOverride(
    fromMeasureIndex: number,
    numerator: number,
    denominator: number
  ): void {
    if (fromMeasureIndex < 0 || fromMeasureIndex >= this.measures.length) return;

    this.measures = this.getMeasures();
    // 变拍后保持每个节点所在的小节与小节内比例，尤其是最后一个节点。
    const points = [...this.keyframes, ...this.scoreHolds];
    const locations = points.map(k => {
      const m = this.measures[this.measureIndexAt(k.beat)];
      return { m, written: m.durationBeats, offset: k.beat - m.startBeat };
    });
    const origNum = this.measures[fromMeasureIndex].numerator;
    const origDen = this.measures[fromMeasureIndex].denominator;

    for (let i = fromMeasureIndex; i < this.measures.length; i++) {
      const m = this.measures[i];
      if (i > fromMeasureIndex && (m.numerator !== origNum || m.denominator !== origDen)) {
        break;
      }
      m.numerator = numerator;
      m.denominator = denominator;
      if (!m.isPickup || m.actualBeats === undefined) {
        m.durationBeats = numerator * pulseLength(denominator);
      }
    }

    this.recomputeMeasureStarts();
    points.forEach((k, i) => {
      const { m, written, offset } = locations[i];
      k.beat = m.startBeat + mapWrittenOffset(offset, written, m);
    });
    this.rebuild();
  }
}
