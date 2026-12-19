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
