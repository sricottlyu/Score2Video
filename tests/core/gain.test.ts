import { expect, it } from 'vitest';
import { clampAudioGainDb, dbToLinearGain } from '@core/audio/gain';

it('增益保留一位小数，超界时截断，非有限值回到零分贝', () => {
  expect(clampAudioGainDb(30)).toBe(12);
  expect(clampAudioGainDb(-40)).toBe(-24);
  expect(clampAudioGainDb(-2.34)).toBe(-2.3);
  expect(clampAudioGainDb(NaN)).toBe(0);
  expect(clampAudioGainDb(Infinity)).toBe(0);
});

it('实际播放和波形按限幅后的分贝换算振幅', () => {
  expect(dbToLinearGain(0)).toBe(1);
  expect(dbToLinearGain(-6)).toBeCloseTo(0.501187, 6);
  expect(dbToLinearGain(15)).toBeCloseTo(10 ** (12 / 20), 6);
});
