import { expect, it } from 'vitest';
import { TempoMap } from '@core/tempo/tempoMap';
import { recordingBounds } from '@core/alignment/guide';
import { reviewTimeline, visibleMarkers, waveView, zoomAt } from '@renderer/components/alignment/reviewTimeline';

const at = (start: number) => ({ start, end: start + 2, quality: .9, gap: 0, missing: false });
function map(n: number, holds: { beat: number; durationSec: number }[] = []) {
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
