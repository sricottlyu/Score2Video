import { expect, it } from 'vitest';
import { TempoMap } from '@core/tempo/tempoMap';
import { defaultSound } from '@core/audio/mixSettings';
import { clickPlan } from '@core/audio/performancePlan';
import { recordingBounds } from '@core/alignment/guide';
import { reviewTimeline, visibleMarkers, waveView, zoomAt } from '@renderer/components/alignment/reviewTimeline';

const at = (start: number) => ({ start, end: start + 2, quality: .9, gap: 0, missing: false });
function map(n: number, holds: { beat: number; durationSec: number; pulses?: number }[] = []) {
  return new TempoMap({
    measures: Array.from({ length: n }, (_, i) => ({ measureIndex: i, originalBarNumber: i + 1,
      startBeat: i * 4, durationBeats: 4, numerator: 4, denominator: 4, isPickup: false })),
    keyframes: [{ id: 'a', beat: 0, rightBpm: 90 }, { id: 'b', beat: n * 4, leftBpm: 150 }],
    holds
  });
}

it('自由缩放保留指向的录音位置，平移与极短音频受文件边界约束', () => {
  const view = waveView(425, 10, 75);
  const zoomed = zoomAt(view, 425, 3.475, .74);
  expect(zoomed.start + .74 * zoomed.span).toBeCloseTo(77.4);
  expect(zoomAt(zoomed, 425, 600, .21)).toEqual({ start: 0, span: 425 });
  expect(waveView(.16, .01, 20)).toEqual({ start: 0, span: .16 });
  expect(waveView(425, 4, 430)).toEqual({ start: 421, span: 4 });
  expect(waveView(425, 4, -1).start).toBe(0);
});

it('录音起止以裁剪和文件为界，偏移正负不改变原始文件时长', () => {
  const audio = { fileName: '', filePath: null, sampleRate: 48000, enabled: true, keepPreZeroAudio: false,
    durationSec: 425, clipStartSec: -1, clipEndSec: 400, offsetSec: -2, gainDb: 0 };
  expect(recordingBounds(audio)).toEqual({ start: 1, end: 402 });
  expect(recordingBounds({ ...audio, offsetSec: 4, clipEndSec: 430 })).toEqual({ start: 0, end: 425 });
});

it('部分匹配时不猜首尾、缺失或额外录音的小节，保留局部演奏编号', () => {
  const rows = [{ ...at(0), missing: true }, at(74.9), { ...at(80.9), gap: 4 },
    { ...at(82.9), missing: true }, at(83)];
  const model = reviewTimeline(rows, 45, map(52));
  expect(model.estimated).toBe(true);
  expect(model.locate(74.89)).toBeUndefined();
  expect(model.locate(74.9)).toMatchObject({ index: 46, pulse: 1 });
  expect(model.locate(79)).toBeUndefined();
  expect(model.locate(80.9)?.index).toBe(47);
  expect(model.locate(82.95)).toBeUndefined();
  expect(model.locate(83)?.index).toBe(49);
  expect(model.locate(85)).toBeUndefined();
});

it('完整草稿经过变速、录音偏移、小节内和小节线停留时与工程时钟一致', () => {
  const tempo = map(3, [{ beat: 3, durationSec: .75 }, { beat: 4, durationSec: .5 }]);
  const model = reviewTimeline([at(0), at(2), at(4)], 0, tempo, -1.335);
  for (const beat of [1, 3, 4, 5.8, 9.75]) {
    const time = tempo.beatToTimeSec(beat) + 1.335;
    expect(model.locate(time)?.beat).toBeCloseTo(beat, 6);
    if (beat === 3 || beat === 4) expect(model.locate(time - .1)?.holding).toBe(true);
  }
  expect(model.bars[1].pulses[1]).toBeCloseTo(tempo.beatToTimeSec(6) + 1.335);
  expect(model.locate(tempo.getScoreEndTimeSec() + 1.335)).toBeUndefined();
});

it('全曲抽稀小节线和文字，保留指定小节，放大后恢复邻近小节线', () => {
  const rows = Array.from({ length: 234 }, (_, i) => at(2 * i));
  const { bars } = reviewTimeline(rows, 0, map(234));
  for (const selected of [0, 46, 112, 233]) {
    const lines = visibleMarkers(bars, waveView(468, 468, 0), 880, 86, selected);
    expect(lines.length).toBeLessThanOrEqual(11);
    expect(lines.some(l => l.bar.index === selected)).toBe(true);
    for (let i = 1; i < lines.length; i++) expect(lines[i].labelX - lines[i - 1].labelX).toBeGreaterThanOrEqual(86);
  }
  expect(visibleMarkers(bars, waveView(468, 6, 92), 880, 86, 46).map(l => l.bar.index)).toEqual([45, 46, 47]);
});

it('暂停位置与停留起点经拍位和录音偏移往返后仍属于同一个停留，恢复点正常走谱', () => {
  const source = { measures: map(9).getMeasures(), keyframes: [
    { id: 'a', beat: 0, rightBpm: 136 }, { id: 'b', beat: 36, leftBpm: 136 }
  ] };
  const t = .015001;
  const beat = new TempoMap(source).timeSecToBeat(t);
  const tempo = new TempoMap({ ...source, holds: [{ beat, durationSec: 2 }] });
  expect(tempo.holds.atTime(t)?.beat).toBe(beat);
  expect(tempo.holds.atTime(t + 2)).toBeUndefined();
  const model = reviewTimeline([at(0)], 0, tempo, -1.335);
  expect(model.locate(t + 1.335)?.holding).toBe(true);
  expect(model.locate(t + 1.335 + 2)?.holding).toBe(false);
});

