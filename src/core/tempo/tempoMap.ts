import {
  BEZIER_PRESETS,
  clampBezierControlPoints,
  evaluateCubicBezierEasing,
  type BezierControlPoints
} from './cubicBezier';

// 速度安全上下界，避免零速度积分奇点或极端值崩溃
export const MIN_BPM = 10;
export const MAX_BPM = 500;
const DEFAULT_FALLBACK_BPM = 120;
const MAX_LUT_STEP_BEATS = 0.125;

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

export interface TimeSignatureEvent {
  measureIndex: number;
  numerator: number;
  denominator: number;
}

export type TempoSegmentMode = 'step' | 'linear' | 'easeIn' | 'easeOut' | 'customBezier';

export interface TempoKeyframe {
  id: string;
  beat: number;
  bpm: number;
  // 连续过渡段的独立右端点目标 BPM（未设置时取相邻下一关键帧的 bpm，避免双锚点区间耦合）
  endBpm?: number;
  modeToNext: TempoSegmentMode;
  bezierToNext: BezierControlPoints;
}

export interface BarlineTimeAnchor {
  measureIndex: number;
  targetTimeSec: number;
}

export interface MeasureTimingInfo {
  measureIndex: number;
  originalBarNumber: number;
  startBeat: number;
  durationBeats: number;
  numerator: number;
  denominator: number;
  isPickup: boolean;
  actualBeats?: number;
}

export interface TempoMapSnapshot {
  measures: MeasureTimingInfo[];
  keyframes: TempoKeyframe[];
  anchors: BarlineTimeAnchor[];
  audioOffsetSec: number;
}

export interface CountInWindow {
  countInBeats: number;
  countInDurationSec: number;
  preStartSec: number;
}

export interface AuditionWindow {
  startBeat: number;
  endBeat: number;
}

interface LutSample {
  beat: number;
  timeSec: number;
}

export function clampBpm(bpm: number): number {
  if (!Number.isFinite(bpm)) return DEFAULT_FALLBACK_BPM;
  return Math.min(MAX_BPM, Math.max(MIN_BPM, bpm));
}

function getPresetOrCustomBezier(mode: TempoSegmentMode, custom?: BezierControlPoints): BezierControlPoints {
  if (mode === 'linear') return { ...BEZIER_PRESETS.linear };
  if (mode === 'easeIn') return { ...BEZIER_PRESETS.easeIn };
  if (mode === 'easeOut') return { ...BEZIER_PRESETS.easeOut };
  return clampBezierControlPoints(custom ?? BEZIER_PRESETS.linear);
}

/**
 * 统一速度映射表与时间锚点求解器
 * 内部时间零点 t_music = 0.000s 恒定锚定在展开后第 1 小节第 1 拍 (beat = 0)
 */
export class TempoMapEngine {
  private measures: MeasureTimingInfo[];
  private keyframes: TempoKeyframe[];
  private anchors: BarlineTimeAnchor[];
  private audioOffsetSec: number;
  private lut: LutSample[] = [];
  private totalBeats = 0;

  constructor(init: {
    measures: MeasureTimingInfo[];
    keyframes: TempoKeyframe[];
    anchors?: BarlineTimeAnchor[];
    audioOffsetSec?: number;
  }) {
    this.measures = init.measures.map((m) => ({ ...m }));
    this.keyframes = init.keyframes
      .map((kf) => ({
        ...kf,
        bpm: clampBpm(kf.bpm),
        ...(kf.endBpm !== undefined ? { endBpm: clampBpm(kf.endBpm) } : {}),
        bezierToNext: clampBezierControlPoints(kf.bezierToNext)
      }))
      .sort((a, b) => a.beat - b.beat);
    this.anchors = (init.anchors ?? [])
      .map((a) => ({ ...a }))
      .sort((a, b) => a.measureIndex - b.measureIndex);
    this.audioOffsetSec = init.audioOffsetSec ?? 0;

    this.recomputeMeasureStarts();
    this.rebuildLookupTable();
  }

  public hasTempo(): boolean {
    return this.keyframes.length > 0;
  }

