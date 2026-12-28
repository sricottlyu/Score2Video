import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { TempoMap } from '../tempo/tempoMap';
import { TimeProtection } from './protection';
import { arrangeBars } from '../score/playOrder';
import type { EdgePlan } from './edgeFill';
import { applyFill, revertFill, type FillDraft, type FillPlan, type FillStep } from './fillDraft';
import { onlyMissing, remapBars, type AlignmentResults, type BarTimes, type Match } from './guide';
import type { Visit } from './reviewOrder';
import { skipMissing } from './skipMissing';
import { analysisScope, initialPlacement, validAnalysisRange, type AnalysisRange, type RecordingPlacement } from './scope';

// 只记录调整前的不可变草稿。谱面、音频缓冲和后台线程留在编辑器，历史不持有这些大对象。
interface OrderOptions {
  copies?: Visit[];
  // 同一次「只演所选」的首尾跳过共用一个选区，既能分别撤回，也能一起恢复。
  trim?: AnalysisRange;
  edge?: EdgePlan;
}

export interface OrderStep extends OrderOptions {
  mode: 'repeat' | 'skip';
  from: number;
  to: number;
  before: ReviewDraft;
  // 保留当次结果的引用，用来判断随后是否重新分析过或换过选区。
  retained?: AlignmentResults;
}

type GapChoices = Record<number, { start: number; gap: number; duration: number }>;

export interface ReviewDraft extends Omit<FillDraft, 'results'> {
  visits: Visit[];
  placement: RecordingPlacement;
  results?: AlignmentResults;
  marks: Map<Match, string>;
  fills: (FillStep & { visits: Visit[] })[];
  order?: OrderStep;
  pendingChoices?: GapChoices;
}

export function createDraft(snapshot: EditableProjectSnapshot): ReviewDraft {
  const visits = snapshot.measures.map((_, source) => ({ source }));
  return { snapshot, visits, placement: initialPlacement(snapshot), range: { from: 0, to: visits.length, protect: false },
    selected: 0, anchors: {}, waits: {}, marks: new Map(), fills: [] };
}

export function gapChoices(draft: ReviewDraft): GapChoices {
  if (!draft.results) return draft.pendingChoices ?? {};
  const choices: GapChoices = {};
  for (const [key, duration] of Object.entries(draft.waits)) {
    const row = draft.results.rows[Number(key) - draft.range.from];
    if (row?.gap) choices[Number(key)] = { start: row.start, gap: row.gap, duration };
  }
  return choices;
}

export function changeRange(draft: ReviewDraft, range: AnalysisRange) {
  return { ...draft, range, selected: Math.max(0, range.from), results: undefined,
    pendingChoices: gapChoices(draft), fills: [], waits: {}, marks: new Map() };
}

// 沿不可变的顺序历史找回选段原本的时间图。首尾裁去的小节还原到边界外，
// 选段内的再演或跳过只改变拍数。若后来改了范围外的谱子，以该次调整后的顺序为准。
export function reviewProtection(draft: ReviewDraft) {
  if (draft.results?.protection) return draft.results.protection;
  const { range, visits } = draft;
  const { fixedStart, fixedEnd } = analysisScope(range, visits.length);
  if (!fixedEnd && !fixedStart) return;
  let head = 0, tail = visits.length - range.to;
  let base = draft;
  while (base.order) {
    const { before, from, to, trim } = base.order;
    if (trim) {
      if (from === 0) head += to;
      else tail += to - from;
    } else if (from < head + range.from || to > before.visits.length - tail) break;
    base = before;
  }
  if (base === draft) return;
  const original = { ...range, from: head + range.from, to: base.visits.length - (fixedEnd ? tail : 0) };
  return TimeProtection.capture(new TempoMap(base.snapshot), original, fixedStart ? head : 0)
    .afterOrder(draft.snapshot);
}

// 只有成功分析才替换旧结果。顺序记录独立保留，停留选择只复用于同一处录音缺口。
export function applyAnalysis(draft: ReviewDraft, results: AlignmentResults, anchors: BarTimes): ReviewDraft {
  const waits: BarTimes = {};
  for (const [key, saved] of Object.entries(gapChoices(draft))) {
    const row = results.rows[Number(key) - draft.range.from];
    if (row?.gap === saved.gap && row.start === saved.start) waits[Number(key)] = saved.duration;
  }
  return { ...draft, results, anchors, waits, pendingChoices: undefined, marks: new Map(), fills: [] };
}

export function changeOrder(draft: ReviewDraft, from: number, to: number, mode: OrderStep['mode'],
  options: OrderOptions = {}): ReviewDraft {
  const { snapshot, anchors } = draft;
  const range = options.trim ? { from: 0, to: snapshot.measures.length, protect: false } : draft.range;
  if (!validAnalysisRange(range, snapshot.measures.length) || from < range.from || to > range.to ||
      (mode === 'skip' && from === range.from && to === range.to)) {
    throw new Error('请选择分析范围内的谱段，并至少保留一个小节。');
  }
  const copies = mode === 'repeat' ? options.copies ??
    draft.visits.slice(from, to).map(({ source }) => ({ source, copy: true as const })) : undefined;
  const visits = draft.visits.slice(0, copies ? to : from).concat(copies ?? [], draft.visits.slice(to));
  const order = { from, to, mode, before: draft, copies, trim: options.trim, edge: options.edge };
  if (mode === 'skip' && !options.trim && onlyMissing(draft.results, range.from, from, to)) {
    const next = skipMissing(fillInput(draft), from, to);
    const updated = { ...draft, ...next, visits, order: { ...order, retained: next.results } };
    return { ...updated, marks: moveMarks(draft, updated) };
  }
  const next = arrangeBars(snapshot, from, to, mode);
  const end = range.to + next.measures.length - snapshot.measures.length;
  const pending = changeRange(draft, { ...range, to: end });
  return { ...pending, snapshot: next, visits, order, placement: options.trim ? 'keep' : draft.placement,
    pendingChoices: remapBars(pending.pendingChoices, from, to, mode),
    selected: copies ? to : Math.min(from, end - 1), anchors: remapBars(anchors, from, to, mode) };
}

