import { expect, it } from 'vitest';
import { computeRenderTimeBounds } from '@core/tempo/renderBounds';
import { TempoMap } from '@core/tempo/tempoMap';
import { moveRangeEdge, readRange, resolveRange, switchRange, type ExportRange } from '@core/video/exportRange';

// 原谱的 7、8 小节各演奏两遍。首拍、第二遍第 7 小节及谱尾均有停留。
const tempoEngine = new TempoMap({
  measures: [7, 8, 7, 8].map((originalBarNumber, measureIndex) => ({
    originalBarNumber, measureIndex, startBeat: measureIndex * 4, durationBeats: 4,
    numerator: 4, denominator: 4, isPickup: false
  })),
  keyframes: [{ id: 'start', beat: 0, rightBpm: 120 }],
  holds: [{ beat: 0, durationSec: 1 }, { beat: 8, durationSec: 3 }, { beat: 16, durationSec: .25 }]
});
const scoreEndTimeSec = tempoEngine.getScoreEndTimeSec();
const bounds = { scoreEndTimeSec, countInEnabled: true, countInDurationSec: 2, synthEnabled: true };
const timing = {
  tempoEngine, scoreEndTimeSec,
  ...computeRenderTimeBounds({ ...bounds, externalAudio: { enabled: true, keepPreZeroAudio: true,
    offsetSec: -6, durationSec: 24, clipStartSec: -4.5, clipEndSec: 15 } })
};
const all = { kind: 'all' } as const;
const bars = (from: number, to: number) => ({ kind: 'bars', from, to } as const);
const time = (start: number, end: number) => ({ kind: 'time', start, end } as const);

it('全曲沿用裁剪后的负时间和录音尾部，无录音时包含预备拍和合成余韵', () => {
  expect(resolveRange(all, timing)).toEqual({ start: -4.5, end: 15 });
  expect(resolveRange(all, { ...timing, ...computeRenderTimeBounds(bounds) })).toEqual({ start: -2, end: 13.75 });
  expect(resolveRange(time(-4.5, 15), timing)).toEqual({ start: -4.5, end: 15 });
  expect(resolveRange(time(-3.72, -.001), timing)).toEqual({ start: -3.72, end: -.001 });
});

it('小节含两端，按演奏顺序区分反复，停留结束才是下一小节线', () => {
  expect(resolveRange(bars(1, 1), timing)).toEqual({ start: 1, end: 3 });
  expect(resolveRange(bars(2, 2), timing)).toEqual({ start: 3, end: 8 });
  expect(resolveRange(bars(3, 3), timing)).toEqual({ start: 8, end: 10 });
  expect(resolveRange(bars(3, 4), timing)).toEqual({ start: 8, end: 12.25 });
  expect(resolveRange(bars(1, 4), timing)).toEqual({ start: 1, end: 12.25 });
});

it('读入仅保留已知字段，导出拒绝非数值、空段、倒序及超出当前工程的范围', () => {
  for (const value of [null, {}, { kind: 'file' }, bars(1, 1.1), time(NaN, 2), time(1, Infinity)]) {
    expect(readRange(value)).toEqual(all);
  }
  expect(readRange({ ...bars(2, 3), path: 'ignore' })).toEqual(bars(2, 3));
  for (const range of [time(NaN, 2), time(1, Infinity), time(1, 1), time(1.1, 1),
    time(-4.501, 1), time(0, 15.001), { kind: 'time', start: '1', end: '2' } as unknown as ExportRange]) {
    expect(() => resolveRange(range, timing)).toThrow(/入点/);
  }
  for (const range of [bars(0, 1), bars(2, 1), bars(1, 5), bars(1, 2.5), bars(1, NaN)]) {
    expect(() => resolveRange(range, timing)).toThrow(/演奏顺序/);
  }
});

it('时间切换到小节只取相交小节，出点恰好落在小节线上时不多选下一节', () => {
  expect(switchRange(all, 'time', timing)).toEqual(time(-4.5, 15));
  expect(switchRange(all, 'bars', timing)).toEqual(bars(1, 4));
  expect(switchRange(bars(2, 3), 'time', timing)).toEqual(time(3, 10));
  expect(switchRange(time(6, 8), 'bars', timing)).toEqual(bars(2, 2));
  expect(switchRange(time(6, 8.001), 'bars', timing)).toEqual(bars(2, 3));
  expect(switchRange(time(8, 10), 'bars', timing)).toEqual(bars(3, 3));
  expect(switchRange(time(-3, -1), 'bars', timing)).toEqual(bars(1, 1));
  expect(switchRange(time(14, 15), 'bars', timing)).toEqual(bars(4, 4));
  expect(switchRange(bars(4, 4), 'all', timing)).toEqual(all);
  expect(switchRange(bars(4, 9), 'time', timing)).toEqual(time(-4.5, 15));
});

it('小节端点按实际秒数就近落在恢复线，出点对应最后一个包含的小节', () => {
  expect(moveRangeEdge(bars(1, 4), 'start', 5.49, timing)).toEqual(bars(2, 4));
  expect(moveRangeEdge(bars(1, 4), 'start', 5.51, timing)).toEqual(bars(3, 4));
  expect(moveRangeEdge(bars(1, 4), 'end', 7.99, timing)).toEqual(bars(1, 2));
  expect(moveRangeEdge(bars(2, 4), 'end', -10, timing)).toEqual(bars(2, 2));
  expect(moveRangeEdge(bars(1, 3), 'start', 30, timing)).toEqual(bars(3, 3));
});

it('拖动时间端点不越界、不交叉，保留磁吸得到的精确秒数', () => {
  const range = time(-2, 4);
  expect(moveRangeEdge(range, 'start', -10, timing)).toEqual(time(-4.5, 4));
  expect(moveRangeEdge(range, 'end', 50, timing)).toEqual(time(-2, 15));
  expect(moveRangeEdge(range, 'start', 1 / 3, timing)).toEqual(time(1 / 3, 4));
  expect(moveRangeEdge(range, 'start', 5, timing)).toEqual(time(3.999, 4));
  expect(moveRangeEdge(range, 'end', -6, timing)).toEqual(time(-2, -1.999));
  const short = time(2, 2.0005);
  expect(moveRangeEdge(short, 'start', 3, timing)).toEqual(short);
  expect(moveRangeEdge(short, 'end', 1, timing)).toEqual(short);
});
