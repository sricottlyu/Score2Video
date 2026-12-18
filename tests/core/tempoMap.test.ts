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

describe('TempoMapEngine 速度映射与局部对轨', () => {
  it('固定 BPM 下节拍与时间转换精确且负时间外推正确', () => {
    const measures = createStandardMeasures(4); // 16 拍
    const keyframes: TempoKeyframe[] = [
      {
        id: 'kf-0',
        beat: 0,
        rightBpm: 120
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
        rightBpm: 60
      },
      {
        id: 'kf-1',
        beat: 8,
        leftBpm: 120,
        rightBpm: 120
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
        { id: 'kf-0', beat: 0, rightBpm: 120 }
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

  function standard() {
    const engine = new TempoMapEngine({ measures: createStandardMeasures(4), keyframes: [] });
    const id = engine.insertKeyframe(8);
    return { engine, id };
  }

  it('点操作只改入速，段操作同步后段，跳变处采用右速度', () => {
    const { engine, id } = standard();
    engine.editSpeed(id, 'left', 'point', 160);
    expect(engine.bpmAtBeat(4)).toBe(140);
    expect(engine.bpmAtBeat(8)).toBe(120);
    expect(engine.editSpeed(id, 'left', 'span', 100)).toBe(false);
    expect(engine.getScoreEndTimeSec()).toBeCloseTo(7.45218, 4);
    engine.editSpeed(id, 'right', 'span', 160);
    expect(engine.getScoreEndTimeSec()).toBeCloseTo(6.45218, 4);
  });

  for (const left of ['span', 'point'] as const) {
    for (const right of ['keep', 'span', 'point'] as const) {
      it('对轨至 3.5 秒，左 ' + left + ' 右 ' + right, () => {
        const { engine } = standard();
        engine.alignBarline(2, 3.5, { left, right });
        const [a, b, c] = engine.getKeyframes();
        expect(engine.beatToTimeSec(8)).toBeCloseTo(3.5, 8);
        expect(engine.beatToTimeSec(16)).toBeCloseTo(right === 'keep' ? 7.5 : 8, 8);
        expect(a.rightBpm).toBeCloseTo(left === 'span' ? 480 / 3.5 : 120, 7);
        expect(b.leftBpm).toBeCloseTo(left === 'span' ? 480 / 3.5 : 155.84544, 4);
        expect(b.rightBpm).toBeCloseTo(right === 'keep' ? 120 : right === 'point' ? 94.35958 : 480 / 4.5, 4);
        expect(c.leftBpm).toBeCloseTo(right === 'span' ? 480 / 4.5 : 120, 7);
      });
    }
  }

  it.each([
    { x1: 0.1, y1: 0.85, x2: 0.22, y2: 1 },
    { x1: 0.98, y1: 0.15, x2: 0.02, y2: 0.9 },
    { x1: 0.25, y1: 1, x2: 0.75, y2: 0 }
  ])('原地加点精确分割自定义曲线，反查和复插均不改变演奏 %o', cp => {
    const { engine, id } = standard();
    engine.editSpeed(id, 'left', 'point', 230);
    const [a] = engine.getKeyframes();
    engine.setCurve(a.id, 'customBezier', cp);
    const samples = Array.from({length: 101}, (_, i) => {
      const beat = i * 0.08;
      return { beat, bpm: engine.bpmAtBeat(beat), time: engine.beatToTimeSec(beat) };
    });
    const split = engine.insertKeyframe(3.75);
    expect(engine.insertKeyframe(3.75)).toBe(split);
    for (const { beat, bpm, time } of samples) {
      expect(engine.bpmAtBeat(beat)).toBeCloseTo(bpm, 7);
      expect(engine.timeSecToBeat(time)).toBeCloseTo(beat, 7);
      expect(engine.beatToTimeSec(beat)).toBeCloseTo(time, 7);
    }
  });

  it('曲线记忆只属于本段，删除后清除记忆并按外端速度合并', () => {
    const { engine, id } = standard();
    engine.editSpeed(id, 'right', 'point', 180);
    engine.setCurve(id, 'easeOut');
    engine.editSpeed(id, 'right', 'point', 120);
    expect(engine.bpmAtBeat(12)).toBe(120);
    engine.editSpeed(id, 'right', 'point', 80);
    expect(engine.bpmAtBeat(12)).toBeGreaterThan(100);
    engine.editSpeed('start', 'right', 'point', 100);
    engine.setCurve('start', 'easeIn');
    expect(engine.deleteTempoKeyframe(id)).toBe(true);
    expect(engine.getKeyframes()[0].curveToNext).toBeUndefined();
    expect(engine.bpmAtBeat(8)).toBe(110);
    expect(engine.deleteTempoKeyframe('start')).toBe(false);
    expect(engine.deleteTempoKeyframe('end')).toBe(false);
  });

  it('首线锁定、末线可调、手动节点保护前段，速度越界时限制拖动', () => {
    const { engine } = standard();
    const options = { left: 'point', right: 'span' } as const;
    expect(engine.alignBarline(0, 1, options)).toBeNull();
    expect(engine.alignBarline(3, -10, options)?.limited).toBe(true);
    expect(engine.beatToTimeSec(8)).toBe(4);
    expect(engine.beatToTimeSec(16)).toBeCloseTo(8, 7);
    expect(engine.getKeyframes()[2].leftBpm).toBeCloseTo(500);
    engine.alignBarline(4, 9, {left:'span', right:'keep'});
    expect(engine.getScoreEndTimeSec()).toBeCloseTo(9, 7);
  });

  it('连续 40 步往返拖动不漂移，渐变段回退为点操作，试听保留助跑', () => {
    const { engine, id } = standard();
    engine.editSpeed(id, 'left', 'point', 150);
    engine.setCurve('start','easeIn');
    const t = engine.beatToTimeSec(8);
    const end = engine.getScoreEndTimeSec();
    for (let i = 0; i < 40; i++) {
      const target = t + Math.sin(i) / 4;
      engine.alignBarline(2, target, {left:'span', right:'point'});
      expect(engine.beatToTimeSec(8)).toBeCloseTo(target, 7);
      expect(engine.getScoreEndTimeSec()).toBeCloseTo(end, 7);
      expect(engine.bpmAtBeat(0)).toBe(120);
    }
    expect(engine.computeAuditionWindow(8,12)).toEqual({startBeat:4,endBeat:13});
  });

  it('复现 191.69 与 138 的突变，再单改左速度可以编辑真实渐慢曲线', () => {
    const engine = new TempoMapEngine({
      measures: createStandardMeasures(6), keyframes: [{ id: 'first', beat: 0, rightBpm: 138 }]
    });
    const result = engine.alignBarline(3, 3.756, { left: 'span', right: 'keep' })!;
    expect(engine.bpmAtBeat(6)).toBeCloseTo(191.69, 2);
    expect(engine.bpmAtBeat(12)).toBe(138);
    expect(engine.setCurve('first', 'easeIn')).toBe(false);
    engine.editSpeed(result.id, 'left', 'point', 138);
    const mid = engine.bpmAtBeat(6);
    expect(mid).toBeCloseTo((720 / 3.756 + 138) / 2, 6);
    engine.setCurve('first', 'easeIn');
    expect(engine.bpmAtBeat(6)).toBeGreaterThan(mid);
    engine.setCurve('first', 'customBezier', { x1: 0.1, y1: 0.9, x2: 0.8, y2: 1 });
    expect(engine.bpmAtBeat(6)).toBeLessThan(mid);
    expect(engine.getKeyframes()[0].curveToNext?.preset).toBe('easeIn');
    expect(engine.bpmAtBeat(12)).toBe(138);
  });

  it('不在小节线的手动点也保护前段，变拍后保持小节内比例', () => {
    const { engine } = standard();
    const id = engine.insertKeyframe(5.5);
    engine.alignBarline(2, 4.25, { left: 'span', right: 'keep' });
    expect(engine.beatToTimeSec(5.5)).toBeCloseTo(2.75, 8);
    expect(engine.beatToTimeSec(8)).toBeCloseTo(4.25, 8);
    engine.applyTimeSignatureOverride(0, 6, 8);
    expect(engine.getKeyframes().find(k => k.id === id)?.beat).toBe(4.125);
    expect(engine.getKeyframes().at(-1)?.beat).toBe(12);
  });

  it('删除等速外端之间的节点后不沿用原有的任一曲线记忆', () => {
    const { engine, id } = standard();
    engine.editSpeed(id, 'left', 'point', 165);
    engine.editSpeed(id, 'right', 'point', 90);
    engine.setCurve('start', 'easeOut');
    engine.setCurve(id, 'easeIn');
    engine.deleteTempoKeyframe(id);
    expect(engine.getKeyframes()[0].curveToNext).toBeUndefined();
    expect(engine.bpmAtBeat(8)).toBe(120);
    engine.editSpeed('end', 'left', 'point', 160);
    expect(engine.bpmAtBeat(8)).toBe(140);
  });
});
