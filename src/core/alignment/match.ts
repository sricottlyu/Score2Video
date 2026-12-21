import { FPS, type Features } from './features';
import type { GuideBar, Match, MatchRequest } from './guide';

const NONE = -1e8;

// 起音峰值的频谱窗口会略早于真实攻击点，短窗能量上升用于定位实际边界。
function peaks({ attack, energy }: Features) {
  const strength = new Float32Array(attack.length);
  const peakAt = new Int32Array(attack.length);
  for (let i = 0; i < attack.length; i++) {
    let best = -1;
    for (let j = Math.max(0, i - 6); j <= Math.min(attack.length - 1, i + 6); j++) {
      const gain = Math.max(0, energy[j] - (energy[j - 1] ?? 0));
      const value = (attack[j] + .5 * Math.sqrt(gain)) * (1 - .085 * Math.abs(i - j));
      if (value > best) {
        best = value;
        peakAt[i] = j;
      }
    }
    strength[i] = Math.min(1, best);
    // 频谱帧以窗口中心标时，静音后的第一音可能提前约半个窗。用短窗能量校正。
    const p = peakAt[i];
    if (energy[p] < .03) {
      for (let j = p + 1; j <= Math.min(p + 6, energy.length - 1); j++) {
        if (energy[j] > Math.max(.004, energy[p] * 4)) {
          peakAt[i] = j;
          break;
        }
      }
    }
  }
  return { strength, peakAt };
}

function hitScore(hit: GuideBar['hits'][number], sound: Features, strength: Float32Array, t: number) {
  const index = Math.min(strength.length - 1, t);
  const offset = Math.min(index + 8, strength.length - 1) * 12;
  if (!hit.pitch.length) return strength[index];
  let chroma = 0;
  for (const pitch of hit.pitch) chroma += sound.pitch[offset + pitch];
  return .66 * strength[index] + .34 * Math.min(1, chroma / Math.sqrt(hit.pitch.length) * 1.45);
}

