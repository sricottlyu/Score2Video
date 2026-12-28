import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { TempoMap, type TempoKeyframe } from '../tempo/tempoMap';
import { HOLD_EPS } from '../tempo/scoreHolds';
import { MAX_BPM, MIN_BPM } from '../tempo/tempoSegment';
import type { AlignmentResults, BarTimes, Match } from './guide';
import { playedBar } from './barLabels';
import { TimeProtection } from './protection';

export interface AnalysisRange {
  from: number;
  to: number;
  protect: boolean;
}

export function validAnalysisRange({ from, to }: AnalysisRange, count: number) {
  return Number.isInteger(from) && Number.isInteger(to) && from >= 0 && from < to && to <= count;
}

interface Point { beat: number; time: number; fixed: boolean }
interface Ramp { start: number; end: number; beat: number; last: number }

// 线性速度对时间积分得到二次拍数曲线。固定两端时刻，只拟合速度差。
// 误差超限就在最差的小节线切开，锁定的点永远是区间边界。
function fit(points: Point[]): Ramp[] {
  const work: [number, number][] = [];
  let begin = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const mean = 60 * (b.beat - a.beat) / (b.time - a.time);
    if (!Number.isFinite(mean) || mean < MIN_BPM - 1e-6 || mean > MAX_BPM + 1e-6) {
      throw new Error('锚点之间没有足够的走谱时间，或超出 10–500 BPM。请核对停留和小节位置。');
    }
    if (b.fixed || i === points.length - 1) { work.push([begin, i]); begin = i; }
  }
  const ramps: Ramp[] = [];
  while (work.length) {
    const [lo, hi] = work.pop()!;
    const a = points[lo], b = points[hi];
    const seconds = b.time - a.time;
    const mean = 60 * (b.beat - a.beat) / seconds;
    let xy = 0, xx = 0, worst = 0;
    for (let i = lo + 1; i < hi; i++) {
      const p = points[i], t = p.time - a.time, x = t * (1 - t / seconds);
      const y = 60 * (p.beat - a.beat) - mean * t;
      xy += x * y;
      xx += x * x;
      worst = Math.max(worst, Math.abs(y) / mean);
    }
    const bound = Math.max(0, Math.min(mean - MIN_BPM, MAX_BPM - mean));
    const delta = worst <= .025 || !xx ? 0 : Math.min(bound, Math.max(-bound, xy / xx));
    let split = -1;
    worst = .025;
    for (let i = lo + 1; i < hi; i++) {
      const p = points[i], t = p.time - a.time;
      const error = Math.abs(60 * (p.beat - a.beat) - (mean + delta * (1 - t / seconds)) * t)
        / Math.max(MIN_BPM, mean - Math.abs(delta));
      if (error > worst) { worst = error; split = i; }
    }
    if (split > lo) work.push([lo, split], [split, hi]);
    else ramps.push({ beat: a.beat, last: b.beat, start: mean + delta, end: mean - delta });
  }
  return ramps.sort((a, b) => a.beat - b.beat);
}

interface Span { from: number; to: number }

// 中段的左参考小节也会被新插入的下一根小节线改变时长。
// 部分草稿只重建这些连续区间，不穿过仍未定位的行。
function filledSpans(rows: Match[]): Span[] {
  const spans: Span[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].missing || (!rows[i].inferred && rows[i + 1]?.inferred !== 'middle')) continue;
    const last = spans.at(-1);
    if (last?.to === i) last.to++;
    else spans.push({ from: i, to: i + 1 });
  }
  return spans;
}

