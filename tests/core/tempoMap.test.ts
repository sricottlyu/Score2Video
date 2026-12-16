import { describe, expect, it } from 'vitest';
import {
  BEZIER_PRESETS,
  clampBezierControlPoints,
  evaluateCubicBezierEasing
} from '@core/tempo/cubicBezier';
import {
  TempoMapEngine,
  type MeasureTimingInfo,
  type TempoKeyframe
} from '@core/tempo/tempoMap';

// 构建标准 4/4 拍测试小节数组
function createStandardMeasures(count: number, numerator = 4, denominator = 4): MeasureTimingInfo[] {
  const durationBeats = numerator * (4 / denominator);
  return Array.from({ length: count }, (_, idx) => ({
    measureIndex: idx,
    originalBarNumber: idx + 1,
    startBeat: idx * durationBeats,
    durationBeats,
    numerator,
    denominator,
    isPickup: false
  }));
}

describe('cubicBezier 缓动函数', () => {
  it('钳位横坐标 x1/x2 至 [0, 1] 以保证曲线单调性', () => {
    const clamped = clampBezierControlPoints({ x1: -0.5, y1: 0.2, x2: 1.8, y2: 0.9 });
    expect(clamped.x1).toBe(0);
    expect(clamped.x2).toBe(1);
    expect(evaluateCubicBezierEasing(0, clamped)).toBe(0);
    expect(evaluateCubicBezierEasing(1, clamped)).toBe(1);
  });

  it('线性、先慢后快与先快后慢三种预设曲线符合单调特征', () => {
    expect(evaluateCubicBezierEasing(0.5, BEZIER_PRESETS.linear)).toBeCloseTo(0.5, 6);
    expect(evaluateCubicBezierEasing(0.5, BEZIER_PRESETS.easeIn)).toBeLessThan(0.5);
    expect(evaluateCubicBezierEasing(0.5, BEZIER_PRESETS.easeOut)).toBeGreaterThan(0.5);
  });
});

