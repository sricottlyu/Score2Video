import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { arrangeBars } from '../score/playOrder';
import { TempoMap } from '../tempo/tempoMap';
import { MAX_BPM, MIN_BPM } from '../tempo/tempoSegment';
import { recordingBounds, type Match } from './guide';
import type { AnalysisRange } from './proposal';

export type Edge = 'start' | 'end';
type Times = Record<number, number>;
export interface AlignmentResults { rows: Match[]; pins: Times }

// 首尾只从真实的匹配小节往外推。局部选段的内侧接缝、曲中的漏奏和已保护的时刻均不跨越。
export function edgeReference(snapshot: EditableProjectSnapshot, range: AnalysisRange, rows: Match[], side: Edge) {
  const head = side === 'start';
  if (range.protect || (head ? range.from !== 0 : range.to !== snapshot.measures.length)) return;
  let i = head ? 0 : rows.length - 1;
  if (!rows[i]?.missing) return;
  while (rows[i]?.missing) i += head ? 1 : -1;
  const ref = rows[i];
  if (!ref || ref.inferred) return;
  const tempo = new TempoMap(snapshot);
  const index = i + range.from;
  const m = snapshot.measures[index];
  const atStart = (bar: number) => tempo.holds.atBeat(tempo.getBarStartBeat(bar))?.durationSec ?? 0;
  const inside = (bar: number) => tempo.holds.offset(tempo.getBarStartBeat(bar + 1), true)
    - tempo.holds.offset(tempo.getBarStartBeat(bar));
  const next = rows[i + 1];
  const end = next && !next.missing ? next.start - next.gap - atStart(index + 1) : ref.end;
  const bpm = 60 * m.durationBeats / (end - ref.start - inside(index));
  const first = head ? 0 : index + 1;
  const last = head ? index : snapshot.measures.length;
  const { start: left, end: right } = recordingBounds(snapshot.externalAudio!);

  function plan(speed: number): EdgePlan | undefined {
    if (!Number.isFinite(speed) || speed < MIN_BPM || speed > MAX_BPM || left >= right) return;
    const filled: Match[] = [];
    let cursor = head ? ref.start - atStart(index) - ref.gap : end;
    for (let bar = head ? last - 1 : first; bar >= first && bar < last; bar += head ? -1 : 1) {
      const duration = snapshot.measures[bar].durationBeats * 60 / speed + inside(bar);
      const start = head ? cursor - duration : cursor + atStart(bar);
      const stop = head ? cursor : start + duration;
      // 时间输入精确至毫秒。只跳过完全在录音外的小节，跨界的小节照常走谱。
      if (head ? stop <= left + .0005 : start >= right - .0005) break;
      filled.push({ start, end: stop, quality: 0, missing: false, gap: 0, inferred: side });
      cursor = head ? start - atStart(bar) : stop;
    }
    if (head) filled.reverse();
    const skipped = last - first - filled.length;
    const partial = head ? left - (filled[0]?.start ?? left) : (filled.at(-1)?.end ?? right) - right;
    return { side, first, last, filled, skipped, partial: Math.max(0, partial), bpm: speed };
  }
  return { side, index, quality: ref.quality, count: last - first, bpm, plan };
}

export interface EdgePlan {
  side: Edge;
  first: number;
  last: number; // 补齐前的未匹配区间 [first, last)
  filled: Match[];
  skipped: number;
  partial: number;
  bpm: number;
}

// 只变更草稿。保留其他匹配结果，不重新识别，不把推算位置写成用户锁定。
export function extendDraft(snapshot: EditableProjectSnapshot, range: AnalysisRange, results: AlignmentResults,
  anchors: Times, waits: Times, plan: EdgePlan) {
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
  const remap = (times: Times) => Object.fromEntries(Object.entries(times)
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

// 曲中仍有缺口时，全曲拟合尚不可用。只在试听副本中切出已补齐的首尾，
// 让听谱、拍位线和滚动进度都按所选 BPM 走，保留区间里的停留秒数。
export function fillAuditionTempo(snapshot: EditableProjectSnapshot, plans: EdgePlan[]) {
  const map = new TempoMap(snapshot).forEditing();
  const head = plans.find(p => p.side === 'start' && p.filled.length);
  const tail = plans.find(p => p.side === 'end' && p.filled.length);
  const a = map.getBarStartBeat(head?.filled.length ?? 0);
  const b = map.getBarStartBeat(map.measureCount - (tail?.filled.length ?? 0));
  map.insertKeyframe(a);
  map.insertKeyframe(b);
  const keyframes = map.getKeyframes().filter(k => k.beat === 0 || k.beat === map.getTotalBeats() ||
    (k.beat >= a - 1e-8 && k.beat <= b + 1e-8));
  if (head) {
    keyframes[0].rightBpm = keyframes[1].leftBpm = head.bpm;
    delete keyframes[0].curveToNext;
  }
  if (tail) {
    const seam = keyframes.at(-2)!;
    seam.rightBpm = keyframes.at(-1)!.leftBpm = tail.bpm;
    delete seam.curveToNext;
  }
  return new TempoMap({ ...snapshot, keyframes });
}
