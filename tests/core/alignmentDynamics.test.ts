import { expect, it } from 'vitest';
import { analyzeSound, SAMPLE_RATE } from '@core/alignment/features';
import { matchBars } from '@core/alignment/match';
import type { GuideBar } from '@core/alignment/guide';

// 固定频率的测试脉冲，没有歌曲素材。每拍的第二个脉冲略弱，模拟重音与轻音。
const bar: GuideBar = {
  duration: 2, hold: 0, hits: Array.from({ length: 8 }, (_, i) => ({ at: i / 8, pitch: [], weight: 1 }))
};
function reference(levels: number[], lead = .71) {
  const samples = new Float32Array((2 * levels.length + 1) * SAMPLE_RATE);
  for (const [i, level] of levels.entries()) {
    for (let j = 0; j < 8; j++) {
      const at = Math.round((lead + 2 * i + j / 4) * SAMPLE_RATE);
      for (let k = 0; k < 720; k++) {
        samples[at + k] = level * (j % 2 ? .7 : 1) * Math.sin(.61 * k) * Math.exp(-k / 170);
      }
    }
  }
  return samples;
}

function align(samples: Float32Array, count: number) {
  return matchBars(analyzeSound(samples, () => {}), {
    bars: Array.from({ length: count }, () => bar), pins: {}, startSec: 0, endSec: samples.length / SAMPLE_RATE
  });
}

it('同曲的弱奏、强奏和弱奏尾段各自可辨，响度变化不能造成整段漏配或假停顿', () => {
  const levels = Array.from({ length: 24 }, (_, i) => i < 8 ? .012 : i < 16 ? .72 : .021);
  const rows = align(reference(levels), levels.length);
  expect(rows.filter(m => m.missing)).toHaveLength(0);
  expect(rows.filter(m => m.gap)).toHaveLength(0);
  for (const [i, m] of rows.entries()) expect(Math.abs(m.start - (.71 + 2 * i))).toBeLessThan(.06);
});

it('前段的匹配不受远处高响度段落影响，保留真实停奏', () => {
  const data = reference([.015, .015, .015, .015, 0, 0, .75, .75, .75, .75]);
  const rows = align(data, 8);
  expect(rows.filter(m => m.missing)).toHaveLength(0);
  expect(rows[4].gap).toBeCloseTo(4, 1);
  expect(rows[4].repeatFrom).toBeUndefined();
  for (const [i, m] of rows.entries()) expect(Math.abs(m.start - (.71 + 2 * i + (i < 4 ? 0 : 4)))).toBeLessThan(.06);
});

it('不能把稳定的底噪抬成有节奏的起音', () => {
  let seed = 71;
  const noise = Float32Array.from({ length: 18 * SAMPLE_RATE }, () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return .01 * (seed / 2 ** 31 - 1);
  });
  expect(() => align(noise, 8)).toThrow(/起音/);
});

it('持续长音的微小频谱波动不能制造小节线', () => {
  const sustain = Float32Array.from({ length: 10 * SAMPLE_RATE }, (_, i) => .1 * Math.sin(.4 * i));
  expect(() => align(sustain, 5)).toThrow(/起音/);
});

it('连续的手动锁定不因速度步长取整产生虚假停顿', () => {
  const data = reference([.3, .3, .3], .6);
  const rows = matchBars(analyzeSound(data, () => {}), {
    bars: [bar, bar, bar], pins: { 0: .6, 1: 2.61, 2: 4.62 }, startSec: 0, endSec: 7
  });
  expect(rows.map(m => m.start)).toEqual([.6, 2.61, 4.62]);
  expect(rows.map(m => m.gap)).toEqual([0, 0, 0]);
});

it('每小节只有一次起音时，真实存在的弱奏仍可与密集段衔接', () => {
  const samples = reference([.018, .018, .018, .018, .65, .65, .65, .65]);
  for (let i = 0; i < 4; i++) {
    const start = Math.round((.71 + i * 2) * SAMPLE_RATE);
    samples.fill(0, start + 800, start + 2 * SAMPLE_RATE);
  }
  const sparse = { ...bar, hits: bar.hits.slice(0, 1) };
  const rows = matchBars(analyzeSound(samples, () => {}), {
    bars: [sparse, sparse, sparse, sparse, bar, bar, bar, bar], pins: {}, startSec: 0, endSec: 17
  });
  for (const [i, m] of rows.entries()) {
    expect(m.missing).toBe(false);
    expect(Math.abs(m.start - (.71 + 2 * i))).toBeLessThan(.06);
  }
});

