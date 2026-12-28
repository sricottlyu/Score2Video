import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { TempoMap } from '../tempo/tempoMap';
import { MIN_BPM, MAX_BPM } from '../tempo/tempoSegment';
import { recordingBounds, type AlignmentResults, type BarTimes, type Match } from './guide';
import { playedBar } from './barLabels';
import type { AnalysisRange } from './proposal';

export type Marks = Record<number, string>;
export function middleGap(results: AlignmentResults, from: number, selected: number) {
  const { rows } = results;
  let lo = selected - from, hi = lo;
  if (!rows[lo]?.missing) return;
  while (lo >= 0 && rows[lo].missing) lo--;
  while (hi < rows.length && rows[hi].missing) hi++;
  if (lo >= 0 && hi < rows.length) return { left: lo + from, right: hi + from };
}

export interface MiddlePlan {
  side: 'middle'; left: number; right: number; start: number; end: number;
  filled: Match[]; references: number;
}

// 起点是录音文件秒数，按小节编号（不是拍数）分段线性插值；第19到30小节共有11个间隔。
export function middlePlan(snapshot: EditableProjectSnapshot, range: AnalysisRange, results: AlignmentResults,
  selected: number, marks: Marks, waits: BarTimes = {}, barName = playedBar): MiddlePlan {
  const gap = middleGap(results, range.from, selected);
  if (!gap || !snapshot.externalAudio) throw Error('只可在分析区间内两侧均已定位的连续缺口插线。');
  const { left, right } = gap;
  const row = (i: number) => results.rows[i - range.from];
  const { start, end } = recordingBounds(snapshot.externalAudio);
  const map = new TempoMap(snapshot);
  const points: { i: number; t: number }[] = [];
  for (let i = left; i <= right; i++) {
    const outer = i === left || i === right;
    const beat = snapshot.measures[i].startBeat;
    const fixed = results.pins[i] ?? (range.protect && map.hasKeyframeAt(beat)
      ? map.beatToTimeSec(beat) - snapshot.externalAudio.offsetSec : undefined);
    const mark = outer || marks[i] === undefined || marks[i] === '' ? undefined : Number(marks[i]);
    const t = outer ? row(i).start : fixed ?? mark;
    if (t === undefined) continue;
    if ((fixed !== undefined && Math.abs(fixed - t) > .0005) ||
        (fixed !== undefined && mark !== undefined && Math.abs(mark - fixed) > .0005)) throw Error('橙线与已有锁定位置冲突。');
    if (!Number.isFinite(t) || t < start - .0005 || t >= end || (points.length && t <= points.at(-1)!.t))
      throw Error('参考点须位于有效录音内，且后一小节的起点必须晚于前一小节。');
    points.push({ i, t });
  }
  const references = new Set(points.slice(1,-1).map(p => p.i));
  const times: number[] = [points[0].t];
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1], b = points[k];
    for (let i = a.i + 1; i <= b.i; i++)
      times.push(i === b.i ? b.t : a.t + (b.t - a.t) * (i - a.i) / (b.i - a.i));
  }
  const rightWait = row(right).gap ? waits[right] : 0;
  if (rightWait === undefined) throw Error('请先处理右侧参考小节前多出的录音。');
  const filled: Match[] = [];
  const frames = range.protect ? snapshot.keyframes.filter(k => k.beat > map.getBarStartBeat(left) &&
    k.beat < map.getBarStartBeat(right)) : [];
  let frame = 0;
  for (let i = left; i < right; i++) {
    const a = map.getBarStartBeat(i), b = map.getBarStartBeat(i + 1);
    let beat = a, time = times[i - left];
    function check(nextBeat: number, nextTime: number, extra = 0) {
      const moving = nextTime - time - (map.holds.offset(nextBeat) - map.holds.offset(beat)) - extra;
      const bpm = 60 * (nextBeat - beat) / moving;
      if (!Number.isFinite(bpm) || bpm < MIN_BPM - 1e-6 || bpm > MAX_BPM + 1e-6)
        throw Error(barName(i) + '与停留、保护点或 10–500 BPM 范围冲突，请核对两端起点、橙线或演奏顺序。');
      beat = nextBeat; time = nextTime;
    }
    while (frame < frames.length && frames[frame].beat < b - 1e-8) {
      const f = frames[frame++];
      if (f.beat > a + 1e-8) check(f.beat, map.beatToTimeSec(f.beat) - snapshot.externalAudio.offsetSec);
    }
    const next = times[i - left + 1], extra = i + 1 === right ? rightWait : 0;
    check(b, next, extra);
    if (i > left) filled.push({ start: times[i - left], end: next - extra - (map.holds.atBeat(b)?.durationSec ?? 0),
      quality: 0, gap: 0, missing: false, inferred: 'middle', ...(references.has(i) ? { reference: true as const } : {}) });
  }
  return { ...gap, side: 'middle', filled, start: times[0], end: times.at(-1)!, references: points.length - 2 };
}
