import { TempoMap } from '@core/tempo/tempoMap';
import { beforeAll, expect, it } from 'vitest';
import { useProjectStore } from '@renderer/store/projectStore';
import { applyAnalysis, changeOrder, changeRange, createDraft, stageFill, undoFill, undoOrder, keepOnlyRange } from '@core/alignment/reviewDraft';
import { createRequestBuilder } from '@core/alignment/request';
import { playbackScore } from '@core/score/playOrder';
import { planOrderRemoval } from '@core/alignment/orderRemoval';
import { describeOrder, visitRange } from '@core/alignment/reviewOrder';
import type { Match } from '@core/alignment/guide';
import { edgeReference } from '@core/alignment/edgeFill';

beforeAll(async () => { await useProjectStore.getState().loadDemoScore(); });

function start() {
  const { snapshot } = useProjectStore.getState();
  return createDraft({ ...snapshot, externalAudio: {
    enabled: true, filePath: null, fileName: 'test.wav', sampleRate: 48000, durationSec: 14,
    offsetSec: 0, clipStartSec: 0, clipEndSec: 14, gainDb: 0, keepPreZeroAudio: false
  } });
}

function matches(n: number): Match[] {
  return Array.from({ length: n }, (_, i) => ({ start: 2 * i, end: 2 * i + 2, gap: 0, missing: false, quality: .8 }));
}

it('局部换序立即移动手动锁定，不复制锁定，不沿用旧识别时间，连续重算仍能按次撤回', () => {
  const rows = matches(5);
  const base = { ...start(), range: { from: 2, to: 7, protect: true }, selected: 4,
    results: { rows, pins: { 2: 0, 3: 2, 6: 8 } }, waits: { 5: .5 },
    marks: new Map([[rows[2], '4.25']]), anchors: { 1: .5, 3: 2, 6: 8, 8: 12 } };
  const repeated = changeOrder(base, 3, 5, 'repeat');
  expect(repeated.snapshot.playOrder).toEqual([0, 1, 2, 3, 4, 3, 4, 5, 6, 7, 8]);
  expect(repeated.range).toEqual({ from: 2, to: 9, protect: true });
  expect(repeated.anchors).toEqual({ 1: .5, 3: 2, 8: 8, 10: 12 });
  expect(repeated.selected).toBe(5);
  expect(repeated.results).toBeUndefined();
  expect(repeated.marks.size).toBe(0);
  expect(repeated.waits).toEqual({});
  const skipped = changeOrder(repeated, 2, 4, 'skip');
  expect(skipped.snapshot.playOrder).toEqual([0, 1, 4, 3, 4, 5, 6, 7, 8]);
  expect(skipped.anchors).toEqual({ 1: .5, 6: 8, 8: 12 });
  expect(skipped.selected).toBe(2);
  expect(skipped.order).toMatchObject({ mode: 'skip', from: 2, to: 4 });
  const ready = applyAnalysis(skipped, { rows: matches(5), pins: { 6: 8 } }, skipped.anchors);
  const repinned = applyAnalysis(ready, { rows: matches(5), pins: { 5: 6, 6: 8 } }, { 5: 6, 6: 8 });
  expect(undoOrder(repinned)).toBe(repeated);
  expect(undoOrder(repeated)).toBe(base);
  expect(undoOrder(base)).toBe(base);
  expect(base.marks.get(rows[2])).toBe('4.25');
  expect(base.snapshot.playOrder).toBeUndefined();
});

it('局部尾段跳过选中前一节，换范围后仍可撤回，越界或清空当前选区均拒绝', () => {
  const base = changeRange(start(), { from: 2, to: 7, protect: false });
  const shorter = changeOrder(base, 5, 7, 'skip');
  expect(shorter.selected).toBe(4);
  expect(undoOrder(changeRange(shorter, { from: 0, to: 6, protect: true }))).toBe(base);
  for (const [from, to] of [[2, 7], [1, 3], [3, 8], [4, 4], [2.5, 4]]) {
    expect(() => changeOrder(base, from, to, 'skip')).toThrow();
  }
  expect(() => changeOrder(changeRange(base, { ...base.range, from: -1 }), 1, 2, 'repeat')).toThrow();
});