// 试听曲谱走工程时间，试听录音时只将有位置的小节投到波形上。
function scoreClicks(tempo: TempoMap, grouped = false) {
  return clickPlan({ measures: tempo.getMeasures(), countInEnabled: false, countInBars: 1,
    sound: { ...defaultSound(), grouped, songMode: 'audio' } }, tempo);
}

it('候选节拍贴合波形，未匹配、选段之外和额外录音都不打拍，补齐后才加入', () => {
  const tempo = map(7);
  const rows = [at(6), { ...at(10.7), gap: 3 }, { ...at(12.7), missing: true },
    { ...at(16), inferred: 'end' as const }];
  const model = reviewTimeline(rows, 2, tempo);
  const offset = -3.25;
  const clicks = model.recordingClicks(scoreClicks(tempo), offset);
  expect(clicks).toHaveLength(12);
  expect(clicks.filter(c => c.strong).map(c => c.time)).toEqual([6 + offset, 10.7 + offset, 16 + offset]);
  for (const [i, bar] of model.bars.entries()) {
    const beats = clicks.slice(i * 4, i * 4 + 4);
    expect(beats.map(c => c.strong)).toEqual([true, false, false, false]);
    for (const [j, click] of beats.entries()) {
      const time = click.time - offset;
      expect(time).toBeCloseTo([bar.start, ...bar.pulses][j], 9);
      expect(model.locate(time)).toMatchObject({ index: bar.index, pulse: j + 1 });
    }
  }
  rows[2] = { ...at(12.7), end: 16 };
  const filled = reviewTimeline(rows, 2, tempo).recordingClicks(scoreClicks(tempo), offset);
  expect(filled.filter(c => c.strong)).toHaveLength(4);
  expect(reviewTimeline([{ ...at(1), missing: true }], 2, tempo).recordingClicks(scoreClicks(tempo), offset)).toEqual([]);
});

it('完整结果与工程变速、等待拍、无声停留逐拍相同，正负录音偏移都只换算一次', () => {
  const tempo = map(4, [{ beat: 0, durationSec: 1.1 }, { beat: 3.1, durationSec: .7, pulses: 3 },
    { beat: 4, durationSec: 1.2, pulses: 4 }, { beat: 10, durationSec: .6 }]);
  const expected = scoreClicks(tempo);
  for (const offset of [-1.335, .411]) {
    const model = reviewTimeline([0, 1, 2, 3].map(at), 0, tempo, offset);
    expect(model.recordingClicks(expected, offset)).toEqual(expected);
    const part = reviewTimeline([at(0)], 1, tempo, offset);
    const start = tempo.beatToTimeSec(4, 'start'), end = tempo.beatToTimeSec(8, 'start');
    expect(part.recordingClicks(expected, offset)).toEqual(expected.filter(c => c.time >= start && c.time < end));
  }
});

it('未全部匹配时，候选内的变拍、弱起和复合拍分组仍沿用曲谱规则', () => {
  const tempo = new TempoMap({ measures: map(3).getMeasures().map((m, i) => ({
    ...m, numerator: i === 2 ? 3 : 6, denominator: i === 2 ? 4 : 8, durationBeats: i === 0 ? .5 : 3, isPickup: i === 0
  })), keyframes: [{ id: 'a', beat: 0, rightBpm: 120 }] });
  const timeline = reviewTimeline([at(.5), at(1), at(4)], 0, tempo);
  expect(timeline.recordingClicks(scoreClicks(tempo, true), 0).map(c => [Number(c.time.toFixed(6)), c.strong]))
    .toEqual([[.5, true], [1, true], [2.5, false], [4, true], [4.666667, false], [5.333333, false]]);
  expect(timeline.recordingClicks(scoreClicks(tempo), 0)).toHaveLength(10);
});

it('只有中间小节匹配时，小节线上的等待拍在恢复前响，小节内无声停留不插拍', () => {
  const tempo = map(3, [{ beat: 4, durationSec: .6, pulses: 2 }, { beat: 6, durationSec: 1 }]);
  const model = reviewTimeline([{ ...at(1), missing: true }, at(6), { ...at(11), missing: true }], 0, tempo);
  const beats = model.recordingClicks(scoreClicks(tempo), .4);
  const times = beats.map(c => Number((c.time - .4).toFixed(6)));
  expect(times).toHaveLength(6);
  expect(times.slice(0, 3)).toEqual([5.4, 5.7, 6]);
  expect(beats.map(c => c.strong)).toEqual([true, false, true, false, false, false]);
  expect(model.locate(5.7)?.holding).toBe(true);
  expect(model.locate(6)).toMatchObject({ pulse: 1, holding: false });
  const middle = model.bars[0].fileTime(tempo.beatToTimeSec(6, 'start') + .5);
  expect(model.locate(middle)?.holding).toBe(true);
  expect(times[3]).toBeLessThan(middle);
  expect(times[4]).toBeGreaterThan(middle);
});
