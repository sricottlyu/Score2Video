import { arrangeBars } from '../score/playOrder';
import type { FillDraft } from './fillDraft';
import { remapBars, type BarTimes } from './guide';
import { TimeProtection } from './protection';
import { analysisScope } from './scope';
import { TempoMap } from '../tempo/tempoMap';

// 未匹配行没有占用录音，不挪动任何已找到的起点。疑似重复的来源若已被切断，
// 只撤销该建议，保留多出的录音及用户选定的处理方式。
export function skipMissing(draft: FillDraft, from: number, to: number): FillDraft {
  const { snapshot, range, results } = draft;
  const next = arrangeBars(snapshot, from, to, 'skip');
  const first = from - range.from, after = to - range.from;
  const rows = results.rows.slice(0, first).concat(results.rows.slice(after));
  for (let i = first; i < rows.length; i++) {
    const { repeatFrom } = rows[i];
    if (repeatFrom === undefined) continue;
    rows[i] = { ...rows[i], repeatFrom: repeatFrom < after ? undefined : repeatFrom - (to - from) };
  }
  const end = range.to - (to - from);
  const move = (times: BarTimes) => remapBars(times, from, to, 'skip');
  const saved = results.protection ?? (analysisScope(range, snapshot.measures.length).fixedEnd
    ? TimeProtection.capture(new TempoMap(snapshot), range) : undefined);
  const protection = saved?.afterOrder(next);
  return { snapshot: next, range: { ...range, to: end }, selected: Math.min(from, end - 1),
    results: { rows, pins: move(results.pins), protection }, anchors: move(draft.anchors), waits: move(draft.waits) };
}
