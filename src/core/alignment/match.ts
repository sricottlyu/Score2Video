import { activeEdges, evidenceGrid, peaks, similarity } from './evidence';
import { FPS, type Features } from './features';
import type { GuideBar, Match, MatchRequest } from './guide';

const NONE = -1e8;
// 谱或录音多出一段时，曲中需要断开再接回，首尾只断开一侧。用同一尺度比较两种解释。
const CUT = .095;
const OMIT_BAR = .03;

// 一个连续删节只按两端的断点和长度计代价。曲首、曲尾只切断一侧。
// 单独保留每列「仍在漏奏」的最优路径，避免一小节的弱匹配吞掉整段删节。
class Omissions {
  private scores: Float64Array;
  private lengths: Int32Array;

  constructor(columns: number) {
    this.scores = new Float64Array(columns).fill(NONE);
    this.lengths = new Int32Array(columns);
  }

  advance(previous: Float64Array, next: Float64Array, back: Int32Array,
    first: boolean, last: boolean, pinned: boolean) {
    // 普通行会写满所有列。锁定行不能漏奏，先清除复用数组里的旧路径。
    if (pinned) {
      next.fill(NONE);
      this.scores.fill(NONE);
      return;
    }
    for (let i = 0; i < previous.length; i++) {
      const open = previous[i] - (first ? 0 : CUT);
      const extend = this.scores[i];
      this.lengths[i] = open >= extend ? 1 : this.lengths[i] + 1;
      this.scores[i] = Math.max(open, extend) - OMIT_BAR;
      next[i] = this.scores[i] - (last ? 0 : CUT);
      back[i * 2 + 1] = -this.lengths[i];
    }
  }
}

interface SearchWindow {
  first: number;
  last: number;
  limit: number;
  hold: number;
  preferred: number;
  low: number;
  pinnedEnd: boolean;
  final: boolean;
}

// 到达每个候选起点时，比较紧接上小节与一段录音空档后恢复两种路径。
function entryScores(previous: Float64Array, values: Float64Array, origins: Int32Array,
  bounds: SearchWindow, pause: number) {
  const { first, last, hold, preferred } = bounds;
  // 从全曲中找一段时，较响的相似乐句可能远在真正的选段之前。
  // 超过起停容差的空档按小节折算，最多再计一次断点，避免把长停顿强行拟合成慢速。
  // 同时维护线性计费和封顶两种最优来源，每列只比较一次，不枚举所有空档长度。
  const perColumn = OMIT_BAR / preferred;
  let best = NONE, resume = -1, recent = NONE, nearby = -1;
  for (let start = hold; start <= last; start++) {
    const before = start - hold;
    const candidate = before - pause;
    if (candidate >= 0) {
      const score = previous[candidate];
      if (score > best) { best = score; resume = candidate; }
      recent -= perColumn;
      if (score > recent) { recent = score; nearby = candidate; }
    }
    if (start < first) continue;
    const capped = best - CUT;
    const afterGap = Math.max(recent, capped) - 2 * CUT;
    origins[start] = afterGap > previous[before] ? (recent >= capped ? nearby : resume) : before;
    values[start] = Math.max(previous[before], afterGap);
  }
}

