import { withinRepeatLimit } from '../score/playOrder';
import { changeOrder, changeRange, gapChoices, isLatestFill, restoreReview, undoFill, undoOrder,
  type OrderStep, type ReviewDraft } from './reviewDraft';
import { orderSteps } from './reviewOrder';

// 撤掉一项后，以新顺序为准保留幸存小节的锁定和停留选择。恢复出来的小节用被跳过前的记录。
// 用户后来主动解除过的锁定不复活，旧的匹配、插线和补齐结果也不套在新顺序上。
function carryEdits(rebuilt: ReviewDraft, current: ReviewDraft): ReviewDraft {
  const previous = new Map(current.visits.map((v, i) => [v, i]));
  const records = <T>(old: Record<number, T>, latest: Record<number, T>) => {
    const moved: Record<number, T> = {};
    rebuilt.visits.forEach((visit, i) => {
      const key = previous.get(visit);
      const value = key === undefined ? old[i] : latest[key];
      if (value !== undefined) moved[i] = value;
    });
    return moved;
  };
  // 用选区外幸存的相邻小节界定范围。撤回曲首或曲尾跳过后，全曲仍为全曲。
  const positions = new Map(rebuilt.visits.map((v, i) => [v, i]));
  function boundary(i: number, direction: 1 | -1) {
    for (; i >= 0 && i < current.visits.length; i += direction) {
      const at = positions.get(current.visits[i]);
      if (at !== undefined) return direction === 1 ? at : at + 1;
    }
    return direction === 1 ? rebuilt.visits.length : 0;
  }
  const from = boundary(current.range.from - 1, -1);
  const to = boundary(current.range.to, 1);
  const range = from < to ? { from, to, protect: current.range.protect } : rebuilt.range;
  const selected = positions.get(current.visits[current.selected]) ?? rebuilt.selected;
  return { ...changeRange(rebuilt, range), placement: current.placement,
    selected: Math.min(range.to - 1, Math.max(range.from, selected)),
    anchors: records(rebuilt.anchors, current.anchors),
    pendingChoices: records(gapChoices(rebuilt), gapChoices(current)),
    snapshot: { ...rebuilt.snapshot, externalAudio: current.snapshot.externalAudio } };
}

// 只在用户请求撤回时重放后续操作。返回计划，不改变当前草稿，便于确认连带影响。
export function planOrderRemoval(draft: ReviewDraft, target: OrderStep) {
  const steps = orderSteps(draft.order);
  const index = steps.indexOf(target);
  if (index < 0) throw new Error('调整记录已变化，请重新选择。');
  const dependent: OrderStep[] = [];
  if (index === 0) return { next: undoOrder(draft), dependent };
  if (isLatestFill(draft, target)) return { next: undoFill(draft), dependent };

  // 只有连续跳过未匹配段且中途没有换过分析结果时，才可复用该轮标线。
  const sameAnalysis = steps.slice(0, index + 1).every((step, i) =>
    step.retained && step.retained === (i ? steps[i - 1].before : draft).results);
  const restore = sameAnalysis ? restoreReview : carryEdits;
  let next = target.before;
  for (const step of steps.slice(0, index).reverse()) {
    const affected = step.before.visits.slice(step.from, step.to);
    const from = next.visits.indexOf(affected[0]);
    const to = from + affected.length;
    // 恢复接缝里的小节时，后来的选区可能被拆成两段，不能默默把新恢复的小节也算进去。
    const contiguous = from >= 0 && affected.every((v, i) => next.visits[from + i] === v);
    if (!contiguous || (step.mode === 'skip' && affected.length === next.visits.length)) {
      dependent.push(step);
      continue;
    }
    const context = restore(next, step.before);
    if (!step.trim && step.mode === 'skip' && from === context.range.from && to === context.range.to) {
      dependent.push(step);
      continue;
    }
    const candidate = changeOrder(context, from, to, step.mode, step);
    // 恢复跳过的小节可能使之后的某次再演超限。这条及使用其副本的操作都需确认。
    if (step.mode === 'repeat' && !withinRepeatLimit(candidate.snapshot.playOrder!)) {
      dependent.push(step);
      continue;
    }
    next = candidate;
  }
  return { next: restore(next, draft), dependent };
}
