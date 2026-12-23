import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { TempoMap, type TempoKeyframe } from '../tempo/tempoMap';
import { MAX_BPM, MIN_BPM } from '../tempo/tempoSegment';
import type { Match } from './guide';
import { playedBar } from './barLabels';

export interface AnalysisRange {
  from: number;
  to: number;
  protect: boolean;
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

export function makeProposal(base: EditableProjectSnapshot, range: AnalysisRange, matches: Match[],
  pins: Record<number, number>, holds = base.holds): EditableProjectSnapshot {
  if (!base.externalAudio || matches.length !== range.to - range.from || !matches.length) throw new Error('没有可用的对轨结果。');
  const missing = matches.findIndex(m => m.missing);
  if (missing >= 0) throw new Error(playedBar(range.from + missing) + '尚未定位。选中未匹配的小节，对照曲谱点选录音起点，再锁定重算。');
  const map = new TempoMap(base).forEditing();
  // 保护的是原来在录音上的时刻。新增停留要从可走谱的时间里扣除，不能推迟后面的锚点。
  const waits = holds === base.holds ? map.holds : new TempoMap({ ...base, holds }).holds;
  const fixedTime = (beat: number) => map.beatToTimeSec(beat) - waits.offset(beat);
  const a = map.getBarStartBeat(range.from), b = map.getBarStartBeat(range.to);
  map.insertKeyframe(a);
  map.insertKeyframe(b);
  const frames = map.getKeyframes();
  const left = frames.findIndex(k => Math.abs(k.beat - a) < 1e-8);
  const right = frames.findIndex(k => Math.abs(k.beat - b) < 1e-8);
  const audio = base.externalAudio;
  const offset = range.from === 0 && !range.protect
    ? Math.round((map.beatToTimeSec(0) - matches[0].start) * 1000) / 1000 : audio.offsetSec;
  const points: Point[] = [];
  for (let i = 0; i <= matches.length; i++) {
    const bar = range.from + i, beat = map.getBarStartBeat(bar);
    const fixed = i === 0 || (i === matches.length && (range.to < map.measureCount || range.protect));
    const time = fixed ? fixedTime(beat)
      : (matches[i]?.start ?? matches.at(-1)!.end) + offset - waits.offset(beat, bar === map.measureCount);
    // 推算段与识别段独立拟合，避免简化速度曲线时把接缝移开或将匀速段拉成渐变。
    const seam = matches[i - 1]?.inferred !== matches[i]?.inferred;
    // 中段按明确的录音时刻插线，两侧匹配起点和每根插线都不能随 25 ms 拟合容差漂移。
    points.push({ beat, time, fixed: fixed || seam || pins[bar] !== undefined ||
      matches[i]?.inferred === 'middle' || matches[i + 1]?.inferred === 'middle' });
  }
  if (range.protect) {
    for (const frame of frames.slice(left + 1, right)) {
      const point = points.find(p => Math.abs(p.beat - frame.beat) < 1e-8);
      const time = fixedTime(frame.beat);
      if (!point) points.push({ beat: frame.beat, time, fixed: true });
      else { point.fixed = true; point.time = time; }
    }
    points.sort((x, y) => x.beat - y.beat);
  }
  const ramps = fit(points);
  const first = frames[left], last = frames[right];
  const ids = new Set(frames.map(k => k.id));
  const existing = new Map(frames.map(k => [k.beat.toFixed(8), k]));
  const keyframes = frames.slice(0, left);
  for (const [i, r] of ramps.entries()) {
    const keep = existing.get(r.beat.toFixed(8));
    let id = 'aligned-' + r.beat;
    while (ids.has(id)) id += '-';
    const k: TempoKeyframe = { id: keep?.id ?? id, beat: r.beat, rightBpm: r.start };
    if (i > 0) k.leftBpm = ramps[i - 1].end;
    else if (left) k.leftBpm = first.leftBpm;
    if (keep?.curveToNext?.fixed) k.curveToNext = { preset: 'linear', fixed: keep.curveToNext.fixed };
    keyframes.push(k);
  }
  keyframes.push({ ...last, leftBpm: ramps.at(-1)!.end }, ...frames.slice(right + 1));
  const shift = offset - audio.offsetSec;
  return {
    ...base, holds, keyframes, initialBpm: keyframes[0].rightBpm!,
    externalAudio: shift ? { ...audio, offsetSec: offset, clipStartSec: audio.clipStartSec + shift,
      clipEndSec: audio.clipEndSec + shift } : audio
  };
}