// 音高一直吻合也不能替代拍点。只有第一下是新的发声，后面的轻微波动属于底噪。
const sustainedBar: GuideBar = { duration: 2, hold: 0, hits: [{ at: 0, pitch: [0], weight: 1 }] };
function noisySustain(length: number) {
  let seed = 1;
  return Float32Array.from({ length: length * SAMPLE_RATE }, (_, i) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return .1 * Math.sin(.4 * i) + .01 * (seed / 2 ** 31 - 1);
  });
}

it('多小节不能只靠一处起音和持续相同的音高建立节奏', () => {
  const samples = noisySustain(12);
  expect(() => matchBars(analyzeSound(samples, () => {}), {
    bars: Array(6).fill(sustainedBar), pins: {}, startSec: 0, endSec: 12
  })).toThrow(/起音/);
});

it('真正的节奏结束后不能把带底噪的尾音连续当成新的拍点', () => {
  const data = reference([.25, .25, .25, .25, 0, 0, 0, 0]);
  data.set(noisySustain(8), Math.round(8.71 * SAMPLE_RATE));
  const rows = matchBars(analyzeSound(data, () => {}), {
    bars: [bar, bar, bar, bar, ...Array(4).fill(sustainedBar)], pins: {}, startSec: 0, endSec: 17
  });
  expect(rows.slice(0, 4).every(m => !m.missing)).toBe(true);
  expect(rows.slice(4).filter(m => !m.missing)).toHaveLength(1);
});

it('所选曲谱本来就只有一个音时可以定位单次起音', () => {
  const samples = noisySustain(3);
  samples.fill(0, 0, SAMPLE_RATE / 2);
  const [row] = matchBars(analyzeSound(samples, () => {}), {
    bars: [sustainedBar], pins: {}, startSec: 0, endSec: 3
  });
  expect(row.missing).toBe(false);
  expect(Math.abs(row.start - .5)).toBeLessThan(.05);
});

// 纯特征序列。相似乐句有两种放置方式，二者都必须在中间跨过一段静音。
// 另一侧用三等分的节奏标出接缝。两侧都用完全相同的脉冲时，无法确定中间到底多演了哪一节。
function repeatedPhrase(end: boolean, edgeStrength: number, pinned: boolean) {
  const guide: GuideBar = { duration: 1.8, hold: 0, hits: bar.hits.filter((_, i) => i % 2 === 0) };
  const distinct: GuideBar = { ...guide, hits: [0, 1 / 3, 2 / 3].map(at => ({ at, pitch: [], weight: 1 })) };
  const bars = end ? [distinct, distinct, guide, guide] : [guide, guide, distinct, distinct];
  const attack = new Float32Array(1171);
  for (const i of (end ? [0, 1, 3, 4, 5] : [0, 1, 2, 4, 5])) {
    const level = i === (end ? 5 : 0) ? edgeStrength : 1;
    const pattern = (end ? i < 2 : i > 3) ? distinct : guide;
    for (const h of pattern.hits) attack[90 + 180 * i + Math.round(180 * h.at)] = level;
  }
  return matchBars({ attack, energy: new Float32Array(attack.length), pitch: new Float32Array(attack.length * 12) },
    { bars, pins: pinned ? { 0: 2.7 } : {}, startSec: 0, endSec: 11.7 });
}

it.each([false, true])('相似乐句遇到中段停顿时，少量的响度优势不能切掉开头或结尾的演奏（曲尾 %s）', end => {
  const rows = repeatedPhrase(end, .96, false);
  expect(rows.map(m => m.start)).toEqual([.9, 2.7, 8.1, 9.9]);
  expect(rows[2].gap).toBeCloseTo(3.6);
});

it('明确锁定、内容明显不符或首尾空白时不强拉边界', () => {
  expect(repeatedPhrase(false, .96, true)[0].start).toBe(2.7);
  for (const level of [0, .7]) {
    expect(repeatedPhrase(false, level, false)[0].start).toBe(2.7);
    expect(repeatedPhrase(true, level, false).at(-1)!.start).toBe(8.1);
  }
});