describe('TempoMapEngine 速度映射与时间锚点求解', () => {
  it('固定 BPM 下节拍与时间转换精确且负时间外推正确', () => {
    const measures = createStandardMeasures(4); // 16 拍
    const keyframes: TempoKeyframe[] = [
      {
        id: 'kf-0',
        beat: 0,
        bpm: 120,
        modeToNext: 'step',
        bezierToNext: BEZIER_PRESETS.linear
      }
    ];

    const engine = new TempoMapEngine({ measures, keyframes });
    expect(engine.beatToTimeSec(0)).toBe(0);
    expect(engine.beatToTimeSec(4)).toBeCloseTo(2.0, 6);
    expect(engine.beatToTimeSec(16)).toBeCloseTo(8.0, 6);
    expect(engine.beatToTimeSec(-4)).toBeCloseTo(-2.0, 6);
    expect(engine.timeSecToBeat(5.5)).toBeCloseTo(11.0, 6);
  });

  it('连续线性渐快（60 → 120 BPM）积分及往返误差严格小于 0.01ms', () => {
    const measures = createStandardMeasures(4);
    const keyframes: TempoKeyframe[] = [
      {
        id: 'kf-0',
        beat: 0,
        bpm: 60,
        modeToNext: 'linear',
        bezierToNext: BEZIER_PRESETS.linear
      },
      {
        id: 'kf-1',
        beat: 8,
        bpm: 120,
        modeToNext: 'step',
        bezierToNext: BEZIER_PRESETS.linear
      }
    ];

    const engine = new TempoMapEngine({ measures, keyframes });
    // 解析积分结果：∫_0^8 60 / (60 + 7.5s) ds = 8 * ln(2) ≈ 5.545177444s
    const expectedAtBeat8 = 8 * Math.log(2);
    expect(Math.abs(engine.beatToTimeSec(8) - expectedAtBeat8)).toBeLessThan(1e-5);

    for (const beat of [0.5, 2.3, 4, 6.75, 8, 12.25]) {
      const t = engine.beatToTimeSec(beat);
      const roundTripBeat = engine.timeSecToBeat(t);
      const roundTripTime = engine.beatToTimeSec(roundTripBeat);
      expect(Math.abs(roundTripTime - t)).toBeLessThan(1e-5); // < 0.01ms
    }
  });

  it('中途修改拍号保持与谱面小节 1:1 绑定并即时重算拍长，且支持弱起小节', () => {
    const measures = createStandardMeasures(4);
    measures[0] = {
      measureIndex: 0,
      originalBarNumber: 0,
      startBeat: 0,
      durationBeats: 1,
      numerator: 4,
      denominator: 4,
      isPickup: true,
      actualBeats: 1
    };

    const engine = new TempoMapEngine({
      measures,
      keyframes: [
        { id: 'kf-0', beat: 0, bpm: 120, modeToNext: 'step', bezierToNext: BEZIER_PRESETS.linear }
      ]
    });

    engine.applyTimeSignatureOverride(2, 6, 8); // 第 3 小节起改为 6/8 拍（每小节 3 四分音符拍）
    const updated = engine.getMeasures();
    expect(updated).toHaveLength(4); // 严格 1:1 小节数
    expect(updated[0].durationBeats).toBe(1); // 弱起保留实际 1 拍
    expect(updated[1].startBeat).toBe(1);
    expect(updated[1].durationBeats).toBe(4);
    expect(updated[2].startBeat).toBe(5);
    expect(updated[2].durationBeats).toBe(3);
    expect(updated[3].startBeat).toBe(8);
    expect(updated[3].durationBeats).toBe(3);

    const countIn = engine.computeCountInWindow(1);
    expect(countIn.countInBeats).toBe(4); // 弱起按完整开头拍号敲 1 整小节
    expect(countIn.preStartSec).toBeCloseTo(-2.0, 6);
  });

  it('[W] 拖拽小节线：无下游锚点时反推上段 BPM 并顺延下游；夹在双锚点之间时下游锚点纹丝不动', () => {
    const measures = createStandardMeasures(4); // 每小节 4 拍，共 16 拍
    const engine = new TempoMapEngine({
      measures,
      keyframes: [
        { id: 'kf-0', beat: 0, bpm: 120, modeToNext: 'step', bezierToNext: BEZIER_PRESETS.linear }
      ]
    });

    // 原先第 3 小节线（index=2, beat=8）在 4.0s，拖到 5.0s（前两小节耗时 5s -> BPM 变为 96）
    engine.applyBarlineAnchorDrag(2, 5.0);
    expect(engine.beatToTimeSec(8)).toBeCloseTo(5.0, 5);
    expect(engine.bpmAtBeat(0)).toBeCloseTo(96, 4);
    expect(engine.bpmAtBeat(8)).toBeCloseTo(120, 4); // 下游保持原 120 BPM 顺延
    expect(engine.beatToTimeSec(16)).toBeCloseTo(9.0, 5); // 第 5 秒起再走 8 拍（4 秒）

    // 接着把第 2 小节线（index=1, beat=4）拖到 2.0s（夹在 0s 与锁定锚点 5.0s 之间）
    engine.applyBarlineAnchorDrag(1, 2.0);
    expect(engine.beatToTimeSec(4)).toBeCloseTo(2.0, 5);
    expect(engine.beatToTimeSec(8)).toBeCloseTo(5.0, 5); // 下游锚点纹丝不动
    expect(engine.beatToTimeSec(16)).toBeCloseTo(9.0, 5);
  });

  it('在锚点区间内调整贝塞尔曲线时严格维持下游锁定锚点时刻不变，且局部试听带 1 小节助跑', () => {
    const measures = createStandardMeasures(6);
    const engine = new TempoMapEngine({
      measures,
      keyframes: [
        { id: 'kf-0', beat: 0, bpm: 120, modeToNext: 'step', bezierToNext: BEZIER_PRESETS.linear },
        { id: 'kf-1', beat: 8, bpm: 120, modeToNext: 'linear', bezierToNext: BEZIER_PRESETS.linear },
        { id: 'kf-2', beat: 16, bpm: 80, modeToNext: 'step', bezierToNext: BEZIER_PRESETS.linear }
      ],
      anchors: [{ measureIndex: 4, targetTimeSec: 8.8 }] // 锁定第 5 小节线（beat=16）
    });
    const anchoredTimeBefore = engine.beatToTimeSec(16);

    engine.updateBezierInSpan('kf-1', 'easeIn', BEZIER_PRESETS.easeIn);
    expect(engine.beatToTimeSec(16)).toBeCloseTo(anchoredTimeBefore, 4);

    const audition = engine.computeAuditionWindow(8, 16);
    expect(audition.startBeat).toBe(4); // 自动往前带 1 小节助跑（第 2 小节起点 beat=4）
    expect(audition.endBeat).toBe(17); // 播完变速段后延 1 拍
  });

  it('增删改中途 BPM 关键帧自动顺延并解锁下游锁定锚点，且禁止删除起始节点', () => {
    const measures = createStandardMeasures(5); // 20 拍
    const engine = new TempoMapEngine({
      measures,
      keyframes: [
        { id: 'kf-0', beat: 0, bpm: 120, modeToNext: 'step', bezierToNext: BEZIER_PRESETS.linear }
      ],
      anchors: [
        { measureIndex: 1, targetTimeSec: 2.0 },
        { measureIndex: 4, targetTimeSec: 8.0 }
      ]
    });

    // 在第 3 小节起点（beat=8）插入 60 BPM 关键帧 -> 下游第 5 小节锁定锚点（measureIndex=4）应自动解锁，上游保留
    const newId = engine.upsertTempoKeyframe({ beat: 8, bpm: 60, modeToNext: 'linear' });
    expect(engine.getKeyframes()).toHaveLength(2);
    expect(engine.getAnchors().map((a) => a.measureIndex)).toEqual([1]);
    expect(engine.beatToTimeSec(16)).toBeCloseTo(4 + 8, 5); // 前 8 拍 4s + 第 8..16 拍按 60 BPM 耗时 8s

    // 原位更新同一拍点不产生重复节点
    const sameId = engine.upsertTempoKeyframe({ beat: 8, bpm: 240 });
    expect(sameId).toBe(newId);
    expect(engine.getKeyframes()).toHaveLength(2);
    expect(engine.bpmAtBeat(8)).toBe(240);

    // 起始根节点不允许删除，中途节点可正常删除
    expect(engine.deleteTempoKeyframe('kf-0')).toBe(false);
    expect(engine.deleteTempoKeyframe(newId)).toBe(true);
    expect(engine.getKeyframes()).toHaveLength(1);
    expect(engine.beatToTimeSec(16)).toBeCloseTo(8.0, 5);

    engine.setAudioOffsetSec(-1.2346);
    expect(engine.getAudioOffsetSec()).toBe(-1.235);
  });

  it('含连续线性与贝塞尔渐变段的曲谱在双锚点间连续 40 步往返拖拽小节线不发生瞬移或 500/10 BPM 抖动震荡', () => {
    const measures = createStandardMeasures(6); // 24 拍
    const engine = new TempoMapEngine({
      measures,
      keyframes: [
        { id: 'kf-0', beat: 0, bpm: 120, modeToNext: 'linear', bezierToNext: BEZIER_PRESETS.linear },
        { id: 'kf-1', beat: 12, bpm: 180, modeToNext: 'customBezier', bezierToNext: { x1: 0.3, y1: 0.1, x2: 0.7, y2: 0.9 } },
        { id: 'kf-2', beat: 20, bpm: 100, modeToNext: 'step', bezierToNext: BEZIER_PRESETS.linear }
      ]
    });

    // 先把第 6 小节线（index=5, beat=20）锁定在 8.5s 作为下游锚点
    engine.applyBarlineAnchorDrag(5, 8.5);
    const anchoredTimeAtBar5 = engine.beatToTimeSec(20);
    expect(anchoredTimeAtBar5).toBeCloseTo(8.5, 4);

    // 接着在第 4 小节线（index=3, beat=12，恰好落在 linear 与 customBezier 交界处）连续左右来回拉扯 40 次
    for (let step = 0; step < 40; step++) {
      const target = 4.6 + Math.sin(step * 0.35) * 0.65;
      engine.applyBarlineAnchorDrag(3, target);

      const landed = engine.beatToTimeSec(12);
      const downstream = engine.beatToTimeSec(20);
      expect(Math.abs(landed - target)).toBeLessThan(1e-4);
      expect(Math.abs(downstream - anchoredTimeAtBar5)).toBeLessThan(1e-4);

      for (const kf of engine.getKeyframes()) {
        expect(kf.bpm).toBeGreaterThan(20);
        expect(kf.bpm).toBeLessThan(450);
      }
    }
  });
});
