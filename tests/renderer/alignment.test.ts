import { it, expect } from 'vitest';
import { describeBars } from '@core/alignment/barLabels';
import { buildRequest } from '@core/alignment/request';
import { makeProposal } from '@core/alignment/proposal';
import type { Match } from '@core/alignment/guide';
import { TempoMap } from '@core/tempo/tempoMap';
import { useProjectStore } from '@renderer/store/projectStore';

it('同一原谱小节展开后按遍次标注，编号相同的不同小节不误算为反复', async () => {
  await useProjectStore.getState().loadDemoScore();
  const { sequence } = useProjectStore.getState().scoreBundle!;
  const labels = describeBars([...sequence, { ...sequence[0], sourceBarIndex: 100 }]);
  expect(labels[0].title).toBe('演奏第 1 小节 · 原谱第 1 小节 · 第 1 遍');
  expect(labels[3].title).toBe('演奏第 4 小节 · 原谱第 1 小节 · 第 2 遍');
  expect(labels.at(-1)?.occurrence).toBe('');
});

function at(start: number, end = start + 2): Match {
  return { start, end, missing: false, gap: 0, quality: .9 };
}

it('从带空白的录音拟合渐快曲线，保留锚点、录音原始裁剪与局部以外时序', async () => {
  await useProjectStore.getState().loadDemoScore();
  const base = { ...useProjectStore.getState().snapshot, externalAudio: {
    fileName: 'guide.wav', filePath: null, durationSec: 24, sampleRate: 48000, gainDb: 0, offsetSec: 0,
    enabled: true, keepPreZeroAudio: false, clipStartSec: 0, clipEndSec: 24
  } };
  const target = new TempoMap({ measures: base.measures, keyframes: [
    { id: 'a', beat: 0, rightBpm: 90 }, { id: 'b', beat: 36, leftBpm: 155 }
  ] });
  const rows = base.measures.map((m, i) => at(1 + target.beatToTimeSec(m.startBeat),
    1 + target.beatToTimeSec(target.getBarStartBeat(i + 1))));
  const fitted = makeProposal(base, { from: 0, to: 9, protect: false }, rows, { 4: rows[4].start });
  expect(fitted.externalAudio?.offsetSec).toBe(-1);
  expect(fitted.externalAudio?.clipEndSec).toBe(23);
  expect(fitted.keyframes).toHaveLength(3);
  const map = new TempoMap(fitted);
  expect(map.beatToTimeSec(16)).toBeCloseTo(target.beatToTimeSec(16), 6);
  const protectedRange = { from: 0, to: 9, protect: true };
  const { pins } = buildRequest(useProjectStore.getState().scoreBundle!, fitted, protectedRange, {});
  expect(pins[4]).toBeCloseTo(rows[4].start);
  expect(pins[9]).toBeCloseTo(rows[8].end);
  const wrong = rows.map(m => at(m.start, m.end));
  wrong[4].start += .09;
  wrong[8].end -= .25;
  const preserved = new TempoMap(makeProposal(fitted, protectedRange, wrong, pins));
  expect(preserved.beatToTimeSec(16)).toBeCloseTo(map.beatToTimeSec(16));
  expect(preserved.getScoreEndTimeSec()).toBeCloseTo(map.getScoreEndTimeSec());
  // 同一锚点前增加停留，必须压缩前段，不能拖动已保护的绝对时刻。
  const withWait = new TempoMap(makeProposal(fitted, protectedRange, rows, pins, [{ beat: 16, durationSec: .4 }]));
  expect(withWait.beatToTimeSec(16, 'start')).toBeCloseTo(map.beatToTimeSec(16) - .4, 7);
  expect(withWait.beatToTimeSec(16)).toBeCloseTo(map.beatToTimeSec(16), 7);
  expect(withWait.getScoreEndTimeSec()).toBeCloseTo(map.getScoreEndTimeSec(), 7);
  expect(() => makeProposal(fitted, protectedRange, rows, pins, [{ beat: 16, durationSec: 8 }])).toThrow();
  const score = useProjectStore.getState().scoreBundle!;
  expect(() => buildRequest(score, fitted, protectedRange, { 5: .3 })).toThrow(/演奏第 6 小节.*晚于演奏第 5 小节/);
  const short = { ...fitted, externalAudio: { ...fitted.externalAudio!, clipEndSec: 12 } };
  expect(() => buildRequest(score, short, protectedRange, {})).toThrow(/第 9 小节结束.*00:13.000.*取消/);
  expect(() => buildRequest(score, short, { ...protectedRange, protect: false }, {})).not.toThrow();
  const subset = rows.slice(3, 6);
  subset[1] = at(subset[1].start + .08);
  const local = makeProposal(fitted, { from: 3, to: 6, protect: false }, subset, {});
  for (const beat of [0, 3, 12, 24, 31, 36]) {
    expect(new TempoMap(local).beatToTimeSec(beat)).toBeCloseTo(map.beatToTimeSec(beat), 7);
  }
});
