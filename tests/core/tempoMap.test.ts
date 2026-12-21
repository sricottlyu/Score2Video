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

describe('等时调速', () => {
  function createSegment(curveToNext?: TempoKeyframe['curveToNext'], bpm = 120) {
    return new TempoMapEngine({ measures: createStandardMeasures(3), keyframes: [
      { id: 'start', beat: 0, rightBpm: 90 },
      { id: 'a', beat: 4, leftBpm: 100, rightBpm: bpm, curveToNext },
      { id: 'b', beat: 8, leftBpm: bpm, rightBpm: 80 }
    ] });
  }

  it('匀速可从任一端变为渐快、渐慢或回到匀速，邻段与原时间图保持不变', () => {
    const source = createSegment();
    const engine = source.forEditing();
    engine.editSpeed('a', 'right', 'balanced', 100);
    expect(engine.getKeyframes().slice(1, 3)).toMatchObject([
      { leftBpm: 100, rightBpm: 100 }, { leftBpm: 140, rightBpm: 80 }
    ]);
    expect(engine.beatToTimeSec(6)).toBeGreaterThan(source.beatToTimeSec(6));
    engine.editSpeed('b', 'left', 'balanced', 110);
    expect(engine.getKeyframes().slice(1, 3)).toMatchObject([{ rightBpm: 130 }, { leftBpm: 110 }]);
    for (const beat of [0, 2, 4, 8, 10, 12]) {
      expect(engine.beatToTimeSec(beat)).toBeCloseTo(source.beatToTimeSec(beat), 12);
    }
    engine.editSpeed('a', 'right', 'balanced', 120);
    expect(engine.getKeyframes()).toEqual(source.getKeyframes());
  });

  it.each([false, true])('保留非对称曲线与编辑偏好，限速、转匀速都保持时长，按拍计时 %s', legacy => {
    const curve = { preset: 'easeIn' as const, custom: { x1: 0.65, y1: 0.05, x2: 0.9, y2: 0.4 },
      ...(legacy ? { legacyBeat: true as const } : { fixed: 'right' as const }) };
    const engine = createSegment(curve);
    engine.editSpeed('b', 'left', 'point', 160);
    const time = engine.beatToTimeSec(8);
    const duration = time - engine.beatToTimeSec(4);
    engine.editSpeed('a', 'right', 'balanced', 110);
    expect(engine.getKeyframes()[1].rightBpm).toBe(110);
    expect(engine.getKeyframes()[2].leftBpm).toBeGreaterThan(170);
    expect(engine.beatToTimeSec(8)).toBeCloseTo(time, 10);
    for (const speed of [500, 10, 140, 115]) {
      engine.editSpeed('a', 'right', 'balanced', speed);
      expect(engine.beatToTimeSec(8)).toBeCloseTo(time, 10);
    }
    engine.makeSegmentUniform('b', 'left', true);
    const [, a, b] = engine.getKeyframes();
    expect(a.rightBpm).toBeCloseTo(240 / duration, 10);
    expect(b.leftBpm).toBe(a.rightBpm);
    expect(a.curveToNext).toEqual(curve);
    expect(engine.beatToTimeSec(8)).toBeCloseTo(time, 10);
  });

  it('补偿端触限时反算选中端，不能单独截断补偿值而移动终点', () => {
    const slow = createSegment();
    expect(slow.editSpeed('b', 'left', 'balanced', 500)).toEqual({ limited: true });
    expect(slow.getKeyframes().slice(1, 3)).toMatchObject([{ rightBpm: 10 }, { leftBpm: 230 }]);
    const fast = createSegment(undefined, 450);
    expect(fast.editSpeed('a', 'right', 'balanced', 10)).toEqual({ limited: true });
    expect(fast.getKeyframes().slice(1, 3)).toMatchObject([{ rightBpm: 400 }, { leftBpm: 500 }]);
    expect(fast.editSpeed('start', 'left', 'balanced', 120)).toBe(false);
    expect(fast.editSpeed('end', 'right', 'balanced', 120)).toBe(false);
    expect(fast.editSpeed('a', 'right', 'balanced', NaN)).toBe(false);
  });

  it.each([false, true])('补偿曲线形状只改选中端，另一端与所有关键帧时刻固定，渐慢 %s', descending => {
    const engine = createSegment(undefined, descending ? 140 : 100);
    engine.editSpeed('b', 'left', 'point', descending ? 100 : 140);
    const original = engine.getKeyframes();
    const times = original.map(k => engine.beatToTimeSec(k.beat));
    const mid = engine.beatToTimeSec(6);
    const start = descending ? 150 : 90;
    expect(engine.editSpeed('a', 'right', 'curve', start)).toEqual({ limited: false });
    const [, a, b] = engine.getKeyframes();
    expect(a.rightBpm).toBe(start);
    expect(a.curveToNext?.custom).toBeDefined();
    expect(b).toEqual(original[2]);
    expect(engine.beatToTimeSec(6)).not.toBeCloseTo(mid, 4);
    const end = descending ? 95 : 145;
    expect(engine.editSpeed('b', 'left', 'curve', end)).toEqual({ limited: false });
    const next = engine.getKeyframes();
    expect(next[1]).toMatchObject({ leftBpm: 100, rightBpm: start });
    expect(next[2]).toMatchObject({ leftBpm: end, rightBpm: 80 });
    original.forEach((k, i) => expect(engine.beatToTimeSec(k.beat)).toBeCloseTo(times[i], 11));
  });

  it('曲线补偿不越过平均速度和可行面积边界，重复触限不会改变曲线或固定模式', () => {
    const engine = createSegment({ preset: 'linear', fixed: 'left' }, 100);
    engine.editSpeed('b', 'left', 'point', 140);
    const end = engine.getScoreEndTimeSec();
    expect(engine.editSpeed('a', 'right', 'curve', 175)).toEqual({ limited: true });
    const limited = engine.getKeyframes()[1];
    expect(limited.rightBpm).toBeCloseTo(140 - 20 / 0.95, 11);
    expect(limited.curveToNext).toMatchObject({ preset: 'linear', fixed: 'left' });
    engine.editSpeed('a', 'right', 'curve', 500);
    expect(engine.getKeyframes()[1]).toEqual(limited);
    expect(engine.editSpeed('a', 'right', 'curve', 0)).toEqual({ limited: true });
    expect(engine.getKeyframes()[1].rightBpm).toBe(10);
    expect(engine.getKeyframes()[2].leftBpm).toBe(140);
    expect(engine.getScoreEndTimeSec()).toBeCloseTo(end, 10);
  });

  it('匀速和旧版按拍段不能暗改另一端，显式转换后可补偿曲线', () => {
    for (const legacy of [false, true]) {
      const engine = createSegment(legacy ? { preset: 'easeOut', legacyBeat: true } : undefined);
      if (legacy) engine.editSpeed('b', 'left', 'point', 180);
      const before = engine.getKeyframes();
      expect(engine.editSpeed('a', 'right', 'curve', 100)).toBe(false);
      expect(engine.getKeyframes()).toEqual(before);
      if (!legacy) continue;
      expect(engine.setCurve('a', 'customBezier')).toBe(true);
      expect(engine.editSpeed('a', 'right', 'curve', 100)).toEqual({ limited: false });
    }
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
    // 60 到 120 的平均速度为 90 BPM。前半程时间内经过 10/3 拍。
    const expectedAtBeat8 = 8 * 60 / 90;
    expect(engine.timeSecToBeat(expectedAtBeat8 / 2)).toBeCloseTo(10 / 3, 10);
    expect(engine.bpmAtBeat(10 / 3)).toBeCloseTo(90, 10);
    expect(Math.abs(engine.beatToTimeSec(8) - expectedAtBeat8)).toBeLessThan(1e-5);

    for (const beat of [0.5, 2.3, 4, 6.75, 8, 12.25]) {
      const t = engine.beatToTimeSec(beat);
      const roundTripBeat = engine.timeSecToBeat(t);
      const roundTripTime = engine.beatToTimeSec(roundTripBeat);
      expect(Math.abs(roundTripTime - t)).toBeLessThan(1e-5); // < 0.01ms
    }
  });

  it.each([[10, 109.8], [109.8, 10], [10, 500], [500, 10]])(
    '线性变速 %d → %d 在秒轴上是直线，按拍反查、分割后结果一致', (start, end) => {
      const engine = new TempoMapEngine({ measures: createStandardMeasures(2), keyframes: [
        { id: 'a', beat: 0, rightBpm: start }, { id: 'b', beat: 8, leftBpm: end }
      ] });
      const seconds = 960 / (start + end);
      expect(engine.getScoreEndTimeSec()).toBeCloseTo(seconds, 10);
      for (const split of [false, true]) {
        if (split) engine.insertKeyframe(2.25);
        for (let i = 0; i <= 20; i++) {
          const u = i / 20;
          const bpm = start + (end - start) * u;
          const time = seconds * u;
          const beat = time * (start + bpm) / 120;
          expect(engine.timeSecToBeat(time)).toBeCloseTo(beat, 9);
          expect(engine.beatToTimeSec(beat)).toBeCloseTo(time, 9);
          expect(engine.bpmAtTimeSec(time)).toBeCloseTo(bpm, 8);
          expect(engine.bpmAtBeat(beat)).toBeCloseTo(bpm, 8);
        }
      }
    }
  );

  it.each([50, 185])('锁定区间时长与两端 BPM，拉动一个手柄只改变段内拍点（终点 %i）', end => {
    const { engine, id } = standard();
    engine.editSpeed(id, 'left', 'point', end);
    const middle = engine.beatToTimeSec(4);
    const time = engine.beatToTimeSec(8);
    const tail = engine.beatToTimeSec(13);
    const cp = { ...BEZIER_PRESETS.linear, x1: 0.55, y1: 0.08 };
    expect(engine.setCurve('start', 'customBezier', cp)).toBe(true);
    expect(engine.beatToTimeSec(8)).toBeCloseTo(time, 10);
    expect(engine.beatToTimeSec(13)).toBeCloseTo(tail, 10);
    expect(engine.beatToTimeSec(4)).not.toBeCloseTo(middle, 4);
    const [a, b] = engine.getKeyframes();
    expect([a.rightBpm, b.leftBpm]).toEqual([120, end]);
    const adjusted = a.curveToNext!.custom!;
    expect(adjusted.x1).toBeCloseTo(cp.x1, 10);
    expect(adjusted.y1).toBeCloseTo(cp.y1, 10);
    expect(adjusted.x2).not.toEqual(cp.x2);
    for (const fraction of [0.01, 0.15, 0.45, 0.72, 0.99]) {
      const expected = 120 + (end - 120) * evaluateCubicBezierEasing(fraction, adjusted);
      expect(engine.bpmAtTimeSec(fraction * time)).toBeCloseTo(expected, 8);
      expect(engine.beatToTimeSec(engine.timeSecToBeat(fraction * time))).toBeCloseTo(fraction * time, 9);
    }
  });

  it.each([
    ['left', 100, 160], ['right', 100, 160], ['left', 160, 100], ['right', 160, 100]
  ] as const)('固定 %s，%i → %i 的两个手柄可独立编辑，邻段和时刻不动', (fixed, start, end) => {
    const engine = new TempoMapEngine({ measures: createStandardMeasures(4), keyframes: [
      { id: 'a', beat: 4, leftBpm: 98, rightBpm: start },
      { id: 'b', beat: 12, leftBpm: end, rightBpm: 172 }
    ] });
    const times = [2, 4, 12, 13, 16].map(beat => [beat, engine.beatToTimeSec(beat)]);
    const inside = engine.beatToTimeSec(8);
    expect(engine.setCurveLock('a', fixed)).toBe(true);
    expect(engine.beatToTimeSec(8)).toBe(inside);
    const first = { ...BEZIER_PRESETS.linear, x1: 0.5, y1: 0.1 };
    const second = { ...first, x2: 0.7, y2: 0.9 };
    for (const cp of [first, second]) {
      expect(engine.setCurve('a', 'customBezier', cp)).toBe(true);
      const [, a, b] = engine.getKeyframes();
      expect(a.curveToNext).toEqual({ preset: 'linear', fixed, custom: cp });
      expect([a.leftBpm, b.rightBpm]).toEqual([98, 172]);
      expect(fixed === 'left' ? a.rightBpm : b.leftBpm).toBe(fixed === 'left' ? start : end);
      expect(fixed === 'left' ? b.leftBpm : a.rightBpm).not.toBeCloseTo(fixed === 'left' ? end : start, 5);
      expect(engine.beatToTimeSec(8)).not.toBeCloseTo(inside, 5);
      for (const [beat, time] of times) expect(engine.beatToTimeSec(beat)).toBeCloseTo(time, 10);
    }
    for (const preset of ['easeIn', 'easeOut', 'linear'] as const) {
      expect(engine.setCurve('a', preset)).toBe(true);
      expect(engine.getKeyframes()[1].curveToNext).toEqual({ preset, fixed });
      expect(engine.beatToTimeSec(12)).toBeCloseTo(times[2][1], 10);
    }
    expect(engine.getKeyframes()[1].rightBpm).toBeCloseTo(start, 10);
    expect(engine.getKeyframes()[2].leftBpm).toBeCloseTo(end, 10);
    expect(engine.setCurveLock('a', 'both')).toBe(true);
    expect(engine.setCurve('a', 'easeIn')).toBe(false);
    expect(engine.getKeyframes()[1].curveToNext).toEqual({ preset: 'linear' });
  });

  it.each([
    ['left', 100, 470, 500], ['left', 220, 30, 10],
    ['right', 470, 100, 500], ['right', 30, 220, 10]
  ] as const)('固定 %s，%i → %i 时限制拖动至 %i BPM，拒绝不可达预设', (fixed, start, end, limit) => {
    const { engine, id } = standard();
    engine.editSpeed('start', 'right', 'point', start);
    engine.editSpeed(id, 'left', 'point', end);
    engine.setCurveLock('start', fixed);
    const before = engine.getKeyframes();
    const time = engine.beatToTimeSec(8);
    expect(engine.setCurve('start', fixed === 'left' ? 'easeIn' : 'easeOut')).toBe(false);
    expect(engine.getKeyframes()).toEqual(before);
    const cp = { ...BEZIER_PRESETS.linear, x1: fixed === 'left' ? 1 : 0, y1: fixed === 'left' ? 0 : 1 };
    expect(engine.setCurve('start', 'customBezier', cp)).toBe(true);
    const [a, b] = engine.getKeyframes();
    expect(fixed === 'left' ? b.leftBpm : a.rightBpm).toBeCloseTo(limit, 9);
    expect(a.curveToNext!.custom!.x2).toBe(cp.x2);
    expect(engine.beatToTimeSec(8)).toBeCloseTo(time, 10);
    expect(engine.beatToTimeSec(engine.timeSecToBeat(time * 0.61))).toBeCloseTo(time * 0.61, 9);
  });

  it('切分继承锁定侧，之后分别编辑，转为匀速再拉开不丢设置', () => {
    const { engine, id } = standard();
    expect(engine.setCurveLock('start', 'left')).toBe(false);
    engine.editSpeed(id, 'left', 'point', 180);
    engine.setCurveLock('start', 'right');
    engine.setCurve('start', 'easeIn');
    const time = engine.getScoreEndTimeSec();
    const split = engine.insertKeyframe(3);
    expect(engine.getKeyframes().slice(0, 2).map(f => f.curveToNext?.fixed)).toEqual(['right', 'right']);
    engine.setCurveLock(split, 'left');
    expect(engine.getScoreEndTimeSec()).toBeCloseTo(time, 10);
    engine.makeSegmentUniform(split, 'right');
    engine.editSpeed(id, 'left', 'point', 200);
    expect(engine.getKeyframes().map(f => f.curveToNext?.fixed)).toEqual(['right', 'left', undefined, undefined]);
  });

  it.each(['left', 'right'] as const)('固定 %s 反复调整切分后的外伸手柄，起止时刻和曲尾不漂移', fixed => {
    const engine = existingRamp({ x1: 0.25, y1: 1, x2: 0.75, y2: 0 }, 260);
    const id = engine.insertKeyframe(1.5);
    const times = [1.5, 8, 16].map(beat => engine.beatToTimeSec(beat));
    const [, a, b] = engine.getKeyframes();
    expect(a.curveToNext!.custom!.y2).toBeLessThan(0);
    engine.setCurveLock(id, fixed);
    for (let i = 0; i < 1000; i++) {
      const cp = engine.getKeyframes()[1].curveToNext!.custom!;
      const x = 0.5 + Math.sin(0.41 * i), y = 0.5 + Math.cos(0.79 * i);
      const next = i % 2 ? { ...cp, x2: x, y2: y } : { ...cp, x1: x, y1: y };
      expect(engine.setCurve(id, 'customBezier', next)).toBe(true);
      const [, left, right] = engine.getKeyframes();
      const result = left.curveToNext!.custom!;
      expect(result).toEqual(clampBezierControlPoints(result, cp));
      expect(fixed === 'left' ? left.rightBpm : right.leftBpm).toBe(fixed === 'left' ? a.rightBpm : b.leftBpm);
      expect(engine.beatToTimeSec(8)).toBeCloseTo(times[1], 9);
    }
    expect(engine.beatToTimeSec(1.5)).toBe(times[0]);
    expect(engine.getScoreEndTimeSec()).toBeCloseTo(times[2], 9);
  });

  function existingRamp(custom: typeof BEZIER_PRESETS.linear, end: number) {
    return new TempoMapEngine({
      measures: createStandardMeasures(4),
      keyframes: [
        { id: 'start', beat: 0, rightBpm: 120, curveToNext: { preset: 'linear', custom } },
        { id: 'middle', beat: 8, leftBpm: end, rightBpm: 120 }
      ]
    });
  }

  it('新预设改变段内速度但保留总时长，拒绝用不等时的预设或控制点替换', () => {
    const { engine, id } = standard();
    engine.editSpeed(id, 'left', 'point', 300);
    const end = engine.beatToTimeSec(8);
    for (const mode of ['easeBoth', 'easeMiddle', 'linear'] as const) {
      expect(engine.setCurve('start', mode)).toBe(true);
      expect(engine.beatToTimeSec(8)).toBeCloseTo(end, 10);
      const bpm = engine.bpmAtTimeSec(end / 4);
      expect(bpm).toBeCloseTo(120 + 180 * evaluateCubicBezierEasing(0.25, BEZIER_PRESETS[mode]), 9);
    }
    expect(engine.setCurve('start', 'easeIn')).toBe(false);
    expect(engine.setCurve('start', 'customBezier', BEZIER_PRESETS.easeOut)).toBe(false);
    expect(engine.beatToTimeSec(8)).toBe(end);
  });

  it('已有非对称曲线保持原时刻，改成同形自定义不改变时间，对轨仍可显式改时长', () => {
    const engine = existingRamp({ x1: 1 / 3, y1: 0, x2: 2 / 3, y2: 0 }, 300);
    const total = engine.beatToTimeSec(8);
    engine.setCurve('start', 'customBezier');
    expect(engine.beatToTimeSec(8)).toBeCloseTo(total, 10);
    // x(t) = t，y(t) = t³，平均值 1/4。
    const seconds = 480 / (120 + 180 / 4);
    expect(engine.beatToTimeSec(8)).toBeCloseTo(seconds, 10);
    expect(engine.bpmAtBeat(engine.timeSecToBeat(seconds / 2))).toBeCloseTo(142.5, 9);
    engine.alignBarline(2, 3, { left: 'point', right: 'keep' });
    expect(engine.getKeyframes()[1].leftBpm).toBeCloseTo(280, 8);
  });

  it('秒轴和小图在同一时间进度读到相同的自定义渐慢，突变处按右侧速度播放', () => {
    const cp = { x1: 0.25, y1: 0.85, x2: 0.5, y2: 1 };
    const engine = existingRamp(cp, 30);
    const duration = engine.beatToTimeSec(8);
    for (const u of [0, 0.05, 0.25, 0.5, 0.75, 0.99]) {
      const expected = 120 - 90 * evaluateCubicBezierEasing(u, cp);
      expect(engine.bpmAtTimeSec(duration * u)).toBeCloseTo(expected, 9);
      expect(engine.bpmAtBeat(engine.timeSecToBeat(duration * u))).toBeCloseTo(expected, 9);
    }
    expect(engine.bpmAtTimeSec(duration)).toBe(120);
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

  it('转匀速只覆盖同段对端，允许首尾帧的有效侧，拒绝匀速及不存在的侧', () => {
    const { engine, id } = standard();
    engine.editSpeed(id, 'left', 'point', 140);
    engine.editSpeed(id, 'right', 'point', 170);
    expect(engine.makeSegmentUniform('start', 'left')).toBe(false);
    expect(engine.makeSegmentUniform('end', 'right')).toBe(false);
    expect(engine.makeSegmentUniform('start', 'right')).toBe(true);
    expect(engine.getKeyframes()[1]).toMatchObject({ leftBpm: 120, rightBpm: 170 });
    expect(engine.makeSegmentUniform('start', 'right')).toBe(false);
    expect(engine.makeSegmentUniform('end', 'left')).toBe(true);
    expect(engine.getKeyframes()[1]).toMatchObject({ leftBpm: 120, rightBpm: 120 });
  });

  it('点操作只改入速，段操作同步后段，跳变处采用右速度', () => {
    const { engine, id } = standard();
    engine.editSpeed(id, 'left', 'point', 160);
    expect(engine.bpmAtBeat(engine.timeSecToBeat(240 / 140))).toBeCloseTo(140, 8);
    expect(engine.bpmAtBeat(8)).toBe(120);
    expect(engine.editSpeed(id, 'left', 'span', 100)).toBe(false);
    expect(engine.getScoreEndTimeSec()).toBeCloseTo(480 / 140 + 4, 8);
    engine.editSpeed(id, 'right', 'span', 160);
    expect(engine.getScoreEndTimeSec()).toBeCloseTo(480 / 140 + 3, 8);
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
        expect(b.leftBpm).toBeCloseTo(left === 'span' ? 480 / 3.5 : 960 / 3.5 - 120, 4);
        expect(b.rightBpm).toBeCloseTo(right === 'keep' ? 120 : right === 'point' ? 960 / 4.5 - 120 : 480 / 4.5, 4);
        expect(c.leftBpm).toBeCloseTo(right === 'span' ? 480 / 4.5 : 120, 7);
      });
    }
  }

  it.each([
    { x1: 0.1, y1: 0.85, x2: 0.22, y2: 1 },
    { x1: 0.98, y1: 0.15, x2: 0.02, y2: 0.9 },
    { x1: 0.25, y1: 1, x2: 0.75, y2: 0 }
  ])('原地加点精确分割自定义曲线，反查和复插均不改变演奏 %o', cp => {
    const engine = existingRamp(cp, 230);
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
    expect(engine.setCurve(id, 'easeBoth')).toBe(true);
    engine.editSpeed(id, 'right', 'point', 120);
    expect(engine.bpmAtBeat(12)).toBe(120);
    engine.editSpeed(id, 'right', 'point', 80);
    expect(engine.bpmAtBeat(12)).toBeGreaterThan(100);
    engine.editSpeed('start', 'right', 'point', 100);
    expect(engine.setCurve('start', 'easeMiddle')).toBe(true);
    expect(engine.deleteTempoKeyframe(id)).toBe(true);
    expect(engine.getKeyframes()[0].curveToNext).toBeUndefined();
    expect(engine.bpmAtBeat(engine.timeSecToBeat(480 / 110))).toBeCloseTo(110, 8);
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
    expect(engine.setCurve('start','easeBoth')).toBe(true);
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
    const atHalfTime = () => engine.bpmAtBeat(engine.timeSecToBeat(engine.beatToTimeSec(12) / 2));
    const mid = atHalfTime();
    expect(mid).toBeCloseTo((720 / 3.756 + 138) / 2, 6);
    const duration = engine.beatToTimeSec(12);
    const atQuarterTime = () => engine.bpmAtTimeSec(duration / 4);
    const quarter = atQuarterTime();
    expect(engine.setCurve('first', 'easeBoth')).toBe(true);
    expect(atQuarterTime()).toBeGreaterThan(quarter);
    expect(engine.setCurve('first', 'customBezier', { ...BEZIER_PRESETS.easeBoth, x1: 0.1, y1: 0.9 })).toBe(true);
    expect(atQuarterTime()).toBeLessThan(quarter);
    expect(engine.beatToTimeSec(12)).toBeCloseTo(duration, 10);
    expect(engine.getKeyframes()[0].curveToNext?.preset).toBe('easeBoth');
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
    expect(engine.setCurve('start', 'easeMiddle')).toBe(true);
    expect(engine.setCurve(id, 'easeBoth')).toBe(true);
    engine.deleteTempoKeyframe(id);
    expect(engine.getKeyframes()[0].curveToNext).toBeUndefined();
    expect(engine.bpmAtBeat(8)).toBe(120);
    engine.editSpeed('end', 'left', 'point', 160);
    expect(engine.bpmAtBeat(engine.timeSecToBeat(480 / 140))).toBeCloseTo(140, 8);
  });
});
