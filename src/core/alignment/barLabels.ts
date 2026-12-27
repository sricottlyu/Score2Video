import type { UnrolledBarDescriptor } from '../score/scoreUnroller';

export function barRange(first: number, end: number) {
  return '第 ' + (first + 1) + (first + 1 === end ? '' : '–' + end) + ' 小节';
}

export function playedBar(index: number) {
  return `演奏第 ${index + 1} 小节`;
}

// 以原始小节的索引区分来源。弱起、自定义编号和重复记号都可能让印刷编号不唯一。
export function describeBars(sequence: readonly UnrolledBarDescriptor[]) {
  const total = new Map<number, number>();
  const seen = new Map<number, number>();
  for (const { sourceBarIndex: id } of sequence) total.set(id, (total.get(id) ?? 0) + 1);
  return sequence.map(({ sourceBarIndex: id, isPickup, originalBarNumber }, index) => {
    const pass = (seen.get(id) ?? 0) + 1;
    seen.set(id, pass);
    const played = playedBar(index);
    const original = isPickup ? '原谱弱起' : `原谱第 ${originalBarNumber} 小节`;
    const occurrence = total.get(id)! > 1 ? `第 ${pass} 遍` : '';
    return { played, original, occurrence, title: [played, original, occurrence].filter(Boolean).join(' · ') };
  });
}
