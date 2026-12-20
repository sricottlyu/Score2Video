import { floorIndex } from '../floorIndex';

export interface MeasureTimingInfo {
  measureIndex: number;
  originalBarNumber: number;
  startBeat: number;
  durationBeats: number;
  numerator: number;
  denominator: number;
  isPickup: boolean;
  actualBeats?: number;
}

// 内部拍数始终按四分音符计，拍号分母决定指示灯与吸附刻度之间的距离。
export function pulseLength(denominator: number) {
  return 4 / denominator;
}

// 属性栏中的“+ 0 拍”就是小节线，拍的单位与谱面拍号一致。
export function pulseOffset(m: MeasureTimingInfo, beat: number) {
  return (beat - m.startBeat) / pulseLength(m.denominator);
}

export function beatAtOffset(m: MeasureTimingInfo, offset: number): number | null {
  const beats = offset * pulseLength(m.denominator);
  return Number.isFinite(beats) && beats >= 0 && beats <= m.durationBeats ? m.startBeat + beats : null;
}

export function measureIndexAt(measures: readonly MeasureTimingInfo[], beat: number) {
  return floorIndex(measures, beat + 1e-8, m => m.startBeat);
}

export function pulseCount(m: MeasureTimingInfo) {
  return Math.max(1, Math.ceil(m.durationBeats / pulseLength(m.denominator) - 1e-8));
}

// 改过拍号后，原谱中音符的小节内位置仍按原比例映射。
export function mapWrittenOffset(offset: number, writtenBeats: number, measure: MeasureTimingInfo) {
  const ratio = writtenBeats > 0 ? Math.min(1, Math.max(0, offset / writtenBeats)) : 0;
  return ratio * measure.durationBeats;
}