it('选段末节略弱、后续尾奏节奏相同时应保留连贯演奏，避免把尾奏接进选段', () => {
  const last = { ...bar, duration: 1.8, hits: bar.hits.filter((_, i) => i % 2 === 0) };
  const first = { ...last, hits: [0, 1 / 3, 2 / 3].map(at => ({ at, pitch: [], weight: 1 })) };
  const attack = new Float32Array(991);
  for (const [i, guide] of [first, first, last, null, last].entries()) {
    for (const h of guide?.hits ?? []) attack[90 + 180 * i + Math.round(180 * h.at)] = i === 2 ? .9 : 1;
  }
  const rows = matchBars({ attack, energy: new Float32Array(991), pitch: new Float32Array(991 * 12) },
    { bars: [first, first, last], pins: {}, startSec: 0, endSec: 9.9 });
  expect(rows.map(m => m.start)).toEqual([.9, 2.7, 4.5]);
  expect(rows[2].gap).toBe(0);
});

// 前五分之一的密集起音略有抢拍，之后延音到小节末。没有下一小节时，
// 十来毫秒的局部误差不该外推成几百毫秒的尾长误差。
function unpinnedTail(dense: boolean, endSec = 6.3, locked?: number, hold = 0) {
  const hits = Array.from({ length: dense ? 8 : 10 }, (_, i) => ({
    at: dense ? i / 8 : i < 9 ? i / 40 : .8, pitch: [], weight: 1
  }));
  const attack = new Float32Array(631);
  for (const hit of hits) {
    const frame = 60 + Math.round(hit.at * (dense ? 504 : 384));
    attack[frame] = dense || hit.at < .8 ? 1 : .2;
  }
  const pins: Record<number, number> = { 0: .6 };
  if (locked !== undefined) pins[1] = locked;
  return matchBars({ attack, energy: new Float32Array(631), pitch: new Float32Array(631 * 12) },
    { bars: [{ duration: 4.2, hold, hits }], pins, startSec: 0, endSec })[0];
}

it('末节只有开头的起音可靠时不把局部抢拍一直外推到结尾，保留锁定与裁剪线', () => {
  const sparse = unpinnedTail(false);
  expect(sparse.start).toBe(.6);
  expect(Math.abs(sparse.end - 4.8)).toBeLessThan(.06);
  expect(unpinnedTail(false, 6.3, 4.35).end).toBe(4.35);
  expect(unpinnedTail(false, 4.51).end).toBeLessThanOrEqual(4.51);
});

it('首拍前的工程停留不参与选段的演奏速度估算', () => {
  expect(unpinnedTail(false, 6.3, undefined, 1.8)).toEqual(unpinnedTail(false));
});

it('末节后半段也有可靠起音时应保留真实放慢的演奏时长', () => {
  expect(Math.abs(unpinnedTail(true).end - 5.64)).toBeLessThan(.06);
});

// 录音较长，选段前还有同样两小节的强奏。后半段的三连音只出现一次。
// 这里只给起音强弱和间距，不给原工程时刻，让识别器自己选择从哪一遍进入。
function excerpt(level: number, pin?: number) {
  const lead: GuideBar = { ...bar, duration: 1.8, hits: bar.hits.filter((_, i) => i % 2 === 0) };
  const ending: GuideBar = { ...lead, hits: [0, 1 / 3, 2 / 3].map(at => ({ at, pitch: [], weight: 1 })) };
  const attack = new Float32Array(2611);
  attack[6] = attack[54] = 1;
  for (const i of [1, 2, 10, 11, 12, 13]) {
    for (const h of (i < 12 ? lead : ending).hits) {
      attack[90 + 180 * i + Math.round(180 * h.at)] = i === 10 || i === 11 ? level : 1;
    }
  }
  return matchBars({ attack, energy: new Float32Array(attack.length), pitch: new Float32Array(attack.length * 12) },
    { bars: [lead, lead, ending, ending], pins: pin === undefined ? {} : { 0: pin }, startSec: 0, endSec: 26.1 });
}

it('截取谱段时，不能为了略强的相似前奏在中间凭空多出长停顿', () => {
  const rows = excerpt(.85);
  expect(rows.map(r => r.start)).toEqual([18.9, 20.7, 22.5, 24.3]);
  expect(rows.every(r => !r.missing && !r.gap)).toBe(true);
});

it('确实有长停顿或已手动选择较早一遍时，仍能跨过长空档恢复', () => {
  for (const rows of [excerpt(0), excerpt(.85, 2.7)]) {
    expect(rows.map(r => r.start)).toEqual([2.7, 4.5, 22.5, 24.3]);
    expect(rows[2].gap).toBeCloseTo(16.2);
  }
});
