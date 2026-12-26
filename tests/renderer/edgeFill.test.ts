import { beforeAll, expect, it } from 'vitest';
import { applyFill, extendDraft, revertFill } from '@core/alignment/fillDraft';
import { middlePlan } from '@core/alignment/middleFill';
import { edgeReference } from '@core/alignment/edgeFill';
import type { Match } from '@core/alignment/guide';
import { makeProposal, previewAlignment } from '@core/alignment/proposal';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import { TempoMap } from '@core/tempo/tempoMap';
import { useProjectStore } from '@renderer/store/projectStore';

beforeAll(async () => { await useProjectStore.getState().loadDemoScore(); });

const bar = (start: number, missing = false): Match => ({ start, end: start + 2, missing, gap: 0, quality: .8 });
function setup(count: number, durationSec: number) {
  const base = useProjectStore.getState().snapshot;
  const snapshot: EditableProjectSnapshot = { ...base,
    measures: Array.from({ length: count }, (_, i) => ({
      ...base.measures[0], measureIndex: i, startBeat: i * 4, durationBeats: 4 })),
    keyframes: [{ id: 'a', beat: 0, rightBpm: 140 }, { id: 'b', beat: count * 4, leftBpm: 140 }],
    externalAudio: { enabled: true, filePath: null, fileName: 'test.wav', sampleRate: 48000, durationSec,
      offsetSec: -1, clipStartSec: -1, clipEndSec: durationSec - 1, gainDb: 0, keepPreZeroAudio: false } };
  return { snapshot, range: { from: 0, to: count, protect: false } };
}

it('开头二十小节未识别但仅多五节，补十五节并只在草稿跳过五节，锁定与停留选择随之重编号', () => {
  const { snapshot, range } = setup(24, 40);
  const rows = Array.from({ length: 24 }, (_, i) => bar((i - 5) * 2, i < 20));
  const ref = edgeReference(snapshot, range, rows, 'start')!;
  expect(ref).toMatchObject({ index: 20, bpm: 120, count: 20 });
  const plan = ref.plan(ref.bpm)!;
  expect(plan).toMatchObject({ skipped: 5, partial: 0 });
  expect(plan.filled).toHaveLength(15);
  const d = extendDraft(snapshot, range, { rows, pins: { 21: 32 } }, { 21: 32 }, { 22: 1 }, plan);
  expect(d.snapshot.playOrder).toEqual(Array.from({ length: 19 }, (_, i) => i + 5));
  expect(d.results.rows[0]).toMatchObject({ inferred: 'start', start: 0 });
  expect(d.results.rows[15]).toEqual(rows[20]);
  expect(d.anchors).toEqual({ 16: 32 });
  expect(d.results.pins).toEqual(d.anchors);
  expect(d.waits).toEqual({ 17: 1 });
  expect(snapshot.playOrder).toBeUndefined();
  expect(rows[0].missing).toBe(true);
  const tempo = new TempoMap(makeProposal(d.snapshot, d.range, d.results.rows, d.results.pins));
  expect(tempo.bpmAtBeat(1)).toBeCloseTo(120);
  expect(tempo.beatToTimeSec(60)).toBeCloseTo(30);
  expect(tempo.getKeyframes().length).toBeLessThan(6);
});

it('首尾均有小节只缺 0.1 秒，保留不完整小节并尊重原始录音裁剪', () => {
  const { snapshot, range } = setup(9, 18);
  snapshot.externalAudio!.clipStartSec = .1;
  snapshot.externalAudio!.clipEndSec = 11.9;
  const rows = Array.from({ length: 9 }, (_, i) => bar(2 * i - 1, i < 3 || i > 4));
  const start = edgeReference(snapshot, range, rows, 'start')!.plan(120)!;
  expect(start.partial).toBeCloseTo(.1);
  expect(start.skipped).toBe(1);
  const a = extendDraft(snapshot, range, { rows, pins: {} }, {}, {}, start);
  const end = edgeReference(a.snapshot, a.range, a.results.rows, 'end')!.plan(120)!;
  expect(end.partial).toBeCloseTo(.1);
  expect(end.skipped).toBe(2);
  const b = extendDraft(a.snapshot, a.range, a.results, {}, {}, end);
  const next = makeProposal(b.snapshot, b.range, b.results.rows, b.results.pins);
  expect(next.playOrder).toEqual([1, 2, 3, 4, 5, 6]);
  expect(next.externalAudio).toMatchObject({ offsetSec: -1, clipStartSec: .1, clipEndSec: 11.9 });
  expect(new TempoMap(next).getScoreEndTimeSec()).toBeCloseTo(12);
});