function fitSpans(base: EditableProjectSnapshot, range: AnalysisRange, matches: Match[],
  pins: BarTimes, holds: EditableProjectSnapshot['holds'], spans: Span[], saved?: TimeProtection): EditableProjectSnapshot {
  if (!spans.length) return holds === base.holds ? base : { ...base, holds };
  const map = new TempoMap(base).forEditing();
  // 加入停留只压缩走谱时间，不能推迟原有的受保护时刻。
  const waits = holds === base.holds ? map.holds : new TempoMap({ ...base, holds }).holds;
  const protection = saved ?? TimeProtection.capture(map, range);
  const beatAt = (i: number) => map.getBarStartBeat(range.from + i);
  const audio = base.externalAudio!;
  const offset = range.from === 0 && !range.protect && !matches[0].missing
    ? Math.round((map.beatToTimeSec(0) - matches[0].start) * 1000) / 1000 : audio.offsetSec;

  // 先精确切开原曲线再替换内部。切口外侧的手柄、端速和预设保持原样。
  for (const span of spans) {
    map.insertKeyframe(beatAt(span.from));
    map.insertKeyframe(beatAt(span.to));
  }
  const frames = map.getKeyframes();
  const ids = new Set(frames.map(k => k.id));
  const existing = new Map(frames.map(k => [k.beat.toFixed(8), k]));
  const keyframes: TempoKeyframe[] = [];
  let cursor = 0;
  for (const { from, to } of spans) {
    while (frames[cursor].beat < beatAt(from) - 1e-8) keyframes.push(frames[cursor++]);
    const first = frames[cursor];
    const points: Point[] = [];
    for (let i = from; i <= to; i++) {
      const bar = range.from + i, beat = beatAt(i), row = matches[i];
      const end = i === matches.length ? protection.end : undefined;
      const fixed = i === 0 || end !== undefined;
      const fileTime = row ? row.start - (i === to ? row.gap : 0) : matches.at(-1)!.end;
      const absolute = i === 0 ? map.beatToTimeSec(beat) : end ?? fileTime + offset;
      const time = absolute - waits.offset(beat, end !== undefined || bar === map.measureCount);
      // 中段的参考点与插线全部精确落在指定时刻。匀速首尾只需固定接缝。
      const seam = matches[i - 1]?.inferred !== row?.inferred;
      const middle = row?.inferred === 'middle' || matches[i + 1]?.inferred === 'middle';
      points.push({ beat, time, fixed: fixed || seam || middle || pins[bar] !== undefined });
    }
    let j = 0;
    const protectedPoints: Point[] = [];
    while (frames[cursor].beat < beatAt(to) - 1e-8) {
      const { beat } = frames[cursor++];
      const locked = protection.at(beat);
      if (locked === undefined || beat === first.beat) continue;
      while (j < points.length && points[j].beat < beat - 1e-8) j++;
      const time = locked - waits.offset(beat);
      if (j < points.length && Math.abs(points[j].beat - beat) < 1e-8) {
        points[j].fixed = true;
        points[j].time = time;
      } else protectedPoints.push({ beat, time, fixed: true });
    }
    const ramps = fit(protectedPoints.length ? points.concat(protectedPoints).sort((x, y) => x.beat - y.beat) : points);
    for (const [i, r] of ramps.entries()) {
      const keep = existing.get(r.beat.toFixed(8));
      let id = 'aligned-' + r.beat;
      while (ids.has(id)) id += '-';
      const k: TempoKeyframe = { id: keep?.id ?? id, beat: r.beat, rightBpm: r.start };
      if (i > 0) k.leftBpm = ramps[i - 1].end;
      else if (first.leftBpm !== undefined) k.leftBpm = first.leftBpm;
      if (keep?.curveToNext?.fixed) k.curveToNext = { preset: 'linear', fixed: keep.curveToNext.fixed };
      keyframes.push(k);
    }
    keyframes.push({ ...frames[cursor++], leftBpm: ramps.at(-1)!.end });
  }
  while (cursor < frames.length) keyframes.push(frames[cursor++]);
  const shift = offset - audio.offsetSec;
  return {
    ...base, holds, keyframes, initialBpm: keyframes[0].rightBpm!,
    externalAudio: shift ? { ...audio, offsetSec: offset, clipStartSec: audio.clipStartSec + shift,
      clipEndSec: audio.clipEndSec + shift } : audio
  };
}

