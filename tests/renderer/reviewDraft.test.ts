import { beforeAll, expect, it } from 'vitest';
import { useProjectStore } from '@renderer/store/projectStore';
import { applyAnalysis, changeOrder, changeRange, createDraft, stageFill, undoFill, undoOrder } from '@core/alignment/reviewDraft';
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