  public getMeasures(): MeasureTimingInfo[] {
    return this.measures.map((m) => ({ ...m }));
  }

  public getKeyframes(): TempoKeyframe[] {
    return this.keyframes.map((kf) => ({
      ...kf,
      ...(kf.endBpm !== undefined ? { endBpm: kf.endBpm } : {}),
      bezierToNext: { ...kf.bezierToNext }
    }));
  }

  public getAnchors(): BarlineTimeAnchor[] {
    return this.anchors.map((a) => ({ ...a }));
  }

  public getAudioOffsetSec(): number {
    return this.audioOffsetSec;
  }

  public getTotalBeats(): number {
    return this.totalBeats;
  }

  public getScoreEndTimeSec(): number {
    return this.beatToTimeSec(this.totalBeats);
  }

  public exportSnapshot(): TempoMapSnapshot {
    return {
      measures: this.getMeasures(),
      keyframes: this.getKeyframes(),
      anchors: this.getAnchors(),
      audioOffsetSec: this.audioOffsetSec
    };
  }

  /**
   * 获取指定小节起始线对应的累计拍数（支持 measureIndex === measures.length 表示全曲末尾线）
   */
  public getBarStartBeat(measureIndex: number): number {
    if (measureIndex <= 0) return 0;
    if (measureIndex >= this.measures.length) return this.totalBeats;
    return this.measures[measureIndex].startBeat;
  }

  /**
   * 计算任意拍位置 s 处的瞬时 BPM
   */
  public bpmAtBeat(beat: number): number {
    if (this.keyframes.length === 0) {
      return DEFAULT_FALLBACK_BPM;
    }
    if (beat <= this.keyframes[0].beat) {
      return this.keyframes[0].bpm;
    }

    const last = this.keyframes[this.keyframes.length - 1];
    if (beat >= last.beat) {
      return last.bpm;
    }

    // 二分查找定位所在速度段 [kf[i], kf[i+1])
    let lo = 0;
    let hi = this.keyframes.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.keyframes[mid].beat <= beat) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const left = this.keyframes[lo];
    const right = this.keyframes[lo + 1];
    if (left.modeToNext === 'step' || right.beat <= left.beat) {
      return left.bpm;
    }