it.each(['start', 'end'] as const)('首尾补齐带来的跳过也记在顺序里，两个撤回入口一致且重算后仍有记录 %s', side => {
  const draft = start();
  const rows = matches(9);
  rows.forEach((row, i) => {
    row.missing = side === 'start' ? i < 3 : i > 5;
    if (side === 'start') { row.start -= 4; row.end -= 4; }
  });
  const base = applyAnalysis(draft, { rows, pins: {} }, {});
  const plan = edgeReference(base.snapshot, base.range, rows, side)!.plan(120)!;
  expect(plan.skipped).toBe(2);
  const shorter = stageFill(base, plan);
  expect(shorter.order).toMatchObject({ from: side === 'start' ? 0 : 7, to: side === 'start' ? 2 : 9, mode: 'skip' });
  expect(shorter.results?.rows).toHaveLength(7);
  expect(undoFill(shorter)).toEqual(undoOrder(shorter));
  expect(undoFill(shorter).order).toBeUndefined();
  const longer = changeOrder(shorter, 1, 2, 'repeat');
  expect(undoOrder(longer)).toBe(shorter);
  const analyzed = applyAnalysis(shorter, { rows: matches(7), pins: {} }, {});
  expect(analyzed.fills).toHaveLength(0);
  expect(undoOrder(analyzed)).toBe(base);
});

it('停留与变速选择随连续调整移位，只交给录音中起点与长度都未变的同一空档', () => {
  const rows = matches(9);
  for (const i of [1, 3, 6, 8]) rows[i].gap = .5;
  const base = { ...start(), results: { rows, pins: {} }, waits: { 1: .4, 3: .9, 6: 0, 8: 1.5 } };
  const more = changeOrder(base, 1, 3, 'repeat');
  const less = changeOrder(more, 5, 6, 'skip');
  const updated = matches(10);
  updated[1] = rows[1];
  updated[3] = rows[1];
  updated[7] = rows[6];
  updated[9] = { ...rows[8], start: rows[8].start + .1 };
  expect(applyAnalysis(less, { rows: updated, pins: {} }, {}).waits).toEqual({ 1: .4, 7: 0 });
  expect(applyAnalysis(base, { rows: rows.map(row => ({ ...row, gap: .4 })), pins: {} }, {}).waits).toEqual({});
});

function describeDraft(draft: ReturnType<typeof start>) {
  return describeOrder(useProjectStore.getState().scoreBundle!.sequence, draft.visits, draft.order, draft.range);
}

it('草稿显示跳过处的接缝和实际来源，再演的每一遍有独立身份', () => {
  const skipped = changeOrder(start(), 5, 8, 'skip');
  const labels = describeDraft(skipped).labels;
  expect(labels.map(l => l.number)).toEqual([1, 2, 3, 4, 5, 9]);
  expect(labels[5].before).toContain('已跳过 6–8');
  expect(labels[5].text).toBe('第 9 小节');
  const repeated = changeOrder(skipped, 3, 5, 'repeat');
  const review = describeDraft(repeated);
  expect(review.labels.map(l => l.number)).toEqual([1, 2, 3, 4, 5, 4, 5, 9]);
  expect(review.labels[3].text).toContain('第 1 遍');
  expect(review.labels[5].text).toContain('第 2 遍');
  expect(review.labels[5].before).toContain('再演 4–5');
  expect(review.labels[7].before).toContain('已跳过 6–8');
  expect(review.entries.map(e => e.index)).toEqual([5, 7]);
  expect(repeated.visits[5]).not.toBe(repeated.visits[3]);
});

it('单独恢复早先跳过的谱段，独立再演和后加的手动锁定保留，旧匹配时间失效', () => {
  const base = { ...start(), anchors: { 2: 4, 7: 14 } };
  const first = changeOrder(base, 1, 4, 'skip');
  const second = changeOrder(first, 2, 4, 'repeat');
  const analyzed = applyAnalysis(second, { rows: matches(8), pins: {} }, { 4: 10, 6: 12 });
  const { next, dependent } = planOrderRemoval(analyzed, first.order!);
  expect(dependent).toEqual([]);
  expect(next.snapshot.playOrder).toEqual([0, 1, 2, 3, 4, 5, 6, 5, 6, 7, 8]);
  expect(next.anchors).toEqual({ 2: 4, 7: 10, 9: 12 });
  expect(next.visits[7]).toBe(second.visits[4]);
  expect(next.results).toBeUndefined();
  expect(next.order?.before.order).toBeUndefined();
  expect(next.range.to).toBe(11);
  expect(undoOrder(next).snapshot.measures).toHaveLength(9);
  expect(analyzed.snapshot.measures).toHaveLength(8);
});

it('再演的副本被再次操作时，预告直接和间接依赖，只保留无关的改动', () => {
  const a = changeOrder(start(), 1, 4, 'repeat');
  const b = changeOrder(a, 4, 6, 'repeat');
  const c = changeOrder(b, 6, 7, 'skip');
  const d = changeOrder(c, 0, 1, 'skip');
  const { next, dependent } = planOrderRemoval(d, a.order!);
  expect(dependent).toEqual([b.order, c.order]);
  expect(next.snapshot.playOrder).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(describeDraft(next).entries).toHaveLength(1);
  expect(d.snapshot.measures).toHaveLength(12);
});

