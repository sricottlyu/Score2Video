import { expect, it } from 'vitest';
import { TempoMapEngine } from '@core/tempo/tempoMap';
import { validateHolds } from '@core/tempo/scoreHolds';

const measures = [0, 1, 2].map(i => ({ measureIndex: i, originalBarNumber: i + 1,
  startBeat: i * 4, durationBeats: 4, numerator: 4, denominator: 4, isPickup: false }));
const keyframes = [{ id: 'a', beat: 0, rightBpm: 120 }, { id: 'b', beat: 8, rightBpm: 120 }];
const holds = [{ beat: 2, durationSec: 1 }, { beat: 4, durationSec: 4.37 }];

it('停留窗口左闭右开，在小节线上等待，恢复后才走第一拍', () => {
  const t = new TempoMapEngine({ measures, keyframes, holds });
  expect(t.beatToTimeSec(4, 'start')).toBe(3);
  expect(t.beatToTimeSec(4)).toBe(7.37);
  expect(t.timeSecToBeat(3)).toBe(4);
  expect(t.timeSecToBeat(7.369)).toBe(4);
  expect(t.holds.atTime(7.37)).toBeUndefined();
  expect(t.timeSecToBeat(7.87)).toBeCloseTo(5);
  expect(t.getScoreEndTimeSec()).toBeCloseTo(11.37);
  expect(t.holds.release(.6, 10)).toBe(1);
  expect(t.holds.release(2, 5)).toBe(3);
  expect(t.holds.release(7.37, 8)).toBe(8);
});

it('对轨目标为恢复时间，下一帧不动，等时和变拍不破坏等待', () => {
  const t = new TempoMapEngine({ measures, keyframes, holds });
  const end = t.beatToTimeSec(8);
  const result = t.alignBarline(1, 7.5, { left: 'span', right: 'span' })!;
  expect(result.time).toBeCloseTo(7.5);
  expect(t.beatToTimeSec(4, 'start')).toBeCloseTo(3.13);
  expect(t.beatToTimeSec(8)).toBeCloseTo(end);
  t.editSpeed(result.id, 'left', 'balanced', 101);
  expect(t.beatToTimeSec(4)).toBeCloseTo(7.5);
  const draft = t.forEditing();
  draft.applyTimeSignatureOverride(0, 3, 4);
  expect(draft.getHolds().map(h => h.beat)).toEqual([1.5, 3]);
  expect(t.getHolds()).toEqual(holds);
});

it('渐变内部等待不分割贝塞尔曲线，首尾与预备拍可逆', () => {
  const map = new TempoMapEngine({ measures, keyframes: [
    { id: 'a', beat: 0, rightBpm: 90, curveToNext: { preset: 'easeIn' } },
    { id: 'b', beat: 12, leftBpm: 157 }
  ], holds: [{ beat: 0, durationSec: 2 }, ...holds, { beat: 12, durationSec: 3 }] });
  expect(map.getKeyframes()).toHaveLength(2);
  for (let i = -40; i <= 140; i++) {
    expect(map.timeSecToBeat(map.beatToTimeSec(i / 10))).toBeCloseTo(i / 10, 8);
  }
  expect(map.timeSecToBeat(map.getScoreEndTimeSec() - 1)).toBe(12);
  expect(map.beatToTimeSec(-1)).toBeCloseTo(-2 / 3);
  for (const invalid of [null, { beat: 4, durationSec: -1 }, { beat: 4, durationSec: 1, pulses: 0 }]) {
    expect(() => validateHolds([invalid], 12)).toThrow();
  }
  expect(() => validateHolds([...holds, holds[1]], 12)).toThrow();
});
