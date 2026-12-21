import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import type { TempoMap } from '../tempo/tempoMap';
import { pulseCount } from '../tempo/measureTiming';
import { countInQuarters, groupSize } from './mixSettings';

type MeterSettings = Pick<EditableProjectSnapshot, 'countInEnabled' | 'countInBars' | 'measures' | 'sound'>;

// 强拍从预备首拍开始计。曲中弱起按实际拍数显示，预备仍使用完整拍号。
export function meterDisplay(tempo: TempoMap, s: MeterSettings, time: number) {
  const mode = time < 0 ? s.sound.countMode : s.sound.songMode;
  if (mode === 'off' || mode === 'audio' || time >= tempo.getScoreEndTimeSec()) return null;
  const p = tempo.positionAtTime(time, s.countInEnabled ? s.countInBars : 0, countInQuarters(s));
  if (!p || (time < 0 && !p.inCountIn)) return null;
  const m = p.measure;
  const hold = tempo.holds.atTime(time);
  if (hold) {
    if (!hold.pulses) return null;
    const i = Math.min(hold.pulses - 1, Math.floor((time - hold.start) * hold.pulses / hold.durationSec));
    return { isPreRoll: false, totalBeats: Math.min(hold.pulses, m.numerator), activeBeatIdx: i % m.numerator };
  }
  const size = groupSize(m.numerator, m.denominator, s.sound.grouped);
  return {
    isPreRoll: p.inCountIn,
    totalBeats: Math.ceil((p.inCountIn ? m.numerator : pulseCount(m)) / size),
    activeBeatIdx: Math.floor(p.pulseIndex / size)
  };
}