// 每次分析只分配一组候选起点。逐行复用工作数组，内层计算只遍历这一小节可行的时长和起点。
function createBarSearch(grid: ReturnType<typeof evidenceGrid>, columns: number, pause: number, speed: number) {
  const values = new Float64Array(columns), origins = new Int32Array(columns);
  return (bar: GuideBar, bounds: SearchWindow, previous: Float64Array, next: Float64Array, back: Int32Array) => {
    const { first, last, limit, preferred, low, pinnedEnd, final } = bounds;
    const high = Math.min(columns - 1, Math.ceil(preferred * 1.55));
    const stride = Math.max(1, Math.round(preferred / 32));
    entryScores(previous, values, origins, bounds, pause);
    const evaluate = grid(bar, first, Math.min(limit, last + high));
    // 给平均分加一份中性证据。单音偶然重合的说服力应低于多个起音一致的整小节。
    const count = bar.hits.length;
    const confidence = count ? count / (count + 1) : 1;
    const baseline = count ? .62 : .43;
    // 谱速附近逐格比较，远处粗采样。下一锚点前仍比较精确衔接的时长，避免取整制造假停顿。
    for (let d = high; d >= low; d--) {
      const coarse = Math.abs(d / preferred - speed) > .10 && (d - low) % stride !== 0;
      const exact = (final && pinnedEnd) || coarse;
      if (exact && !pinnedEnd) continue;
      const lo = exact ? limit - d : first;
      const hi = Math.min(last, limit - d);
      if (lo < first || lo > hi) continue;
      const scores = evaluate(d, lo, hi);
      const cost = baseline * confidence + 2.4 * (d / preferred - speed) ** 2;
      for (let start = lo; start <= hi; start++) {
        const t = start + d;
        const score = values[start] + scores[start] * confidence - cost;
        if (score <= next[t]) continue;
        next[t] = score;
        back[2 * t] = origins[start];
        back[2 * t + 1] = start;
      }
    }
  };
}

