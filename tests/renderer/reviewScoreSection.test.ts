import { describe, expect, it } from 'vitest';
import { loadAndPrepareAlphaTex } from '@core/score/scoreLoader';
import { reviewPageSize, reviewScoreSection } from '../../src/renderer/src/components/alignment/reviewScoreSection';

describe('长曲谱只读显示副本', () => {
  const score = () => loadAndPrepareAlphaTex('0.6.1 | 0.6.1 | 0.6.1 | 0.6.1').unrolledScore;
  const notes = (s: ReturnType<typeof score>) => s.tracks[0].staves[0].bars.map(b => b.voices[0].beats[0].notes[0]);
  it.each([
    [9, 3, 9], [80, 3, 80], [81, 3, 24], [144, 3, 24], [228, 5, 12],
    [228, 6, 8], [40, 6, 40], [41, 6, 8], [5, 50, 5]
  ])('%i 小节、%i 轨的每段长度为 %i，不超过总长', (bars, tracks, size) => {
    expect(reviewPageSize(bars, tracks)).toBe(size);
  });

  it('短谱不克隆', () => {
    const s = score();
    expect(reviewScoreSection(s, 0, 24)).toBe(s);
  });
  it('段内连线保留；双边跨段连线被截断，原谱不变', () => {
    const s = score();
    const source = notes(s);
    for (let i = 1; i < source.length; i++) {
      source[i].tieOrigin = source[i - 1];
      source[i].isTieDestination = true;
      source[i - 1].tieDestination = source[i];
    }
    const section = reviewScoreSection(s, 1, 2);
    const [a,b] = notes(section);
    expect(section.masterBars).toHaveLength(2);
    expect(a.tieOrigin).toBeNull();
    expect(a.isTieDestination).toBe(false);
    expect(a.tieDestination).toBe(b);
    expect(b.tieOrigin).toBe(a);
    expect(b.tieDestination).toBeNull();
    expect(source[1].tieOrigin).toBe(source[0]);
    expect(source[2].tieDestination).toBe(source[3]);
    expect(s.masterBars).toHaveLength(4);
  });
});
