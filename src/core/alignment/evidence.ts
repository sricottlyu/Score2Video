import { CLEAR_ATTACK, POWER_FLOOR, type Features } from './features';
import type { GuideBar } from './guide';

const PEAK_RADIUS = 6; // 10 毫秒一帧，允许不同乐器的起音略有先后。

// 静音或孤立的峰不足以判断首尾。在可用范围内找到相隔足够远的起音后，
// 取首尾峰的右边界。起点可在第一个峰内，结束线恰好切在最后一个峰上则仍未覆盖它。
export function activeEdges(attack: Float32Array, from: number, to: number, separation: number) {
  function edge(a: number, b: number, direction: 1 | -1) {
    let first: number | undefined;
    for (let t = a; (b - t) * direction > 0; t += direction) {
      if (attack[t] < CLEAR_ATTACK) continue;
      first ??= t;
      if (Math.abs(t - first) >= separation) return first + PEAK_RADIUS;
    }
    return b;
  }
  return { start: edge(from, to, 1), end: edge(to, from, -1) };
}

// 起音峰值的频谱窗口会略早于真实攻击点，短窗能量上升用于定位实际边界。
export function peaks({ attack, energy }: Features) {
  const strength = new Float32Array(attack.length);
  const peakAt = new Int32Array(attack.length);
  for (let i = 0; i < attack.length; i++) {
    let best = -1;
    for (let j = Math.max(0, i - PEAK_RADIUS); j <= Math.min(attack.length - 1, i + PEAK_RADIUS); j++) {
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
      for (let j = p + 1; j <= Math.min(p + PEAK_RADIUS, energy.length - 1); j++) {
        if (energy[j] > Math.max(POWER_FLOOR, energy[p] * 4)) {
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
  // 音高支持一次起音，但持续的和弦本身不能在底噪上反复制造起拍。
  const pitch = Math.min(1, strength[index] / CLEAR_ATTACK, chroma / Math.sqrt(hit.pitch.length) * 1.45);
  return .66 * strength[index] + .34 * pitch;
}

export function similarity(bar: GuideBar, sound: Features, strength: Float32Array, start: number, length: number,
  onAttack?: (frame: number, at: number) => void) {
  let score = 0, sum = 0;
  for (const hit of bar.hits) {
    const t = start + Math.round(hit.at * length);
    if (strength[t] >= CLEAR_ATTACK) onAttack?.(t, hit.at);
    score += hit.weight * hitScore(hit, sound, strength, t);
    sum += hit.weight;
  }
  return sum ? score / sum : .48;
}

// 先固定一个候选时长，各起音在这一排候选中的相对位置就完全相同。
// 每个起音只计算一次偏移，连续累加所有候选起点，缓存只需容纳一个小节。
export function evidenceGrid(sound: Features, strength: Float32Array, origin: number, columns: number, step: number) {
  const cache: Float32Array[] = [];
  const scores = new Float64Array(columns);
  return (bar: GuideBar, first: number, last: number) => {
    const weight = bar.hits.reduce((s, h) => s + h.weight, 0);
    for (const [i, hit] of bar.hits.entries()) {
      const values = cache[i] ??= new Float32Array((columns - 1) * step + 1);
      for (let t = first * step; t <= last * step; t++) {
        values[t] = hitScore(hit, sound, strength, origin + t);
      }
    }
    return (length: number, lo: number, hi: number) => {
      scores.fill(weight ? 0 : .48, lo, hi + 1);
      for (let h = 0; h < bar.hits.length; h++) {
        const hit = bar.hits[h], values = cache[h];
        const factor = hit.weight / weight;
        let t = lo * step + Math.round(hit.at * (length * step));
        for (let i = lo; i <= hi; i++, t += step) scores[i] += values[t] * factor;
      }
      return scores;
    };
  };
}
