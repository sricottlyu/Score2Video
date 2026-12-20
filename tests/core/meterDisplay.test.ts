import { expect, it } from 'vitest';
import { defaultSound, countInQuarters } from '@core/audio/mixSettings';
import { clickPlan } from '@core/audio/performancePlan';
import { meterDisplay } from '@core/audio/meterDisplay';
import { TempoMap } from '@core/tempo/tempoMap';

const measure = { numerator: 6, denominator: 8, durationBeats: 3,
  startBeat: 0, measureIndex: 0, originalBarNumber: 1, isPickup: false };
const s = {
  countInEnabled: true, countInBars: 1,
  sound: { ...defaultSound(), songMode: 'both' as const, grouped: true, countPulses: 8 },
  measures: [measure, { ...measure, numerator: 3, denominator: 4 }]
};
const tempo = new TempoMap({ measures: s.measures, keyframes: [
  { id:'a',beat:0,rightBpm:120 }, { id:'b',beat:6,leftBpm:190 }
] });

it('预备从首拍分组，拍灯与变速曲中每一下敲击同步，谱外不闪灯', () => {
  const clicks = clickPlan(s,tempo);
  expect(clicks.map(c => c.strong)).toEqual([true,false,true,true,false,true,false,false]);
  const lights = clicks.map(c => meterDisplay(tempo, s, c.time + 1e-6)!);
  expect(lights.map(l => l.activeBeatIdx)).toEqual([0,1,0,0,1,0,1,2]);
  expect(lights.map(l => l.totalBeats)).toEqual([2,2,2,2,2,3,3,3]);
  expect(meterDisplay(tempo, s, -2.001)).toBeNull();
  expect(meterDisplay(tempo, s, tempo.getScoreEndTimeSec())).toBeNull();
  expect(meterDisplay(tempo, { ...s, sound: { ...s.sound, songMode: 'audio' } }, 0)).toBeNull();
});

it('单个八分音符预备时长小于一个四分音符，不向上取整', () => {
  const short = { ...s, sound: { ...s.sound, countPulses: 1 } };
  const start = tempo.computeCountInWindow(1, countInQuarters(short)).preStartSec;
  expect(start).toBe(-0.25);
  expect(meterDisplay(tempo,short,start)?.activeBeatIdx).toBe(0);
  expect(meterDisplay(tempo,short,start-0.001)).toBeNull();
});
