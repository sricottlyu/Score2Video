import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { performanceEvents } from '@core/audio/performancePlan';
import { SynthEngine } from '@core/audio/synthEngine';
import { analyzeSound, SAMPLE_RATE } from '@core/alignment/features';
import { scoreGuide } from '@core/alignment/guide';
import { matchBars } from '@core/alignment/match';
import { loadAndPrepareAlphaTex } from '@core/score/scoreLoader';
import { TempoMap } from '@core/tempo/tempoMap';
import { DEMO_ROCK_SCORE_TEX } from '../../src/renderer/src/sample/demoRockScore';

// 在内存中合成已知时刻的多轨演奏。对轨只获得原谱，演奏速度、音色和各轨起音都有改动。
it('变速演奏中分辨首尾增删、中间停顿、重复和连续漏奏', async () => {
  const score = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX);
  const { measures, tracks } = score;
  const bars = scoreGuide(score, new TempoMap({ measures, keyframes: score.initialKeyframes }));
  const live = new TempoMap({ measures, keyframes: [122, 129, 137, 141, 144, 138, 132, 124, 116, 103].map((bpm, i) => ({
    id: 'k' + i, beat: i * 4, leftBpm: bpm, rightBpm: bpm
  })) });
  const rate = 48000, lead = 1.137;
  const synth = new SynthEngine(rate);
  await synth.load('a', Uint8Array.from(readFileSync('node_modules/@coderline/alphatab/dist/soundfont/sonivox.sf2')).buffer);
  const events = performanceEvents(score, live).map(e => {
    const delay = lead + [.011, -.006, 0][e.track];
    return e.type === 'note' ? { ...e, time: e.time + delay, end: e.end + delay } : { ...e, time: e.time + delay };
  });
  const routes = tracks.flatMap(({ index, program, bank }) => program === null ? [] : [{
    track: index, program: index === 0 ? 26 : program, bank, gain: index === 2 ? .55 : 1,
    manual: false, font: { id: 'a', name: 'demo' }
  }]);
  const end = live.getScoreEndTimeSec() + lead + .7;
  const data = new Float32Array(Math.ceil(end * rate)), right = new Float32Array(128);
  synth.play({ events, routes, clicks: [], end, countGain: 1, songGain: 1 });
  for (let i = 0; i + 128 <= data.length; i += 128) synth.render(i / rate, data.subarray(i, i + 128), right);
  synth.stop();

  const at = (bar: number) => Math.round(rate * (lead + live.beatToTimeSec(bar * 4)));
  const silence = (sec: number) => new Float32Array(Math.round(rate * sec));
  function match(...parts: Float32Array[]) {
    const audio = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    let pos = 0;
    for (const p of parts) { audio.set(p, pos); pos += p.length; }
    const mono = Float32Array.from({ length: Math.floor(audio.length * SAMPLE_RATE / rate) },
      (_, i) => audio[i * (rate / SAMPLE_RATE)]);
    return matchBars(analyzeSound(mono, () => {}), { bars, startSec: 0, endSec: mono.length / SAMPLE_RATE, pins: {} });
  }
  const missing = (m: ReturnType<typeof match>) => m.flatMap((row, i) => row.missing ? [i + 1] : []);
  expect(missing(match(silence(lead), data.slice(at(1))))).toEqual([1]);
  const extra = data.slice(at(6), at(7));
  const intro = match(silence(lead), extra, data.slice(at(0)));
  expect(Math.abs(intro[0].start - lead - extra.length / rate)).toBeLessThan(.06);
  const before = data.slice(0, at(4)), after = data.slice(at(4));
  const pause = match(before, silence(4.37), after)[4];
  expect(Math.abs(pause.gap - 4.37)).toBeLessThan(.1);
  expect(pause.repeatFrom).toBeUndefined();
  expect(match(before, data.slice(at(3), at(4)), after)[4].repeatFrom).toBe(3);
  expect(missing(match(before, data.slice(at(6))))).toEqual([5, 6]);
  expect(missing(match(data.slice(0, at(6))))).toEqual([7, 8, 9]);
  const outro = match(data.slice(0, at(9)), data.slice(at(3), at(4)));
  for (const [i, row] of outro.entries()) expect(Math.abs(row.start - at(i) / rate)).toBeLessThan(.06);
}, 15000);