it('跨过旧接缝的后续操作不能悄悄扩大到恢复的小节', () => {
  const a = changeOrder(start(), 2, 5, 'skip');
  const b = changeOrder(a, 1, 3, 'repeat');
  const { next, dependent } = planOrderRemoval(b, a.order!);
  expect(dependent).toEqual([b.order]);
  expect(next.snapshot.playOrder).toBeUndefined();
  expect(next.snapshot.measures).toHaveLength(9);
});

it('仅演奏所选范围是草稿上的首尾跳过，既可单独恢复，又能重新寻找第一拍', () => {
  const base = changeRange(start(), { from: 1, to: 7, protect: true });
  const draft = keepOnlyRange(base);
  const score = useProjectStore.getState().scoreBundle!;
  const local = createRequestBuilder(score, new TempoMap(base.snapshot))(
    base.snapshot.externalAudio, { ...base.range, protect: false }, {});
  expect(local.pins[0]).toBeGreaterThan(0);
  expect(draft.range).toEqual({ from: 0, to: 6, protect: false });
  expect(draft.snapshot.playOrder).toEqual([1, 2, 3, 4, 5, 6]);
  const buildRequest = createRequestBuilder(playbackScore(score, draft.snapshot.playOrder), new TempoMap(draft.snapshot));
  const request = buildRequest(draft.snapshot.externalAudio, draft.range, {});
  expect(request.pins).toEqual({});
  const { entries, labels } = describeDraft(draft);
  expect(entries).toHaveLength(2);
  expect(labels[0].before).toContain('已跳过 1');
  expect(labels[5].after).toContain('已跳过 8–9');
  const restored = planOrderRemoval(draft, entries.find(e => e.step.from === 7)!.step);
  expect(restored.next.snapshot.playOrder).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(restored.next.range).toEqual({ from: 0, to: 8, protect: false });
  expect(base.snapshot.playOrder).toBeUndefined();
  expect(undoOrder(undoOrder(draft))).toBe(base);
});

it('混合遍次的范围不合并，重复之后的锁定报错仍用草稿中的小节号和遍次', () => {
  const repeat = changeOrder(start(), 2, 4, 'repeat');
  const { labels } = describeDraft(repeat);
  expect(visitRange(labels, 1, 6)).toBe('第 2 小节、第 3–4 小节（第 1 遍）、第 3–4 小节（第 2 遍）');
  const bundle = playbackScore(useProjectStore.getState().scoreBundle!, repeat.snapshot.playOrder);
  const buildRequest = createRequestBuilder(bundle, new TempoMap(repeat.snapshot));
  expect(() => buildRequest(repeat.snapshot.externalAudio, { ...repeat.range, protect: false }, { 4: 20 },
    i => labels[i].text)).toThrow(/第 3 小节 · 第 2 遍起点/);
});

it('撤回早先的再演，独立的补齐跳过保留出处，过期的推算结果不回填', () => {
  const a = changeOrder(start(), 6, 8, 'repeat');
  const rows = matches(11);
  rows.forEach((m, i) => { m.missing = i < 3; m.start -= 4; m.end -= 4; });
  const b = applyAnalysis(a, { rows, pins: {} }, {});
  const plan = edgeReference(b.snapshot, b.range, rows, 'start')!.plan(120)!;
  const c = stageFill(b, plan);
  expect(plan.skipped).toBe(2);
  const { next, dependent } = planOrderRemoval(c, a.order!);
  expect(dependent).toHaveLength(0);
  expect(next.results).toBeUndefined();
  expect(next.fills).toHaveLength(0);
  expect(next.snapshot.playOrder).toEqual([2, 3, 4, 5, 6, 7, 8]);
  expect(describeDraft(next).entries[0].detail).toBe('补齐开头');
  expect(undoOrder(next).visits).toHaveLength(9);
});

it('恢复旧跳过可能使后来的再演超过单节上限，应告知关联而不丢弃无关操作', () => {
  let base = start();
  for (const count of [1, 2, 4, 8]) base = changeOrder(base, 0, count, 'repeat');
  const skipped = changeOrder(base, 0, 1, 'skip');
  const repeat = changeOrder(skipped, 0, 1, 'repeat');
  const last = changeOrder(repeat, 16, 17, 'skip');
  const { next, dependent } = planOrderRemoval(last, skipped.order!);
  expect(dependent).toHaveLength(1);
  expect(dependent[0]).toBe(repeat.order);
  expect(next.snapshot.playOrder?.filter(n => n === 0)).toHaveLength(16);
  expect(next.snapshot.playOrder).not.toContain(1);
  expect(() => playbackScore(useProjectStore.getState().scoreBundle!, next.snapshot.playOrder)).not.toThrow();
});
