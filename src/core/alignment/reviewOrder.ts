import type { UnrolledBarDescriptor } from '../score/scoreUnroller';
import { describeBars } from './barLabels';
import type { AnalysisRange } from './proposal';
import type { OrderStep } from './reviewDraft';

// 每次进入弹窗，以工程当时已展开的演奏顺序编号。再演沿用来源号，
// 但每一遍有独立的对象身份。它们只在草稿内使用，不写入工程文件。
export interface Visit {
  readonly source: number;
  readonly copy?: true;
}

export function orderSteps(order?: OrderStep) {
  const steps: OrderStep[] = [];
  for (let step = order; step; step = step.before.order) steps.push(step);
  return steps;
}

export function numberVisits(visits: readonly Visit[]) {
  const occurrences = new Map<number, number[]>();
  const passes = visits.map(({ source }, i) => {
    const positions = occurrences.get(source) ?? [];
    occurrences.set(source, positions);
    return positions.push(i);
  });
  return visits.map(({ source, copy }, index) => {
    const number = source + 1, pass = passes[index];
    const positions = occurrences.get(source)!;
    const suffix = positions.length > 1 ? '第 ' + pass + ' 遍' : copy ? '再演' : '';
    const text = '第 ' + number + ' 小节' + (suffix ? ' · ' + suffix : '');
    const compact = String(number) + (positions.length > 1 ? '·' + pass + '遍' : copy ? '·再演' : '');
    return { number, pass, positions, suffix, text, compact };
  });
}

export type VisitLabel = ReturnType<typeof numberVisits>[number];

// 只合并真正相连的小节。跨过接缝的 5、9 不能再写作 5–9。
export function visitRange(labels: readonly VisitLabel[], from: number, to: number, brief = false) {
  const parts: string[] = [];
  for (let i = from; i < to;) {
    const first = labels[i];
    let j = i;
    while (j + 1 < to && labels[j + 1].number === labels[j].number + 1 &&
      labels[j + 1].suffix === first.suffix) j++;
    const number = first.number + (j > i ? '–' + labels[j].number : '');
    const suffix = first.suffix ? '（' + first.suffix + '）' : '';
    parts.push((brief ? number : '第 ' + number + ' 小节') + suffix);
    i = j + 1;
  }
  return parts.join('、');
}

function seam(step: OrderStep, positions: Map<Visit, number>, count: number) {
  for (const copy of step.copies ?? []) {
    const i = positions.get(copy);
    if (i !== undefined) return i;
  }
  // 接缝跟着后面第一节尚在演奏的谱子移动。删到曲尾时，标记挂在最后一节之后。
  const prior = step.before.visits;
  for (let i = step.to; i < prior.length; i++) {
    const index = positions.get(prior[i]);
    if (index !== undefined) return index;
  }
  return count;
}

export function describeOrder(sequence: readonly UnrolledBarDescriptor[], visits: readonly Visit[],
  order: OrderStep | undefined, range: AnalysisRange) {
  const original = describeBars(sequence);
  const positions = new Map(visits.map((v, i) => [v, i]));
  const labels = numberVisits(visits).map((label, i) => {
    const bar = original[visits[i].source];
    const title = label.suffix ? [label.text, bar.original, bar.occurrence && '原谱反复' + bar.occurrence]
      .filter(Boolean).join(' · ') : bar.title;
    return { ...label, title, before: '', after: '' };
  });
  const entries = orderSteps(order).map(step => {
    const { mode, from, to, before, edge } = step;
    const repeated = mode === 'repeat';
    const prior = numberVisits(before.visits);
    const title = (repeated ? '再演' : '跳过') + visitRange(prior, from, to);
    const detail = edge ? (edge.side === 'start' ? '补齐开头' : '补齐结尾') : step.trim ? '仅演奏所选范围' : '';
    const position = seam(step, positions, visits.length);
    const after = position === visits.length || (!repeated && position === range.to);
    const index = after ? position - 1 : position;
    const side = after ? 'after' : 'before';
    const note = (repeated ? '再演 ' : '已跳过 ') + visitRange(prior, from, to, true);
    const label = labels[index];
    if (label && (!repeated || step.copies?.some(v => positions.has(v)))) {
      label[side] = [label[side], note].filter(Boolean).join(' · ');
      label.title += ' · ' + note;
    }
    return { step, title, detail, index };
  });
  const markerSample = labels.reduce((longest, l) => l.text.length > longest.length ? l.text : longest, '');
  return { labels, entries, markerSample };
}