// 全曲比较多条路径。小节可以正常推进、跳过，或在录音后面重新进入。
// 每一行只留回溯所需的两个索引，避免在主线程构造音符 × 采样点矩阵。
export function matchBars(sound: Features, request: MatchRequest, progress = (_fraction: number) => {}) {
  const { bars, pins, startSec, endSec } = request;
  const { strength, peakAt } = peaks(sound);
  const origin = Math.max(0, Math.round(startSec * FPS));
  const end = Math.min(strength.length - 1, Math.round(endSec * FPS));
  const step = Math.max(3, Math.ceil((end - origin) * bars.length / 7500000));
  const columns = Math.floor((end - origin) / step) + 1;
  if (columns < 3 || !bars.length || step > 15) throw new Error('请缩小分析范围，或检查录音起止位置。');
  const sec = (i: number) => (origin + i * step) / FPS;
  const col = (time: number) => Math.min(columns - 1, Math.round((time * FPS - origin) / step));
  const pinned = (i: number) => pins[i] === undefined ? undefined : col(pins[i]);
  const trace: Int32Array[] = [];
  const grid = evidenceGrid(sound, strength, origin, columns, step);
  const pause = Math.max(2, Math.round(.32 * FPS / step));
  const holdAt = (i: number) => Math.round((bars[i]?.hold ?? 0) * FPS / step);
  const omissions = new Omissions(columns);
  // 相似乐句可能对应多种起点。保留明显的前奏或尾奏，仅对额外切断的演奏计一次代价。
  const edges = activeEdges(sound.attack, origin, end, pause * step);
  // 回溯只需要每小节的索引，分数只保留前后两行。
  let previous = new Float64Array(columns);
  let next = new Float64Array(columns);
  previous.fill(-CUT, Math.floor((edges.start - origin) / step) + 1);
  // 选段首拍之前的停留仅决定在工程里的位置，不计入演奏时长。
  const duration = bars.reduce((s, b, i) => s + b.duration + (i ? b.hold : 0), 0);
  const ratio = (sec(columns - 1) - sec(0)) / duration;
  // 录音首尾允许留白；长度相近时仅作弱先验，不能强制拉满录音。
  const speed = ratio > .87 && ratio < 1.13 ? 1 + .3 * (ratio - 1) : 1;

  const search = createBarSearch(grid, columns, pause, speed);
  let earliest = 0;
  for (const [i, bar] of bars.entries()) {
    progress(i / bars.length);
    const back = new Int32Array(columns * 2);
    const preferred = bar.duration * FPS / step;
    const hold = i ? holdAt(i) : 0;
    const anchor = pinned(i), following = pinned(i + 1);
    const final = i + 1 === bars.length;
    omissions.advance(previous, next, back, i === 0, final, anchor !== undefined);

    const low = Math.max(1, Math.round(preferred * .66));
    const limit = following === undefined ? columns - 1 : following - holdAt(i + 1);
    const first = Math.max(hold, earliest, anchor ?? 0);
    const last = Math.min(anchor ?? limit, limit - low);
    if (first <= last) {
      search(bar, { first, last, limit, hold, preferred, low, pinnedEnd: following !== undefined, final },
        previous, next, back);
    }
    if (anchor !== undefined) earliest = anchor + low;
    trace.push(back);
    [previous, next] = [next, previous];
  }
  let at = pinned(bars.length) ?? 0;
  if (pins[bars.length] === undefined) {
    const until = Math.max(0, Math.ceil((edges.end - origin) / step));
    for (let i = 0; i < Math.min(columns, until); i++) previous[i] -= CUT;
    for (let i = 1; i < columns; i++) if (previous[i] > previous[at]) at = i;
  }
  if (at < 0 || at >= columns || previous[at] <= NONE / 2) throw new Error('锚点与录音或谱段长度冲突，请调整范围或位置。');
  const matches: Match[] = [];
  // 一个起音只能定位单个事件。推断节奏至少需要两个不同的峰，不能多次计算同一重击。
  const required = Math.min(2, bars.reduce((n, bar) => n + bar.hits.length, 0));
  const heard = new Set<number>();
  let endSupport = 0;
  for (let i = bars.length - 1; i >= 0; i--) {
    const start = trace[i][2 * at + 1], prev = trace[i][2 * at];
    if (start < 0) {
      for (let j = i; j > i + start; j--) {
        matches[j] = { start: sec(at), end: sec(at), missing: true, quality: 0, gap: 0 };
      }
      i += start + 1;
      continue;
    }
    const bar = bars[i];
    const final = i === bars.length - 1;
    const quality = !bar.hits.length ? 0 :
      similarity(bar, sound, strength, origin + start * step, (at - start) * step, (frame, fraction) => {
        if (!final && heard.size >= required) return;
        const peak = peakAt[frame];
        if (final && !heard.has(peak)) endSupport += fraction ** 2;
        heard.add(peak);
      });
    const refine = bar.hits[0]?.at < .015 && strength[origin + start * step] > .35;
    const t = pins[i] ?? (refine
      ? Math.max(startSec, Math.min(sec(at) - .001, peakAt[origin + start * step] / FPS))
      : sec(start));
    const gap = i > 0 && sec(start) - sec(prev) - bar.hold > .30
      ? Math.max(0, t - sec(prev) - bar.hold) : 0;
    matches[i] = { start: t, end: sec(at), quality, missing: false, gap };
    at = prev;
  }
  if (heard.size < required || !matches.some(m => m.quality > .32)) {
    throw new Error('未找到足够的共同起音，请选取含清晰拍点的谱段并核对录音范围。');
  }
  // 选段末尾没有下一小节的首拍。时长改变 Δ 秒，位置为 x 的音只移动 xΔ 秒，
  // 估计时长的依据与 x² 成正比。清晰起音合计不足一次末拍时，余量沿用搜索时的参考速度。
  const tail = matches.at(-1)!;
  if (pins[bars.length] !== undefined) tail.end = pins[bars.length];
  else if (!tail.missing) {
    const predicted = tail.start + bars.at(-1)!.duration * speed;
    tail.end = Math.min(endSec, tail.end + Math.max(0, 1 - endSupport) * (predicted - tail.end));
  }
  for (let i = 0; i < bars.length; i++) {
    const m = matches[i];
    if (!m.gap) continue;
    // 只有空档时长和重复段内容都吻合才给出重复建议；尾部无下一拍不推断重复。
    let length = 0;
    for (let j = i - 1; j >= 0 && length < m.gap * 1.3; j--) {
      length += bars[j].duration;
      if (Math.abs(length - m.gap) > .25 * length) continue;
      let score = 0, p = m.start - m.gap;
      for (let k = j; k < i; k++) {
        const d = bars[k].duration * m.gap / length;
        score += similarity(bars[k], sound, strength, Math.round(p * FPS), Math.round(d * FPS));
        p += d;
      }
      if (score / (i - j) >= .57) { m.repeatFrom = j; break; }
    }
  }
  return matches;
}
