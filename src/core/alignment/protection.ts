import { floorIndex } from '../floorIndex';
import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { TempoMap } from '../tempo/tempoMap';
import { analysisScope, type AnalysisRange } from './scope';

interface ProtectedFrame { id: string; beat: number; time: number }

// 保护的是工程里的绝对秒数。右接缝取停留开始，内部关键帧取恢复走谱的时刻。
export class TimeProtection {
  private constructor(readonly end: number | undefined, private readonly frames: ProtectedFrame[],
    readonly opening?: number) {}

  static capture(map: TempoMap, range: AnalysisRange, firstBar = 0) {
    const frames = range.protect ? map.getKeyframes().map(({ id, beat }) =>
      ({ id, beat, time: map.beatToTimeSec(beat) })) : [];
    const end = analysisScope(range, map.measureCount).fixedEnd
      ? map.beatToTimeSec(map.getBarStartBeat(range.to), 'start') : undefined;
    const opening = firstBar > 0 ? map.beatToTimeSec(map.getBarStartBeat(firstBar)) : undefined;
    return new TimeProtection(end, frames, opening);
  }

  // 截取后第一小节的拍位回到零，时刻仍以截取前的工程为准。已存在的开头停留只算一次。
  startTime(map: TempoMap, beat: number) {
    const shift = this.opening === undefined ? 0 : this.opening - map.beatToTimeSec(0);
    return map.beatToTimeSec(beat) + shift;
  }

  // 与 TempoMap.hasKeyframeAt 采用同一拍位精度，不能用格式化后的字符串比较拍位。
  at(beat: number) {
    const frame = this.frames[floorIndex(this.frames, beat + 1e-8, k => k.beat)];
    if (frame && Math.abs(frame.beat - beat) < 1e-8) return frame.time;
  }

  // 按原关键帧的身份搬运保护点。新裁切的接缝和再演的副本不属于原有锁定。
  afterOrder(snapshot: EditableProjectSnapshot) {
    if (!this.frames.length) return this;
    const times = new Map(this.frames.map(f => [f.id, f.time]));
    const frames: ProtectedFrame[] = [];
    for (const { id, beat } of snapshot.keyframes) {
      const time = times.get(id);
      if (time !== undefined) frames.push({ id, beat, time });
    }
    return new TimeProtection(this.end, frames, this.opening);
  }
}
