import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { TempoMap } from '../tempo/tempoMap';
import { MAX_BPM, MIN_BPM } from '../tempo/tempoSegment';
import { recordingBounds, type BarTimes, type Match } from './guide';
import { analysisScope, type AnalysisRange } from './scope';

export type Edge = 'start' | 'end';

// 首尾只从真实的匹配小节往外推。局部选段的内侧接缝、曲中的漏奏和已保护的时刻均不跨越。
export function edgeReference(snapshot: EditableProjectSnapshot, range: AnalysisRange, rows: Match[], side: Edge, waits: BarTimes = {}) {
  const head = side === 'start';
  const scope = analysisScope(range, snapshot.measures.length);
  if (head ? scope.fixedStart : scope.fixedEnd) return;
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
  // 已按变速处理的空档不再当作停留扣除，修改过的停留按用户输入计时。
  const gapBefore = (bar: number) => waits[bar + range.from] ?? rows[bar].gap;
  const next = rows[i + 1];
  const end = next && !next.missing ? next.start - gapBefore(i + 1) - atStart(index + 1) : ref.end;
  const bpm = 60 * m.durationBeats / (end - ref.start - inside(index));
  const first = head ? 0 : index + 1;
  const last = head ? index : snapshot.measures.length;
  const { start: left, end: right } = recordingBounds(snapshot.externalAudio!);

  function plan(speed: number): EdgePlan | undefined {
    if (!Number.isFinite(speed) || speed < MIN_BPM || speed > MAX_BPM || left >= right) return;
    const filled: Match[] = [];
    let cursor = head ? ref.start - atStart(index) - gapBefore(i) : end;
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