it('弱起和变拍按实际拍数推算，计入小节内和接缝处停留，可自选参考速度', () => {
  const { snapshot, range } = setup(3, 12);
  snapshot.measures[0] = { ...snapshot.measures[0], durationBeats: 1, isPickup: true };
  snapshot.measures[1] = { ...snapshot.measures[1], startBeat: 1, durationBeats: 3, numerator: 6, denominator: 8 };
  snapshot.measures[2].startBeat = 4;
  snapshot.keyframes[1].beat = 8;
  snapshot.holds = [{ beat: 2, durationSec: 1 }, { beat: 4, durationSec: .5 }, { beat: 6, durationSec: .5 }];
  const rows = [bar(0, true), bar(0, true), { ...bar(5), end: 7.5 }];
  const ref = edgeReference(snapshot, range, rows, 'start')!;
  expect(ref.bpm).toBe(120);
  expect(ref.plan(120)!.filled.map(m => m.start)).toEqual([1.5, 2]);
  expect(ref.plan(60)!.partial).toBeCloseTo(.5);
  expect(ref.plan(0)).toBeUndefined();
  expect(ref.plan(501)).toBeUndefined();
});

it('不跨越中间缺口、手动锁定、局部接缝或时间保护，整段超出时可仅跳过', () => {
  const { snapshot, range } = setup(5, 10);
  const rows = [bar(0, true), bar(0), bar(2, true), bar(4), bar(6, true)];
  expect(edgeReference(snapshot, { ...range, from: 2 }, rows.slice(2), 'start')).toBeUndefined();
  expect(edgeReference(snapshot, { ...range, to: 3 }, rows.slice(0, 3), 'end')).toBeUndefined();
  expect(edgeReference(snapshot, { ...range, protect: true }, rows, 'end')).toBeUndefined();
  const plan = edgeReference(snapshot, range, rows, 'start')!.plan(120)!;
  expect(plan.skipped).toBe(1);
  expect(plan.filled).toHaveLength(0);
  expect(() => extendDraft(snapshot, range, { rows, pins: { 0: .5 } }, {}, {}, plan)).toThrow(/锁定/);
  const d = extendDraft(snapshot, range, { rows, pins: {} }, {}, {}, plan);
  expect(d.results.rows[1].missing).toBe(true);
  expect(d.results.rows.at(-1)!.missing).toBe(true);
  expect(() => makeProposal(d.snapshot, d.range, d.results.rows, {})).toThrow(/尚未定位/);
});

it('曲中有缺口时，试听仍按各自选择的首尾速度，保留中段旧速度和内部停留', () => {
  const { snapshot, range } = setup(7, 32);
  snapshot.holds = [{ beat: 1, durationSec: .75 }];
  const rows = Array.from({ length: 7 }, (_, i) => bar(5 + 2 * i, i !== 2 && i !== 4));
  const start = edgeReference(snapshot, range, rows, 'start')!.plan(120)!;
  const end = edgeReference(snapshot, range, rows, 'end')!.plan(80)!;
  const a = extendDraft(snapshot, range, { rows, pins: {} }, {}, {}, start);
  const b = extendDraft(a.snapshot, a.range, a.results, {}, {}, end);
  const { tempo, next } = previewAlignment(b.snapshot, b.range, b.results, {});
  expect(next).toBeUndefined();
  expect(tempo.bpmAtBeat(2)).toBeCloseTo(120);
  expect(tempo.beatToTimeSec(8)).toBeCloseTo(4.75);
  expect(tempo.bpmAtBeat(16)).toBeCloseTo(140);
  expect(tempo.bpmAtBeat(24)).toBeCloseTo(80);
  expect(snapshot.keyframes).toHaveLength(2);
});

it('先插线再跳过曲首，逆序撤回保留原行、手工锁定和后来编辑的停留', () => {
  const { snapshot, range } = setup(10, 19);
  const rows = Array.from({ length: 10 }, (_, i) => bar(2 * (i - 2), i < 3 || i === 6));
  const anchors = { 4: 4 };
  const draft = { snapshot, range, results: { rows, pins: anchors }, anchors, waits: {}, selected: 6 };
  const mid = middlePlan(snapshot, range, draft.results, 6, { 6: '8.15' });
  const a = applyFill(draft, mid);
  expect(() => applyFill(a.next, mid)).toThrow(/已变化/);
  const b = applyFill(a.next, edgeReference(snapshot, range, a.next.results.rows, 'start')!.plan(120)!);
  expect(b.next.results.rows[4].start).toBe(8.15);
  expect(b.next.anchors).toEqual({ 2: 4 });
  const c = revertFill({ ...b.next, waits: { 5: .32 } }, b.step);
  const original = revertFill(c, a.step);
  expect(original.results.rows).toEqual(rows);
  expect(original.results.rows[6]).toBe(rows[6]);
  expect(original.selected).toBe(6);
  expect(original.waits).toEqual({ 7: .32 });
  expect(original.anchors).toEqual(anchors);
});

it('补齐不会把已经决定按变速吸收的额外录音再扣一遍', () => {
  const { snapshot, range } = setup(5, 14);
  const rows = [bar(0, true), bar(0, true), { ...bar(4), gap: 1 }, { ...bar(6), gap: .2 }, bar(8)];
  const ref = edgeReference(snapshot, range, rows, 'start', { 2: 0, 3: 0 })!;
  expect(ref.bpm).toBe(120);
  expect(ref.plan(ref.bpm)!.filled.map(m => m.start)).toEqual([0, 2]);
});