// 局部分析保留相邻时刻。明确只演奏所选范围时，首尾分别记一次跳过，解除旧边界的时间保护。
export function keepOnlyRange(draft: ReviewDraft): ReviewDraft {
  const { range, visits } = draft;
  if (!validAnalysisRange(range, visits.length)) throw new Error('请选择有效的演奏范围。');
  const tail = range.to < visits.length ? changeOrder(draft, range.to, visits.length, 'skip', { trim: range }) : draft;
  return range.from ? changeOrder(tail, 0, range.from, 'skip', { trim: range }) : tail;
}

export function undoSelection(draft: ReviewDraft) {
  const group = draft.order?.trim;
  if (!group) return draft;
  while (draft.order?.trim === group) draft = draft.order.before;
  return draft;
}

// 补齐内部只持有局部数据，不让每一步中段插线都保留一份完整的历史。
function fillInput({ snapshot, range, selected, anchors, waits, results }: ReviewDraft): FillDraft {
  if (!results) throw new Error('请先重新分析，再补齐小节。');
  return { snapshot, range, selected, anchors, waits, results };
}

// 仅在同一次分析内搬运橙线。行对象可能因重复建议变化被替换，按演奏身份找到新行。
// 插线和补齐前后的橙线独立，撤回后仍能找到原来的手动参考点。
function moveMarks(current: ReviewDraft, target: ReviewDraft) {
  if (!current.marks.size && !target.marks.size) return target.marks;
  const positions = new Map(target.visits.map((v, i) => [v, i]));
  const marks = new Map(target.marks);
  for (const [i, row] of current.results!.rows.entries()) {
    const at = positions.get(current.visits[current.range.from + i]);
    const moved = at === undefined ? undefined : target.results!.rows[at - target.range.from];
    if (row !== moved) marks.delete(row);
    if (!moved || moved.inferred !== row.inferred) continue;
    const value = current.marks.get(row);
    if (value === undefined) marks.delete(moved);
    else marks.set(moved, value);
  }
  return marks;
}

// 同一轮识别内撤回某次漏奏或补齐，其他行后来做的选择仍然有效。
export function restoreReview(rebuilt: ReviewDraft, current: ReviewDraft): ReviewDraft {
  const positions = new Map(rebuilt.visits.map((v, i) => [v, i]));
  const waits: BarTimes = {};
  for (const [key, duration] of Object.entries(current.waits)) {
    const index = positions.get(current.visits[+key]);
    if (index !== undefined) waits[index] = duration;
  }
  return { ...rebuilt, placement: current.placement, waits, marks: moveMarks(current, rebuilt),
    snapshot: { ...rebuilt.snapshot, externalAudio: current.snapshot.externalAudio } };
}

export function stageFill(draft: ReviewDraft, plan: FillPlan): ReviewDraft {
  const { next, step } = applyFill(fillInput(draft), plan);
  const updated = { ...draft, ...next, fills: [...draft.fills, { ...step, visits: draft.visits }] };
  if (plan.side !== 'middle' && plan.skipped) {
    const from = plan.side === 'start' ? plan.first : plan.last - plan.skipped;
    updated.visits = draft.visits.slice(0, from).concat(draft.visits.slice(from + plan.skipped));
    updated.marks = moveMarks(draft, updated);
    updated.order = { from, to: from + plan.skipped, mode: 'skip', before: draft, edge: plan };
  }
  return updated;
}

export function undoFill(draft: ReviewDraft): ReviewDraft {
  const step = draft.fills.at(-1);
  if (!step) return draft;
  // 补齐后又手动跳过了其他缺口。先在原顺序上撤回补齐，再按演奏身份重放这些跳过，
  // 这样曲首被恢复时不会把中段插线或后续跳过套在错误的小节上。
  const later: OrderStep[] = [];
  let base = draft;
  while (base.order?.retained && base.order.before.fills.at(-1) === step) {
    later.push(base.order);
    base = base.order.before;
  }
  let next: ReviewDraft = base.order?.edge === step.plan ? base.order.before :
    { ...base, ...revertFill(fillInput(base), step), fills: base.fills.slice(0, -1) };
  for (const skip of later.reverse()) {
    const from = next.visits.indexOf(skip.before.visits[skip.from]);
    next = changeOrder(next, from, from + skip.to - skip.from, 'skip');
  }
  return restoreReview(next, draft);
}

// 补齐与附带的跳过是同一次操作。后来只跳过漏奏时，两个撤回入口仍可共用补齐记录。
export function isLatestFill(draft: ReviewDraft, step: OrderStep) {
  return !!step.edge && step.edge === draft.fills.at(-1)?.plan;
}

export function undoOrder(draft: ReviewDraft): ReviewDraft {
  const step = draft.order;
  if (!step) return draft;
  if (isLatestFill(draft, step)) return undoFill(draft);
  if (step.retained && step.retained === draft.results) return restoreReview(step.before, draft);
  return step.before;
}
