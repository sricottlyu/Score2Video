import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { arrangeBars } from '../score/playOrder';
import type { EdgePlan } from './edgeFill';
import type { MiddlePlan } from './middleFill';
import type { AlignmentResults, BarTimes, Match } from './guide';
import type { AnalysisRange } from './proposal';

export type FillPlan = EdgePlan | MiddlePlan;
export interface FillDraft {
  snapshot: EditableProjectSnapshot;
  range: AnalysisRange;
  results: AlignmentResults;
  anchors: BarTimes;
  waits: BarTimes;
  selected: number;
}

// 首尾最多两次，可能修改演奏顺序。中段可以有许多处，只保留被替换的原行。
export type FillStep =
  | { plan: EdgePlan; before: FillDraft }
  | { plan: MiddlePlan; removed: Match[]; selected: number };

export function applyFill(draft: FillDraft, plan: FillPlan): { next: FillDraft; step: FillStep } {
  const { snapshot, range, results, anchors, waits, selected } = draft;
  if (plan.side !== 'middle') {
    return { next: extendDraft(snapshot, range, results, anchors, waits, plan), step: { plan, before: draft } };
  }
  const start = plan.left + 1 - range.from;
  const rows = results.rows.slice();
  const removed = rows.splice(start, plan.filled.length, ...plan.filled);
  if (start < 1 || plan.right >= range.to || plan.filled.length !== plan.right - plan.left - 1 ||
      removed.some(row => !row.missing) || results.rows[start - 1].start !== plan.start ||
      results.rows[plan.right - range.from].start !== plan.end) {
    throw new Error('中段缺口已变化，请重新预览。');
  }
  return { next: { ...draft, results: { ...results, rows } }, step: { plan, removed, selected } };
}

export function revertFill(draft: FillDraft, step: FillStep): FillDraft {
  if ('removed' in step) {
    const rows = draft.results.rows.slice();
    rows.splice(step.plan.left + 1 - draft.range.from, step.removed.length, ...step.removed);
    return { ...draft, selected: step.selected, results: { ...draft.results, rows } };
  }
  const { before, plan } = step;
  // 保留补齐后在其他小节作出的停留选择与谱前录音开关。
  const shift = plan.side === 'start' ? plan.skipped : 0;
  const waits = Object.fromEntries(Object.entries(draft.waits).map(([i, value]) => [+i + shift, value]));
  return { ...before, waits, snapshot: { ...before.snapshot, externalAudio: draft.snapshot.externalAudio } };
}

// 只变更草稿。保留其他匹配结果，不重新识别，不把推算位置写成用户锁定。
export function extendDraft(snapshot: EditableProjectSnapshot, range: AnalysisRange, results: AlignmentResults,
  anchors: BarTimes, waits: BarTimes, plan: EdgePlan) {
  const { first, last, filled, skipped, side } = plan;
  const head = side === 'start';
  const lo = head ? first : last - skipped;
  const hi = lo + skipped;
  if (range.protect || (head ? first !== 0 || range.from !== 0 : last !== snapshot.measures.length || range.to !== last) ||
      last - first !== skipped + filled.length || last <= first ||
      Object.keys({ ...anchors, ...results.pins }).some(key => +key >= first && +key < last)) {
    throw new Error('补齐范围与保护位置或锁定起点冲突，请重新核对。');
  }
  const start = first - range.from;
  const changed = results.rows.slice(start, last - range.from);
  if (changed.length !== last - first || changed.some(row => !row.missing)) throw new Error('补齐范围已变化，请重新选择。');
  const next = skipped ? arrangeBars(snapshot, lo, hi, 'skip') : snapshot;
  const remap = (times: BarTimes) => Object.fromEntries(Object.entries(times)
    .filter(([k]) => +k < lo || +k >= hi).map(([k, value]) => [+k < lo ? +k : +k - skipped, value]));
  const rows = results.rows.slice();
  rows.splice(start, changed.length, ...filled);
  if (head && skipped) {
    for (const [i, row] of rows.entries()) {
      if (row.repeatFrom !== undefined) rows[i] = { ...row,
        repeatFrom: row.repeatFrom >= skipped ? row.repeatFrom - skipped : undefined };
    }
  }
  return { snapshot: next, range: { ...range, to: range.to - skipped },
    results: { rows, pins: remap(results.pins) }, anchors: remap(anchors), waits: remap(waits),
    selected: head ? 0 : range.to - skipped - 1 };
}
