import { TempoMap } from '@core/tempo/tempoMap';
import { beforeAll, expect, it } from 'vitest';
import { useProjectStore } from '@renderer/store/projectStore';
import { applyAnalysis, changeOrder, createDraft, stageFill, undoFill, undoOrder,
  type ReviewDraft } from '@core/alignment/reviewDraft';
import { planOrderRemoval } from '@core/alignment/orderRemoval';
import { previewAlignment } from '@core/alignment/proposal';
import { createRequestBuilder } from '@core/alignment/request';
import { playbackScore } from '@core/score/playOrder';
import { edgeReference } from '@core/alignment/edgeFill';
import { middlePlan } from '@core/alignment/middleFill';
import type { Match } from '@core/alignment/guide';

beforeAll(async () => { await useProjectStore.getState().loadDemoScore(); });

// 每节四拍、两秒。未匹配行不占录音时长，录音开头有一秒留白。
function analyzed(...missing: number[]): ReviewDraft {
  const base = useProjectStore.getState().snapshot;
  const draft = createDraft({ ...base,
    measures: base.measures.map((m, i) => ({ ...m, startBeat: 4 * i, durationBeats: 4 })),
    initialBpm: 120,
    keyframes: [{ id: 'start', beat: 0, rightBpm: 120 }, { id: 'end', beat: 36, leftBpm: 120 }],
    externalAudio: { enabled: true, filePath: null, fileName: 'test.wav', sampleRate: 48000, durationSec: 24,
      offsetSec: 0, clipStartSec: 0, clipEndSec: 24, gainDb: 0, keepPreZeroAudio: false } });
  let cursor = 1;
  const rows = base.measures.map((_, i): Match => {
    const start = cursor;
    if (!missing.includes(i)) cursor += 2;
    return { start, end: cursor, quality: .8, missing: start === cursor, gap: 0 };
  });
  return applyAnalysis(draft, { rows, pins: {} }, {});
}

function preview(draft: ReviewDraft) {
  expect(draft.results).toBeDefined();
  return previewAlignment(draft.snapshot, draft.range, draft.results!, draft.waits);
}

it('只跳过未匹配的开头、中间或结尾，保留其他标线和原编号，最后一处跳过后直接可应用', () => {
  const base = analyzed(0, 3, 4, 8);
  const rows = base.results!.rows;
  base.anchors = { 5: 5 };
  base.results!.pins = { 5: 5 };
  base.marks = new Map([[rows[0], '0.2'], [rows[5], '5.084']]);
  const head = changeOrder(base, 0, 1, 'skip');
  expect(head.results?.rows).toEqual(rows.slice(1));
  expect(head.marks).toEqual(new Map([[rows[5], '5.084']]));
  expect(preview(head).next).toBeUndefined();
  const middle = changeOrder(head, 2, 4, 'skip');
  expect(middle.selected).toBe(2);
  expect(middle.anchors).toEqual({ 2: 5 });
  expect(middle.results?.pins).toEqual({ 2: 5 });
  const tail = changeOrder(middle, 5, 6, 'skip');
  expect(tail.selected).toBe(4);
  expect(tail.visits.map(v => v.source)).toEqual([1, 2, 5, 6, 7]);
  expect(tail.results!.rows.map(r => r.start)).toEqual([1, 3, 5, 7, 9]);
  const result = preview(tail);
  expect(result.problem).toBeUndefined();
  expect(result.next?.externalAudio?.offsetSec).toBe(-1);
  expect(result.tempo.getScoreEndTimeSec()).toBeCloseTo(10);
  expect(undoOrder(tail)).toEqual(middle);
  expect(undoOrder(head)).toEqual(base);
  expect(base.marks.get(rows[0])).toBe('0.2');
});

it('部分跳过不消灭其他缺口，停留、变速、疑似重复来源和对应橙线随幸存行移动', () => {
  const base = analyzed(1, 2, 3);
  const rows = base.results!.rows;
  rows[5] = { ...rows[5], gap: .6, repeatFrom: 0 };
  rows[7] = { ...rows[7], gap: 1, repeatFrom: 4 };
  base.waits = { 5: .55, 7: 0 };
  base.marks = new Map([[rows[5], '5.2'], [rows[7], '9.3']]);
  const next = changeOrder(base, 2, 4, 'skip');
  expect(next.waits).toEqual({ 3: .55, 5: 0 });
  expect(next.results!.rows[1].missing).toBe(true);
  expect(next.results!.rows[3].repeatFrom).toBeUndefined();
  expect(next.results!.rows[5].repeatFrom).toBe(2);
  expect(next.marks.get(next.results!.rows[3])).toBe('5.2');
  expect(next.marks.get(next.results!.rows[5])).toBe('9.3');
  expect(rows[5].repeatFrom).toBe(0);
  const done = changeOrder(next, 1, 2, 'skip');
  expect(preview(done).next?.holds).toEqual([{ beat: 8, durationSec: .55 }]);
});

