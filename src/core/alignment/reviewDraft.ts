import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { arrangeBars } from '../score/playOrder';
import type { EdgePlan } from './edgeFill';
import { applyFill, revertFill, type FillDraft, type FillPlan, type FillStep } from './fillDraft';
import { remapBars, type AlignmentResults, type BarTimes, type Match } from './guide';
import type { Visit } from './reviewOrder';
import { validAnalysisRange, type AnalysisRange } from './proposal';

// 只记录调整前的不可变草稿。谱面、音频缓冲和后台线程留在编辑器，历史不持有这些大对象。
interface OrderOptions {
  copies?: Visit[];
  trim?: boolean;
  edge?: EdgePlan;
}

export interface OrderStep extends OrderOptions {
  mode: 'repeat' | 'skip';
  from: number;
  to: number;
  before: ReviewDraft;
}

type GapChoices = Record<number, { start: number; gap: number; duration: number }>;

export interface ReviewDraft extends Omit<FillDraft, 'results'> {
  visits: Visit[];
  results?: AlignmentResults;
  marks: Map<Match, string>;
  fills: (FillStep & { visits: Visit[] })[];
  order?: OrderStep;
  pendingChoices?: GapChoices;
}

export function createDraft(snapshot: EditableProjectSnapshot): ReviewDraft {
  const protect = snapshot.keyframes.length > 2 || !!snapshot.holds?.length;
  const visits = snapshot.measures.map((_, source) => ({ source }));
  return { snapshot, visits, range: { from: 0, to: snapshot.measures.length, protect },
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
  const next = arrangeBars(snapshot, from, to, mode);
  const end = range.to + next.measures.length - snapshot.measures.length;
  const pending = changeRange(draft, { ...range, to: end });
  const copies = mode === 'repeat' ? options.copies ??
    draft.visits.slice(from, to).map(({ source }) => ({ source, copy: true as const })) : undefined;
  const visits = draft.visits.slice(0, copies ? to : from).concat(copies ?? [], draft.visits.slice(to));
  return { ...pending, snapshot: next, visits, pendingChoices: remapBars(pending.pendingChoices, from, to, mode),
    selected: copies ? to : Math.min(from, end - 1),
    anchors: remapBars(anchors, from, to, mode), order: { from, to, mode, before: draft, copies, trim: options.trim, edge: options.edge } };
}

// 局部分析保留相邻时刻。明确只演奏所选范围时，首尾分别记一次跳过，解除旧边界的时间保护。
export function keepOnlyRange(draft: ReviewDraft): ReviewDraft {
  const { range, visits } = draft;
  if (!validAnalysisRange(range, visits.length)) throw new Error('请选择有效的演奏范围。');
  const tail = range.to < visits.length ? changeOrder(draft, range.to, visits.length, 'skip', { trim: true }) : draft;
  return range.from ? changeOrder(tail, 0, range.from, 'skip', { trim: true }) : tail;
}

// 补齐内部只持有局部数据，不让每一步中段插线都保留一份完整的历史。
function fillInput({ snapshot, range, selected, anchors, waits, results }: ReviewDraft): FillDraft {
  if (!results) throw new Error('请先重新分析，再补齐小节。');
  return { snapshot, range, selected, anchors, waits, results };
}

export function stageFill(draft: ReviewDraft, plan: FillPlan): ReviewDraft {
  const { next, step } = applyFill(fillInput(draft), plan);
  const updated = { ...draft, ...next, fills: [...draft.fills, { ...step, visits: draft.visits }] };
  if (plan.side !== 'middle' && plan.skipped) {
    const from = plan.side === 'start' ? plan.first : plan.last - plan.skipped;
    updated.visits = draft.visits.slice(0, from).concat(draft.visits.slice(from + plan.skipped));
    updated.order = { from, to: from + plan.skipped, mode: 'skip', before: draft, edge: plan };
  }
  return updated;
}

export function undoFill(draft: ReviewDraft): ReviewDraft {
  const step = draft.fills.at(-1);
  if (!step) return draft;
  const next = revertFill(fillInput(draft), step);
  const { order, visits } = draft.order?.edge === step.plan ? draft.order.before : draft;
  return { ...draft, ...next, fills: draft.fills.slice(0, -1), order, visits };
}

export function undoOrder(draft: ReviewDraft): ReviewDraft {
  const step = draft.order;
  if (!step) return draft;
  // 补齐与跳过是同一次操作。尚未重算且当前仍可撤回这次补齐时，两个入口共用同一条路径。
  if (step.edge && step.edge === draft.fills.at(-1)?.plan) return undoFill(draft);
  return step.before;
}