export function makeProposal(base: EditableProjectSnapshot, range: AnalysisRange, matches: Match[],
  pins: BarTimes, holds = base.holds, protection?: TimeProtection): EditableProjectSnapshot {
  if (!base.externalAudio || matches.length !== range.to - range.from || !matches.length) throw new Error('没有可用的对轨结果。');
  const missing = matches.findIndex(m => m.missing);
  if (missing >= 0) throw new Error(playedBar(range.from + missing) + '尚未定位。请核对录音，确认漏奏后可直接跳过。');
  return fitSpans(base, range, matches, pins, holds, [{ from: 0, to: matches.length }], protection);
}

export interface AlignmentPreview {
  next?: EditableProjectSnapshot;
  problem?: string;
  rows: Match[];
  tempo: TempoMap;
  averageBpms: (number | undefined)[];
}

// 试听和确认走同一套速度拟合。只有完整、合法的方案才能产生可提交的 next。
export function previewAlignment(base: EditableProjectSnapshot, range: AnalysisRange,
  results: AlignmentResults, choices: BarTimes, barName = playedBar): AlignmentPreview {
  const holds = [...(base.holds ?? [])];
  let holdIndex = 0;
  let hasNewHolds = false;
  let problem = '';
  const rows = results.rows.map((row, i) => {
    if (!row.gap) return row;
    const bar = i + range.from;
    const duration = choices[bar];
    if (duration === undefined) {
      problem ||= '请先处理' + barName(bar) + '前多出的录音。';
      return row;
    }
    if (duration) {
      const beat = base.measures[bar].startBeat;
      // 原有停留和小节起点均有序。按时间图的同一精度合并，保留原有等待拍。
      while (base.holds && holdIndex < base.holds.length && base.holds[holdIndex].beat < beat - HOLD_EPS) holdIndex++;
      const prior = base.holds?.[holdIndex];
      if (prior && Math.abs(prior.beat - beat) <= HOLD_EPS) holds[holdIndex] = { ...prior, durationSec: prior.durationSec + duration };
      else holds.push({ beat, durationSec: duration });
      hasNewHolds = true;
    }
    // 已吸收入停留或走谱时间，局部波形不能再减一次原始空档。
    return { ...row, gap: 0 };
  });
  const timing = hasNewHolds ? holds.sort((a, b) => a.beat - b.beat) : base.holds;
  try {
    const missing = rows.findIndex(m => m.missing);
    if (missing >= 0) problem ||= barName(range.from + missing) + '尚未定位。确认漏奏可直接跳过，否则可补齐、插线或锁定起点。';
    const spans = problem ? filledSpans(rows) : [{ from: 0, to: rows.length }];
    const fitted = problem ? fitSpans(base, range, rows, results.pins, timing, spans, results.protection)
      : makeProposal(base, range, rows, results.pins, timing, results.protection);
    const tempo = new TempoMap(fitted);
    // 列表只展示已实际拟合的小节，未匹配和无解时不能把原工程的 BPM 当作推算值。
    const averageBpms: (number | undefined)[] = [];
    for (const { from, to } of spans) {
      for (let i = from; i < to; i++) {
        const { startBeat, durationBeats } = base.measures[range.from + i];
        const seconds = tempo.movingTimeAtBeat(startBeat + durationBeats) - tempo.movingTimeAtBeat(startBeat);
        averageBpms[i] = 60 * durationBeats / seconds;
      }
    }
    return { next: problem ? undefined : fitted, problem: problem || undefined, rows, tempo, averageBpms };
  } catch (e) {
    return { problem: e instanceof Error ? e.message : String(e), rows: results.rows, tempo: new TempoMap(base), averageBpms: [] };
  }
}