it('局部修正只缩短谱段，保留录音和选段前后接缝的绝对时间，包括右端停留', () => {
  const base = analyzed(4);
  base.snapshot.holds = [{ beat: 28, durationSec: .7 }];
  base.range = { from: 2, to: 7, protect: false };
  base.results = { rows: [4, 6.5, 9, 9, 11.5].map((start, i) =>
    ({ start, end: i === 2 ? start : start + 2.5, gap: 0, quality: 1, missing: i === 2 })), pins: { 2: 4, 7: 14 } };
  const next = changeOrder(base, 4, 5, 'skip');
  expect(next.results?.pins).toEqual({ 2: 4, 6: 14 });
  const result = preview(next);
  expect(result.problem).toBeUndefined();
  expect(result.tempo.beatToTimeSec(8)).toBeCloseTo(4);
  expect(result.tempo.beatToTimeSec(24, 'start')).toBeCloseTo(14);
  expect(result.tempo.beatToTimeSec(24)).toBeCloseTo(14.7);
  expect(result.tempo.getScoreEndTimeSec()).toBeCloseTo(18.7);
});

it('受保护的原小节线、拍内关键帧和终点不提前，剪切产生的新接缝不锁死', () => {
  const base = analyzed(2);
  base.range.protect = true;
  base.snapshot.keyframes.splice(1, 0, ...[18, 24].map(beat =>
    ({ id: 'k' + beat, beat, leftBpm: 120, rightBpm: 120 })));
  base.results = { rows: [0, 2.5, 5, 5, 8, 10, 12, 14, 16].map((start, i) =>
    ({ start, end: i === 2 ? start : start + 2, gap: 0, quality: 1, missing: i === 2 })), pins: { 0: 0, 6: 12, 9: 18 } };
  const next = changeOrder(base, 2, 3, 'skip');
  const result = preview(next);
  expect(result.problem).toBeUndefined();
  expect(result.next?.externalAudio?.offsetSec).toBe(0);
  expect(result.tempo.beatToTimeSec(8)).toBeCloseTo(5, 1);
  expect(result.tempo.beatToTimeSec(14)).toBeCloseTo(9);
  expect(result.tempo.beatToTimeSec(20)).toBeCloseTo(12);
  expect(result.tempo.getScoreEndTimeSec()).toBeCloseTo(18);
  const score = playbackScore(useProjectStore.getState().scoreBundle!, next.snapshot.playOrder);
  const buildRequest = createRequestBuilder(score, new TempoMap(next.snapshot));
  const request = buildRequest(next.snapshot.externalAudio, next.range, { 2: 5.012 }, undefined, next.results!.protection);
  expect(request.pins).toEqual({ 0: 0, 2: 5.012, 5: 12, 8: 18 });
});

it('拍位存在浮点误差时，手动锁定、原有关键帧与新裁切接缝仍能区分', () => {
  const base = analyzed(1, 4);
  base.range.protect = true;
  base.snapshot.keyframes.splice(1, 0, { id: 'near', beat: 24 - 6e-9, leftBpm: 120, rightBpm: 120 });
  const next = changeOrder(changeOrder(base, 1, 2, 'skip'), 3, 4, 'skip');
  const score = playbackScore(useProjectStore.getState().scoreBundle!, next.snapshot.playOrder);
  const buildRequest = createRequestBuilder(score, new TempoMap(next.snapshot));
  const request = buildRequest(next.snapshot.externalAudio, next.range, { 1: 2.1 }, undefined, next.results!.protection);
  expect(request.pins[1]).toBe(2.1);
  expect(request.pins[3]).toBeUndefined();
  expect(request.pins[4]).toBeCloseTo(12, 7);
  expect(request.pins[7]).toBe(18);
});

it('夹有已识别、低置信度或已补齐小节，以及再演时，仍需重新分析', () => {
  const base = analyzed(2, 3);
  base.results!.rows[1].quality = 0;
  expect(changeOrder(base, 1, 4, 'skip').results).toBeUndefined();
  expect(changeOrder(base, 2, 4, 'repeat').results).toBeUndefined();
  const plan = middlePlan(base.snapshot, base.range, base.results!, 2, {});
  expect(changeOrder(stageFill(base, plan), 2, 3, 'skip').results).toBeUndefined();
  expect(() => changeOrder(base, 0, 9, 'skip')).toThrow();
});