function similarities(bar: GuideBar, sound: Features, strength: Float32Array, cache?: Float32Array[]) {
  const sum = bar.hits.reduce((s, h) => s + h.weight, 0);
  if (cache) bar.hits.forEach((hit, i) => {
    const values = cache[i] ??= new Float32Array(strength.length);
    for (let t = 0; t < values.length; t++) values[t] = hitScore(hit, sound, strength, t);
  });
  return (start: number, length: number) => {
    if (!sum) return .48;
    let quality = 0;
    for (let h = 0; h < bar.hits.length; h++) {
      const hit = bar.hits[h];
      const index = Math.min(strength.length - 1, start + Math.round(hit.at * length));
      quality += hit.weight * (cache ? cache[h][index] : hitScore(hit, sound, strength, index));
    }
    return quality / sum;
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
  const cache: Float32Array[] = [];
  let previous = new Float32Array(columns);
  const duration = bars.reduce((s, b) => s + b.duration + b.hold, 0);
  const ratio = (sec(columns - 1) - sec(0)) / duration;
  // 录音首尾允许留白；长度相近时仅作弱先验，不能强制拉满录音。
  const speed = ratio > .87 && ratio < 1.13 ? 1 + .3 * (ratio - 1) : 1;

  for (const [i, bar] of bars.entries()) {
    progress(i / bars.length);
    const scores = similarities(bar, sound, strength, cache);
    const next = new Float32Array(columns).fill(NONE);
    const back = new Int32Array(columns * 2).fill(-1);
    const preferred = bar.duration * FPS / step;
    const hold = Math.round(bar.hold * FPS / step);
    const anchor = pinned(i);
    const lastAnchor = i + 1 === bars.length ? pinned(i + 1) : undefined;
    const low = Math.max(1, Math.round(preferred * .66));
    const high = Math.min(columns - 1, Math.ceil(preferred * 1.55));
    const stride = Math.max(1, Math.round(preferred / 32));
    const pause = Math.max(2, Math.round(.32 * FPS / step));
    let best = NONE, resume = -1;
    for (let start = 0; start < columns; start++) {
      // 连续漏演通常属于同一处删节，优先于分散地跳过数个小节。
      const skip = previous[start] - (i > 0 && trace[i - 1][2 * start + 1] < 0 ? .03 : .22);
      if (anchor === undefined && skip > next[start]) {
        next[start] = skip;
        back[2 * start] = start;
        back[2 * start + 1] = -1;
      }
      const before = i === 0 ? start : start - hold;
      const candidate = before - pause;
      if (candidate >= 0 && previous[candidate] > best) {
        best = previous[candidate];
        resume = candidate;
      }
      if (before < 0 || (anchor !== undefined && start !== anchor)) continue;
      const gapScore = best - .11;
      const prev = gapScore > previous[before] ? resume : before;
      const value = Math.max(previous[before], gapScore);
      if (value <= NONE / 2) continue;
      // 长小节粗采样时也必须经过明确指定的终点。
      const exact = lastAnchor === undefined ? undefined : lastAnchor - start;
      if (exact !== undefined && (exact < low || exact > high)) continue;
      for (let d = exact ?? low; d <= high && start + d < columns; d += exact ? high : stride) {
        const t = start + d;
        const prior = 2.4 * (d / preferred - speed) ** 2;
        const score = value - (bar.hits.length ? .62 : .43) + scores(origin + start * step, d * step) - prior;
        if (score <= next[t]) continue;
        next[t] = score;
        back[2 * t] = prev;
        back[2 * t + 1] = start;
      }
    }
    trace.push(back);
    previous = next;
  }
  let at = pinned(bars.length) ?? 0;
  if (pins[bars.length] === undefined) {
    for (let i = 1; i < columns; i++) if (previous[i] > previous[at]) at = i;
  }
  if (at < 0 || at >= columns || previous[at] <= NONE / 2) throw new Error('锚点与录音或谱段长度冲突，请调整范围或位置。');
  const matches: Match[] = [];
  for (let i = bars.length - 1; i >= 0; i--) {
    const start = trace[i][2 * at + 1], prev = trace[i][2 * at];
    const bar = bars[i];
    const missing = start < 0;
    const quality = missing || !bar.hits.length ? 0 :
      similarities(bar, sound, strength)(origin + start * step, (at - start) * step);
    const refine = !missing && bar.hits[0]?.at < .015 && strength[origin + start * step] > .35;
    const t = pins[i] ?? (refine
      ? Math.max(startSec, Math.min(sec(at) - .001, peakAt[origin + start * step] / FPS))
      : sec(missing ? at : start));
    const gap = !missing && i > 0 && sec(start) - sec(prev) - bar.hold > .30
      ? Math.max(0, t - sec(prev) - bar.hold) : 0;
    matches[i] = { start: t, end: sec(at), quality, missing, gap };
    at = prev;
  }
  if (!matches.some(m => m.quality > .32)) throw new Error('未找到可靠的共同起音，建议先手动指定录音对应的小节。');
  for (let i = 0; i < bars.length; i++) {
    const m = matches[i];
    if (i + 1 === bars.length) m.end = pins[i + 1] ?? m.end;
    if (!m.gap) continue;
    // 只有空档时长和重复段内容都吻合才给出重复建议；尾部无下一拍不推断重复。
    let length = 0;
    for (let j = i - 1; j >= 0 && length < m.gap * 1.3; j--) {
      length += bars[j].duration;
      if (Math.abs(length - m.gap) > .25 * length) continue;
      let score = 0, p = m.start - m.gap;
      for (let k = j; k < i; k++) {
        const d = bars[k].duration * m.gap / length;
        const match = similarities(bars[k], sound, strength);
        score += match(Math.round(p * FPS), Math.round(d * FPS));
        p += d;
      }
      if (score / (i - j) >= .57) { m.repeatFrom = j; break; }
    }
  }
  return matches;
}
