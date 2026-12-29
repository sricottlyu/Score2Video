import { describe, it, expect } from 'vitest';
import { matchBars } from '@core/alignment/match';
import { analyzeSound, SAMPLE_RATE } from '@core/alignment/features';
import type { GuideBar } from '@core/alignment/guide';

const bars: GuideBar[] = Array.from({ length: 6 }, () => ({
  duration: 2, hold: 0, hits: [0, .25, .5, .75].map(at => ({ at, weight: 1, pitch: [] }))
}));

function clicks(starts: number[]) {
  const samples = new Float32Array(Math.round((starts.at(-1)! + 2.1) * SAMPLE_RATE));
  for (const start of starts) for (let j = 0; j < 4; j++) {
    const pos = Math.round((start + j * .5) * SAMPLE_RATE);
    for (let i = 0; i < 800; i++) samples[pos + i] = .4 * Math.sin(.4 * i) * Math.exp(-i / 120);
  }
  return analyzeSound(samples, () => {});
}

describe('独立对轨分析', () => {
  it('没有给起点和等待长度时识别片头和中间停顿', () => {
    const starts = [1, 3, 5, 11, 13, 15];
    const matched = matchBars(clicks(starts), { bars, startSec: 0, endSec: 17.1, pins: {} });
    for (const [i, m] of matched.entries()) expect(Math.abs(m.start - starts[i])).toBeLessThan(.06);
    expect(matched[3].gap).toBeCloseTo(4, 0);
    expect(matched[3].repeatFrom).toBeUndefined();
  });

  it('相邻锚点间的时长容不下整小节时，不能沿用前一行的可行路径', () => {
    const sound = clicks([1, 3, 5, 7, 9, 11]);
    expect(() => matchBars(sound, {
      bars, startSec: 0, endSec: 13, pins: { 1: 3, 2: 3.1 }
    })).toThrow('锚点与录音或谱段长度冲突');
  });

  it('静音、锚点冲突时不能生成可用方案', () => {
    expect(() => analyzeSound(new Float32Array(SAMPLE_RATE), () => {})).toThrow();
    expect(() => matchBars(clicks([1, 3, 5, 7, 9, 11]), {
      bars, startSec: 0, endSec: 13, pins: { 0: 5, 1: 1 }
    })).toThrow();
  });
});
