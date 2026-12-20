import { describe, expect, it } from 'vitest';
import { beatAtOffset, pulseOffset, type MeasureTimingInfo } from '@core/tempo/measureTiming';
import { TempoMapEngine } from '@core/tempo/tempoMap';
import { formatTimeMs } from '@core/timeline/timecode';

describe('关键帧位置输入', () => {
  it('只读时间预览正确处理分钟进位和长曲', () => {
    expect(formatTimeMs(59.9998)).toBe('01:00.000');
    expect(formatTimeMs(-0.0001)).toBe('00:00.000');
    expect(formatTimeMs(-1.23)).toBe('-00:01.230');
    expect(formatTimeMs(397.5)).toBe('06:37.500');
    expect(formatTimeMs(6040.243)).toBe('100:40.243');
  });

  it('按实际拍号输入从零起算的偏移，允许小节末线，弱起按实有长度限制', () => {
    const bar: MeasureTimingInfo = {
      measureIndex: 226, originalBarNumber: 223, startBeat: 904, durationBeats: 3,
      numerator: 6, denominator: 8, isPickup: false
    };
    expect(pulseOffset(bar, 904.025)).toBeCloseTo(0.05, 10);
    expect(beatAtOffset(bar, 0)).toBe(904);
    expect(beatAtOffset(bar, 1.5)).toBe(904.75);
    expect(beatAtOffset(bar, 6)).toBe(907);
    const pickup = { ...bar, isPickup: true, durationBeats: 0.75 };
    expect(beatAtOffset(pickup, 1.5)).toBe(904.75);
    for (const n of [1.501, -1, Infinity, NaN]) expect(beatAtOffset(pickup, n)).toBeNull();
  });
});

function timeline() {
  const measures = Array.from({ length: 6 }, (_, i) => ({
    measureIndex: i, originalBarNumber: i % 3 + 1, startBeat: 4 * i, durationBeats: 4,
    numerator: 4, denominator: 4, isPickup: false
  }));
  return new TempoMapEngine({ measures, keyframes: [
    { id: 'a', beat: 4, leftBpm: 120, rightBpm: 145.2 },
    { id: 'b', beat: 8.05, leftBpm: 145.2, rightBpm: 80 },
    { id: 'c', beat: 16, leftBpm: 80, rightBpm: 140 }
  ] });
}

describe('移动速度关键帧', () => {
  it('向前微调 0.05 拍到小节线，预览不改原图，后续偏移量与实际一致', () => {
    const map = timeline();
    const before = map.getKeyframes();
    const end = map.getScoreEndTimeSec();
    const plan = map.planKeyframeMove('b', 8);
    if (!plan.ok) throw Error(plan.reason);
    expect(plan.timeSec).toBeCloseTo(2 + 4 * 60 / 145.2, 10);
    expect(plan.shiftSec).toBeCloseTo(0.05 * (60 / 80 - 60 / 145.2), 10);
    expect(map.getKeyframes()).toEqual(before);
    expect(map.moveKeyframe('b', 8)).toBe(true);
    expect(map.getKeyframes()).toEqual(before.map(k => k.id === 'b' ? { ...k, beat: 8 } : k));
    expect(map.beatToTimeSec(8)).toBeCloseTo(plan.timeSec, 10);
    expect(map.getScoreEndTimeSec()).toBeCloseTo(end + plan.shiftSec, 10);
    expect(map.hasKeyframeAt(8)).toBe(true);
    expect(map.hasKeyframeAt(8.05)).toBe(false);
  });

  it('挪动两个渐变段之间的点，预览和实际变化一致，保留控制点和两段各自设置', () => {
    const map = timeline();
    map.editSpeed('b', 'left', 'point', 196);
    map.editSpeed('b', 'right', 'point', 102);
    map.setCurveLock('a', 'left');
    map.setCurve('a', 'easeIn');
    map.setCurveLock('b', 'right');
    map.setCurve('b', 'easeOut');
    const frames = map.getKeyframes();
    const end = map.getScoreEndTimeSec();
    const preview = map.planKeyframeMove('b', 12.25);
    if (!preview.ok) throw Error(preview.reason);
    expect(map.moveKeyframe('b', 12.25)).toBe(true);
    expect(map.getKeyframes()).toEqual(frames.map(k => k.id === 'b' ? { ...k, beat: preview.beat } : k));
    expect(map.beatToTimeSec(12.25)).toBeCloseTo(preview.timeSec, 10);
    expect(map.timeSecToBeat(preview.timeSec)).toBeCloseTo(12.25, 10);
    expect(map.getScoreEndTimeSec()).toBeCloseTo(end + preview.shiftSec, 10);
  });

  it('首尾、无效数值、重合、跨过邻帧和原位提交均不改工程', () => {
    const map = timeline();
    const before = map.getKeyframes();
    for (const id of ['start', 'end', 'missing']) expect(map.moveKeyframe(id, 7)).toBe(false);
    for (const beat of [-5, 4, 4 + 1e-10, 8.05, 16, 22, NaN, Infinity]) {
      expect(map.moveKeyframe('b', beat)).toBe(false);
    }
    expect(map.getKeyframes()).toEqual(before);
  });
});