it('多处漏奏可单独撤回中间一次，保留同一轮分析和其后手动修改的橙线', () => {
  const base = analyzed(0, 2, 6);
  const head = changeOrder(base, 0, 1, 'skip');
  const middle = changeOrder(head, 1, 2, 'skip');
  const last = changeOrder(middle, 4, 5, 'skip');
  last.marks = new Map([[base.results!.rows[8], '11.100']]);
  const { next } = planOrderRemoval(last, middle.order!);
  expect(next.visits.map(v => v.source)).toEqual([1, 2, 3, 4, 5, 7, 8]);
  expect(next.results?.rows.map(r => r.missing)).toEqual([false, true, false, false, false, false, false]);
  expect(next.marks.get(next.results!.rows[6])).toBe('11.100');
  expect(preview(changeOrder(next, 1, 2, 'skip')).next).toBeDefined();
});

it('即时撤回漏奏只恢复所跳过的小节，不丢失随后校对的橙线、停留和谱前开关', () => {
  const base = analyzed(1, 2);
  const rows = base.results!.rows;
  rows[5].gap = .7;
  base.marks.set(rows[1], '3.220');
  base.marks.set(rows[4], '5.130');
  const next = changeOrder(base, 1, 3, 'skip');
  next.waits = { 3: .6 };
  next.marks = new Map([[rows[5], '7.420']]);
  next.snapshot = { ...next.snapshot, externalAudio: { ...next.snapshot.externalAudio!, keepPreZeroAudio: true } };
  const restored = planOrderRemoval(next, next.order!).next;
  expect(restored.results).toBe(base.results);
  expect(restored.waits).toEqual({ 5: .6 });
  expect(restored.marks).toEqual(new Map([[rows[1], '3.220'], [rows[5], '7.420']]));
  expect(restored.snapshot.externalAudio?.keepPreZeroAudio).toBe(true);
});

it('插线后跳过另一处漏奏，保留推算位置并能安全撤回插线', () => {
  const base = analyzed(1, 4, 5);
  const plan = middlePlan(base.snapshot, base.range, base.results!, 4, {});
  const filled = stageFill(base, plan);
  const shorter = changeOrder(filled, 1, 2, 'skip');
  expect(preview(shorter).next).toBeDefined();
  const undone = undoFill(shorter);
  expect(undone.snapshot.playOrder).toEqual(shorter.snapshot.playOrder);
  expect(undone.results!.rows).toEqual(base.results!.rows.filter((_, i) => i !== 1));
  expect(undoOrder(shorter)).toEqual(filled);
});

it('首尾推算后手动跳过漏奏，撤回补齐时不恢复用户手动跳过的段落', () => {
  const base = analyzed(0, 1, 5);
  const plan = edgeReference(base.snapshot, base.range, base.results!.rows, 'start')!.plan(120)!;
  expect(plan.skipped).toBe(1);
  const filled = stageFill(base, plan);
  const shorter = changeOrder(filled, 4, 5, 'skip');
  expect(preview(shorter).next).toBeDefined();
  const undone = undoFill(shorter);
  expect(undone.visits.map(v => v.source)).toEqual([0, 1, 2, 3, 4, 6, 7, 8]);
  expect(undone.results?.rows).toEqual(base.results!.rows.filter((_, i) => i !== 5));
  expect(undone.order?.before).toBe(base);
  const history = planOrderRemoval(shorter, filled.order!);
  expect(history.dependent).toEqual([]);
  expect(history.next.visits).toEqual(undone.visits);
  expect(history.next.results?.rows).toEqual(undone.results?.rows);
  expect(history.next.fills).toHaveLength(0);
});

it('中途已重算，单独撤回较早的跳过不能把两次分析的录音时间拼在一起', () => {
  const base = analyzed(1, 4);
  const first = changeOrder(base, 1, 2, 'skip');
  const current = applyAnalysis(first, { rows: first.results!.rows.map(r =>
    ({ ...r, start: r.start + .1, end: r.end + .1 })), pins: {} }, {});
  const last = changeOrder(current, 3, 4, 'skip');
  expect(last.results!.rows[0].start).toBe(1.1);
  const { next } = planOrderRemoval(last, first.order!);
  expect(next.results).toBeUndefined();
  expect(next.visits.map(v => v.source)).toEqual([0, 1, 2, 3, 5, 6, 7, 8]);
});
