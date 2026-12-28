import { Settings } from '@coderline/alphatab';
import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { TempoMap, type TempoKeyframe } from '../tempo/tempoMap';
import type { ScoreHold } from '../tempo/scoreHolds';
import { MAX_REPEAT_PASSES, unrollScore } from './scoreUnroller';
import type { LoadedScoreBundle } from './scoreLoader';

// 索引永远指向首次展开后的谱子，允许相同原谱编号的不同遍次各自调速。
// 历史记录只保存小节索引；跨越顺序变更时重建排版，避免历史长期持有每份谱面。
const originals = new WeakMap<LoadedScoreBundle, LoadedScoreBundle>();

// 选择性撤回也要预检同一上限。计数针对第一次展开的小节，不能用草稿里可见的遍次代替。
export function withinRepeatLimit(order: readonly number[]) {
  const copies = new Map<number, number>();
  for (const index of order) {
    const count = (copies.get(index) ?? 0) + 1;
    if (count > MAX_REPEAT_PASSES) return false;
    copies.set(index, count);
  }
  return true;
}

export function playbackScore(current: LoadedScoreBundle, order?: number[]): LoadedScoreBundle {
  const source = originals.get(current) ?? current;
  if (!order) return source;
  if (!order.length || order.some(i => !Number.isInteger(i) || !source.measures[i]) || !withinRepeatLimit(order)) {
    throw new Error(`演奏顺序无效，或同一小节重复超过 ${MAX_REPEAT_PASSES} 遍。`);
  }
  const { unrolledScore } = unrollScore(source.unrolledScore, new Settings(), order,
    source.measures.map(m => m.originalBarNumber));
  let beat = 0;
  const measures = order.map((i, measureIndex) => {
    const m = { ...source.measures[i], measureIndex, startBeat: beat };
    beat += m.durationBeats;
    return m;
  });
  const result = { ...source, unrolledScore, measures,
    sequence: order.map((i, unrolledIndex) => ({ ...source.sequence[i], unrolledIndex })) };
  originals.set(result, source);
  return result;
}

// [from, to) 先按原曲线精确切分，再复制或移除。接缝分别继承前段左速、后段右速。
export function arrangeBars(snapshot: EditableProjectSnapshot, from: number, to: number, action: 'repeat' | 'skip') {
  const { measures } = snapshot;
  const n = measures.length;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > n || from >= to ||
      (action === 'skip' && to - from === n)) throw new Error('请选择有效的谱段，至少保留一个小节。');
  const map = new TempoMap(snapshot).forEditing();
  const a = map.getBarStartBeat(from), b = map.getBarStartBeat(to);
  map.insertKeyframe(a);
  map.insertKeyframe(b);
  const frames = map.getKeyframes();
  const keyframes: TempoKeyframe[] = [];
  const holds: ScoreHold[] = [];
  const order = snapshot.playOrder ?? measures.map((_, i) => i);
  const playOrder: number[] = [];
  const next: typeof measures = [];
  let cursor = 0;
  const ids = new Set<string>();

  function append(lo: number, hi: number) {
    const start = map.getBarStartBeat(lo), end = map.getBarStartBeat(hi);
    if (start === end) return;
    const delta = cursor - start;
    for (const frame of frames) {
      if (frame.beat < start - 1e-8 || frame.beat >= end - 1e-8) continue;
      const k = { ...frame, beat: frame.beat + delta };
      while (ids.has(k.id)) k.id += '-copy';
      ids.add(k.id);
      if (Math.abs(frame.beat - start) < 1e-8 && keyframes.length) {
        k.leftBpm = frames.find(f => Math.abs(f.beat - map.getBarStartBeat(last)) < 1e-8)!.leftBpm;
      }
      if (!keyframes.length) delete k.leftBpm;
      keyframes.push(k);
    }
    for (const h of snapshot.holds ?? []) {
      if (h.beat >= start && h.beat < end) holds.push({ ...h, beat: h.beat + delta });
    }
    for (let i = lo; i < hi; i++) {
      playOrder.push(order[i]);
      next.push({ ...measures[i], measureIndex: next.length, startBeat: cursor });
      cursor += measures[i].durationBeats;
    }
    last = hi;
  }

  let last = 0;
  append(0, action === 'repeat' ? to : from);
  append(action === 'skip' ? to : from, n);
  const tail = frames.find(f => Math.abs(f.beat - map.getBarStartBeat(last)) < 1e-8)!;
  let id = tail.id;
  while (ids.has(id)) id += '-end';
  keyframes.push({ id, beat: cursor, leftBpm: tail.leftBpm });
  const finalHold = map.holds.atBeat(map.getTotalBeats());
  if (finalHold) {
    const { durationSec, pulses } = finalHold;
    holds.push({ beat: cursor, durationSec, pulses });
  }
  const out = { ...snapshot, playOrder, measures: next, keyframes, initialBpm: keyframes[0].rightBpm! };
  if (holds.length) out.holds = holds;
  else delete out.holds;
  return out;
}