    const u = (beat - left.beat) / (right.beat - left.beat);
    const cp = getPresetOrCustomBezier(left.modeToNext, left.bezierToNext);
    const easing = evaluateCubicBezierEasing(u, cp);
    const targetEndBpm = left.endBpm ?? right.bpm;
    return clampBpm(left.bpm + (targetEndBpm - left.bpm) * easing);
  }

  /**
   * 拍位置 s → 音乐内部时间 t_music(s)（单位：秒）
   */
  public beatToTimeSec(beat: number): number {
    if (!Number.isFinite(beat)) return 0;
    if (this.totalBeats <= 0 || this.lut.length === 0) {
      return beat * (60 / this.bpmAtBeat(0));
    }

    if (beat <= 0) {
      return beat * (60 / this.bpmAtBeat(0));
    }
    if (beat >= this.totalBeats) {
      const endTime = this.lut[this.lut.length - 1].timeSec;
      return endTime + (beat - this.totalBeats) * (60 / this.bpmAtBeat(this.totalBeats));
    }

    const idx = this.findLutIndexByBeat(beat);
    const base = this.lut[idx];
    if (beat === base.beat) {
      return base.timeSec;
    }
    return base.timeSec + this.integrateDuration(base.beat, beat);
  }

  /**
   * 音乐内部时间 t_music → 拍位置 s（往返误差严格小于 0.01ms）
   */
  public timeSecToBeat(timeSec: number): number {
    if (!Number.isFinite(timeSec)) return 0;
    if (this.totalBeats <= 0 || this.lut.length === 0) {
      return timeSec * (this.bpmAtBeat(0) / 60);
    }

    if (timeSec <= 0) {
      return timeSec * (this.bpmAtBeat(0) / 60);
    }
    const endSample = this.lut[this.lut.length - 1];
    if (timeSec >= endSample.timeSec) {
      return this.totalBeats + (timeSec - endSample.timeSec) * (this.bpmAtBeat(this.totalBeats) / 60);
    }

    // 在查找表内二分定位相邻两个采样点，随后用牛顿迭代结合区间二分高精度反求
    let loIdx = 0;
    let hiIdx = this.lut.length - 1;
    while (loIdx + 1 < hiIdx) {
      const mid = (loIdx + hiIdx) >> 1;
      if (this.lut[mid].timeSec <= timeSec) {
        loIdx = mid;
      } else {
        hiIdx = mid;
      }
    }

    const s0 = this.lut[loIdx];
    const s1 = this.lut[loIdx + 1];
    if (timeSec === s0.timeSec) return s0.beat;
    if (timeSec === s1.timeSec) return s1.beat;

    let loBeat = s0.beat;
    let hiBeat = s1.beat;
    const ratio = (timeSec - s0.timeSec) / (s1.timeSec - s0.timeSec);
    let beat = loBeat + ratio * (hiBeat - loBeat);

    for (let i = 0; i < 12; i++) {
      const tCur = s0.timeSec + this.integrateDuration(s0.beat, beat);
      const err = tCur - timeSec;
      if (Math.abs(err) < 1e-9) {
        return beat;
      }
      if (err < 0) {
        loBeat = beat;
      } else {
        hiBeat = beat;
      }
      const dtDs = 60 / this.bpmAtBeat(beat);
      const nextNewton = beat - err / dtDs;
      beat = nextNewton > loBeat && nextNewton < hiBeat ? nextNewton : 0.5 * (loBeat + hiBeat);
    }

    return beat;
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
        m.durationBeats = numerator * (4 / denominator);
      }
    }

    this.recomputeMeasureStarts();
    this.unlockAnchorsAfterBeat(this.getBarStartBeat(fromMeasureIndex));
    this.rebuildLookupTable();
  }

  /**
   * 更新首个 BPM 关键帧（或插入初始速度），并顺延解锁下游时间锚点
   */
  public setInitialBpm(bpm: number): void {
    const safeBpm = clampBpm(bpm);
    if (this.keyframes.length === 0) {
      this.keyframes.push({
        id: 'kf-initial',
        beat: 0,
        bpm: safeBpm,
        modeToNext: 'step',
        bezierToNext: { ...BEZIER_PRESETS.linear }
      });
    } else {
      this.keyframes[0].bpm = safeBpm;
    }
    this.unlockAnchorsAfterBeat(0);
    this.rebuildLookupTable();
  }

  /**
   * 在指定拍位插入或就地更新速度关键帧，并解锁该拍点下游时间锚点使其按新速度自然顺延
   */
  public upsertTempoKeyframe(params: {
    beat: number;
    bpm: number;
    modeToNext?: TempoSegmentMode;
    bezierToNext?: BezierControlPoints;
  }): string {
    const clampedBeat = Math.min(this.totalBeats, Math.max(0, Number.isFinite(params.beat) ? params.beat : 0));
    const safeBpm = clampBpm(params.bpm);
    const existing = this.keyframes.find((k) => Math.abs(k.beat - clampedBeat) < 1e-4);

    if (existing) {
      const existingIdx = this.keyframes.indexOf(existing);
      existing.bpm = safeBpm;
      if (params.modeToNext !== undefined) {
        existing.modeToNext = params.modeToNext;
        existing.bezierToNext = getPresetOrCustomBezier(params.modeToNext, params.bezierToNext);
        if (params.modeToNext === 'step') {
          existing.endBpm = undefined;
        }
      } else if (params.bezierToNext !== undefined) {
        existing.bezierToNext = clampBezierControlPoints(params.bezierToNext);
      }
      this.unlockAnchorsAfterBeat(existing.beat);
      // 若前序关键帧与本节点之间无锁定时间锚点，清除独立右端点使音乐关键帧自然衔接
      const prevKf = existingIdx > 0 ? this.keyframes[existingIdx - 1] : null;
      if (prevKf && prevKf.endBpm !== undefined) {
        const hasAnchorBetween = this.anchors.some((a) => {
          const ab = this.getBarStartBeat(a.measureIndex);
          return ab > prevKf.beat + 1e-6 && ab <= existing.beat + 1e-6;
        });
        if (!hasAnchorBetween) {
          prevKf.endBpm = undefined;
        }
      }
      this.rebuildLookupTable();
      return existing.id;
    }

    let suffix = 0;
    const baseId = `kf-${Math.round(clampedBeat * 1000)}`;
    let nextId = baseId;
    while (this.keyframes.some((k) => k.id === nextId)) {
      suffix += 1;
      nextId = `${baseId}-${suffix}`;
    }

    const modeToNext = params.modeToNext ?? 'step';
    this.keyframes.push({
      id: nextId,
      beat: clampedBeat,
      bpm: safeBpm,
      modeToNext,
      bezierToNext: getPresetOrCustomBezier(modeToNext, params.bezierToNext)
    });
    this.keyframes.sort((a, b) => a.beat - b.beat);
    this.unlockAnchorsAfterBeat(clampedBeat);
    this.rebuildLookupTable();
    return nextId;
  }

  /**
   * 删除指定中途速度关键帧（起始根节点 beat === 0 或仅剩一个节点时禁止删除）
   */
  public deleteTempoKeyframe(keyframeId: string): boolean {
    if (this.keyframes.length <= 1) return false;
    const target = this.keyframes.find((k) => k.id === keyframeId);
    if (!target || target.beat <= 1e-4) return false;

    this.keyframes = this.keyframes.filter((k) => k.id !== keyframeId);
    this.unlockAnchorsAfterBeat(target.beat);
    this.rebuildLookupTable();
    return true;
  }

  /**
   * 以 1ms 精度设置外部音频相对 0.000s 的偏移时间
   */
  public setAudioOffsetSec(offsetSec: number): void {
    if (!Number.isFinite(offsetSec)) return;
    this.audioOffsetSec = Math.round(offsetSec * 1000) / 1000;
  }

  /**
   * 在 [W] 小节线对轨模式下拖拽或编辑小节线绝对时刻，建立时间锚点并联动重算邻接速度
   */
  public applyBarlineAnchorDrag(measureIndex: number, targetTimeSec: number): void {
    if (measureIndex < 0 || measureIndex > this.measures.length) return;

    // 拖拽第 1 小节起始线时，本质是整体平移曲谱与外部音频的相对偏移
    if (measureIndex === 0) {
      this.audioOffsetSec -= targetTimeSec;
      return;
    }

    const barBeat = this.getBarStartBeat(measureIndex);
    const prevAnchor = this.findNearestAnchorBefore(measureIndex);
    const nextAnchor = this.findNearestAnchorAfter(measureIndex);

    const prevMeasureIdx = prevAnchor ? prevAnchor.measureIndex : 0;
    const prevBeat = this.getBarStartBeat(prevMeasureIdx);
    const prevTime = prevAnchor ? prevAnchor.targetTimeSec : 0;

    // 依据 BPM 安全上下限计算防越界允许区间
    const minLeftDur = (barBeat - prevBeat) * (60 / MAX_BPM);
    const maxLeftDur = (barBeat - prevBeat) * (60 / MIN_BPM);
    let minAllowedTime = prevTime + minLeftDur;
    let maxAllowedTime = prevTime + maxLeftDur;

    if (nextAnchor) {
      const nextBeat = this.getBarStartBeat(nextAnchor.measureIndex);
      const nextTime = nextAnchor.targetTimeSec;
      const minRightDur = (nextBeat - barBeat) * (60 / MAX_BPM);
      const maxRightDur = (nextBeat - barBeat) * (60 / MIN_BPM);
      minAllowedTime = Math.max(minAllowedTime, nextTime - maxRightDur);
      maxAllowedTime = Math.min(maxAllowedTime, nextTime - minRightDur);
    }

    if (minAllowedTime > maxAllowedTime) {
      return;
    }
    const clampedTarget = Math.min(maxAllowedTime, Math.max(minAllowedTime, targetTimeSec));

    if (this.keyframes.length === 0) {
      this.keyframes.push({
        id: 'kf-initial',
        beat: 0,
        bpm: DEFAULT_FALLBACK_BPM,
        modeToNext: 'step',
        bezierToNext: { ...BEZIER_PRESETS.linear }
      });
    }

    this.ensureKeyframeAtBeat(prevBeat);
    this.ensureKeyframeAtBeat(barBeat);
    if (nextAnchor) {
      this.ensureKeyframeAtBeat(this.getBarStartBeat(nextAnchor.measureIndex));
    }

    const newLeftDur = clampedTarget - prevTime;
    this.fitSpanDuration(prevBeat, barBeat, newLeftDur);

    if (nextAnchor) {
      const nextBeat = this.getBarStartBeat(nextAnchor.measureIndex);
      const nextTime = nextAnchor.targetTimeSec;
      const newRightDur = nextTime - clampedTarget;
      this.fitSpanDuration(barBeat, nextBeat, newRightDur);
    }

    // 先重建高精度积分查找表，再把实际积分落点写入时间锚点，杜绝基准时刻与查找表漂移
    this.rebuildLookupTable();
    const actualLandedTime = this.beatToTimeSec(barBeat);

    const existingIdx = this.anchors.findIndex((a) => a.measureIndex === measureIndex);
    if (existingIdx >= 0) {
      this.anchors[existingIdx].targetTimeSec = actualLandedTime;
    } else {
      this.anchors.push({ measureIndex, targetTimeSec: actualLandedTime });
      this.anchors.sort((a, b) => a.measureIndex - b.measureIndex);
    }
    if (nextAnchor) {
      const nextIdx = this.anchors.findIndex((a) => a.measureIndex === nextAnchor.measureIndex);
      if (nextIdx >= 0) {
        this.anchors[nextIdx].targetTimeSec = this.beatToTimeSec(
          this.getBarStartBeat(nextAnchor.measureIndex)
        );
      }
    }
  }

  /**
   * 解除某根小节线的时间锚点锁定
   */
  public unlockBarlineAnchor(measureIndex: number): void {
    this.anchors = this.anchors.filter((a) => a.measureIndex !== measureIndex);
  }

  /**
   * 在速度曲线轨更新某个关键帧后的过渡模式或贝塞尔拉杆；
   * 若处于已锁定时间锚点上游，自动重标定区间速度以维持下游锚点时刻不变
   */
  public updateBezierInSpan(
    keyframeId: string,
    modeToNext: TempoSegmentMode,
    bezierToNext: BezierControlPoints
  ): void {
    const kfIndex = this.keyframes.findIndex((k) => k.id === keyframeId);
    if (kfIndex < 0 || kfIndex >= this.keyframes.length - 1) return;

    const kf = this.keyframes[kfIndex];
    const nextAnchor = this.findNearestAnchorAfterBeat(kf.beat);

    if (!nextAnchor) {
      kf.modeToNext = modeToNext;
      kf.bezierToNext = getPresetOrCustomBezier(modeToNext, bezierToNext);
      this.rebuildLookupTable();
      return;
    }

    const prevAnchor = this.findNearestAnchorAtOrBeforeBeat(kf.beat);
    const prevBeat = prevAnchor ? this.getBarStartBeat(prevAnchor.measureIndex) : 0;
    const nextBeat = this.getBarStartBeat(nextAnchor.measureIndex);

    const prevTime = this.beatToTimeSec(prevBeat);
    const oldEndTime = this.beatToTimeSec(nextBeat);
    const targetDur = oldEndTime - prevTime;

    kf.modeToNext = modeToNext;
    kf.bezierToNext = getPresetOrCustomBezier(modeToNext, bezierToNext);
    this.ensureKeyframeAtBeat(prevBeat);
    this.ensureKeyframeAtBeat(nextBeat);
    this.fitSpanDuration(prevBeat, nextBeat, targetDur);
    this.rebuildLookupTable();
  }

  /**
   * 计算开头预备拍窗口：默认按开头拍号敲满 1 整小节，兼容弱起小节
   */
  public computeCountInWindow(countInBars = 1, customBeats?: number): CountInWindow {
    const first = this.measures[0];
    const num = first ? first.numerator : 4;
    const den = first ? first.denominator : 4;
    const beatsPerFullBar = num * (4 / den);
    const countInBeats = customBeats !== undefined ? Math.max(1, customBeats) : Math.max(1, countInBars) * beatsPerFullBar;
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
    let startMeasureIdx = 0;
    for (let i = 0; i < this.measures.length; i++) {
      if (this.measures[i].startBeat <= segmentStartBeat + 1e-6) {
        startMeasureIdx = i;
      } else {
        break;
      }
    }
    const leadInMeasureIdx = Math.max(0, startMeasureIdx - 1);
    const startBeat = this.measures[leadInMeasureIdx]?.startBeat ?? 0;
    const endBeat = Math.min(this.totalBeats, segmentEndBeat + 1);
    return { startBeat, endBeat };
  }

  private unlockAnchorsAfterBeat(beat: number): void {
    this.anchors = this.anchors.filter((a) => this.getBarStartBeat(a.measureIndex) <= beat + 1e-6);
  }

  private recomputeMeasureStarts(): void {
    let cursorBeat = 0;
    for (let i = 0; i < this.measures.length; i++) {
      this.measures[i].measureIndex = i;
      this.measures[i].startBeat = cursorBeat;
      cursorBeat += this.measures[i].durationBeats;
    }
    this.totalBeats = cursorBeat;
  }

  private rebuildLookupTable(): void {
    const breakPoints = new Set<number>([0, this.totalBeats]);
    for (const m of this.measures) {
      if (m.startBeat >= 0 && m.startBeat <= this.totalBeats) {
        breakPoints.add(m.startBeat);
      }
    }
    for (const kf of this.keyframes) {
      if (kf.beat >= 0 && kf.beat <= this.totalBeats) {
        breakPoints.add(kf.beat);
      }
    }

    const sortedBreaks = Array.from(breakPoints).sort((a, b) => a - b);
    const samples: LutSample[] = [{ beat: 0, timeSec: 0 }];
    let accTime = 0;

    for (let i = 0; i < sortedBreaks.length - 1; i++) {
      const a = sortedBreaks[i];
      const b = sortedBreaks[i + 1];
      const span = b - a;
      if (span <= 1e-9) continue;

      const steps = Math.max(1, Math.ceil(span / MAX_LUT_STEP_BEATS));
      const h = span / steps;
      for (let step = 0; step < steps; step++) {
        const subA = a + step * h;
        const subB = step === steps - 1 ? b : a + (step + 1) * h;
        accTime += this.integrateDuration(subA, subB);
        samples.push({ beat: subB, timeSec: accTime });
      }
    }

    this.lut = samples;
  }

  private integrateDuration(beatA: number, beatB: number): number {
    if (beatB <= beatA) return 0;
    const mid = 0.5 * (beatA + beatB);
    const half = 0.5 * (beatB - beatA);
    let sum = 0;
    for (let i = 0; i < 8; i++) {
      const xi = mid + half * GL8_NODES[i];
      sum += GL8_WEIGHTS[i] * (60 / this.bpmAtBeat(xi));
    }
    return half * sum;
  }

  private findLutIndexByBeat(beat: number): number {
    let lo = 0;
    let hi = this.lut.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.lut[mid].beat <= beat) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  private ensureKeyframeAtBeat(beat: number): void {
    const existing = this.keyframes.find((k) => Math.abs(k.beat - beat) < 1e-6);
    if (existing) return;

    const splitBpm = this.bpmAtBeat(beat);
    let prevKf: TempoKeyframe | null = null;
    let nextKf: TempoKeyframe | null = null;
    for (const kf of this.keyframes) {
      if (kf.beat < beat) {
        prevKf = kf;
      } else if (!nextKf && kf.beat > beat) {
        nextKf = kf;
      }
    }

    if (prevKf && prevKf.modeToNext !== 'step') {
      const origTargetBpm = prevKf.endBpm ?? (nextKf ? nextKf.bpm : prevKf.bpm);
      prevKf.endBpm = splitBpm;
      this.keyframes.push({
        id: `kf-split-${beat.toFixed(4)}`,
        beat,
        bpm: splitBpm,
        endBpm: origTargetBpm,
        modeToNext: prevKf.modeToNext,
        bezierToNext: { ...prevKf.bezierToNext }
      });
    } else {
      this.keyframes.push({
        id: `kf-split-${beat.toFixed(4)}`,
        beat,
        bpm: splitBpm,
        modeToNext: 'step',
        bezierToNext: { ...BEZIER_PRESETS.linear }
      });
    }
    this.keyframes.sort((a, b) => a.beat - b.beat);
  }

  /**
   * 通过区间二分精准缩放 [startBeat, endBeat) 内关键帧 BPM 与独立右端点 endBpm，
   * 使该段积分时长严格等于 targetDur 且绝不反过来破坏相邻右区间的起点速度
   */
  private fitSpanDuration(startBeat: number, endBeat: number, targetDur: number): void {
    const targets = this.keyframes
      .map((kf, idx) => ({ kf, idx }))
      .filter(({ kf }) => kf.beat >= startBeat - 1e-6 && kf.beat < endBeat - 1e-6)
      .map(({ kf, idx }) => {
        const rightKf = this.keyframes[idx + 1];
        const baseEndBpm = kf.endBpm ?? (rightKf ? rightKf.bpm : kf.bpm);
        return {
          kf,
          baseBpm: kf.bpm,
          baseEndBpm
        };
      });
    if (targets.length === 0 || targetDur <= 0) return;

    const evalDur = (alpha: number): number => {
      for (const item of targets) {
        item.kf.bpm = clampBpm(item.baseBpm * alpha);
        if (item.kf.modeToNext !== 'step') {
          item.kf.endBpm = clampBpm(item.baseEndBpm * alpha);
        }
      }
      return this.integrateSpanExact(startBeat, endBeat);
    };

    // alpha 越大 -> BPM 越高 -> 耗时越短（单调递减函数）
    let lo = MIN_BPM / MAX_BPM;
    let hi = MAX_BPM / MIN_BPM;
    if (evalDur(lo) <= targetDur) return;
    if (evalDur(hi) >= targetDur) return;

    for (let i = 0; i < 36; i++) {
      const mid = 0.5 * (lo + hi);
      const dur = evalDur(mid);
      if (Math.abs(dur - targetDur) < 1e-9) {
        break;
      }
      if (dur > targetDur) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
  }

  private integrateSpanExact(startBeat: number, endBeat: number): number {
    const points = [startBeat];
    for (const kf of this.keyframes) {
      if (kf.beat > startBeat + 1e-6 && kf.beat < endBeat - 1e-6) {
        points.push(kf.beat);
      }
    }
    points.push(endBeat);

    let total = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const steps = Math.max(1, Math.ceil((b - a) / MAX_LUT_STEP_BEATS));
      const h = (b - a) / steps;
      for (let s = 0; s < steps; s++) {
        const subA = a + s * h;
        const subB = s === steps - 1 ? b : a + (s + 1) * h;
        total += this.integrateDuration(subA, subB);
      }
    }
    return total;
  }

  private findNearestAnchorBefore(measureIndex: number): BarlineTimeAnchor | null {
    let found: BarlineTimeAnchor | null = null;
    for (const a of this.anchors) {
      if (a.measureIndex < measureIndex) found = a;
    }
    return found;
  }

  private findNearestAnchorAfter(measureIndex: number): BarlineTimeAnchor | null {
    for (const a of this.anchors) {
      if (a.measureIndex > measureIndex) return a;
    }
    return null;
  }

  private findNearestAnchorAtOrBeforeBeat(beat: number): BarlineTimeAnchor | null {
    let found: BarlineTimeAnchor | null = null;
    for (const a of this.anchors) {
      if (this.getBarStartBeat(a.measureIndex) <= beat + 1e-6) {
        found = a;
      }
    }
    return found;
  }

  private findNearestAnchorAfterBeat(beat: number): BarlineTimeAnchor | null {
    for (const a of this.anchors) {
      if (this.getBarStartBeat(a.measureIndex) > beat + 1e-6) {
        return a;
      }
    }
    return null;
  }
}
