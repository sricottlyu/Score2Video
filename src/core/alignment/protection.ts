import { floorIndex } from '../floorIndex';
import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { TempoMap } from '../tempo/tempoMap';
import type { AnalysisRange } from './proposal';

interface ProtectedFrame { id: string; beat: number; time: number }

// 保护的是工程里的绝对秒数。右接缝取停留开始，内部关键帧取恢复走谱的时刻。
export class TimeProtection {
  private constructor(readonly end: number | undefined, private readonly frames: ProtectedFrame[]) {}

  static capture(map: TempoMap, range: AnalysisRange) {
    const frames = range.protect ? map.getKeyframes().map(({ id, beat }) =>
      ({ id, beat, time: map.beatToTimeSec(beat) })) : [];
    const end = range.protect || range.to < map.measureCount
      ? map.beatToTimeSec(map.getBarStartBeat(range.to), 'start') : undefined;
    return new TimeProtection(end, frames);
  }

  // 与 TempoMap.hasKeyframeAt 采用同一拍位精度，不能用格式化后的字符串比较拍位。
  at(beat: number) {
    const frame = this.frames[floorIndex(this.frames, beat + 1e-8, k => k.beat)];
    if (frame && Math.abs(frame.beat - beat) < 1e-8) return frame.time;
  }

  // 删节后按原关键帧身份搬运保护点。新建的裁切接缝不能冒充原有锁定。
  afterSkip(snapshot: EditableProjectSnapshot) {
    if (!this.frames.length) return this;
    const times = new Map(this.frames.map(f => [f.id, f.time]));
    const frames: ProtectedFrame[] = [];
    for (const { id, beat } of snapshot.keyframes) {
      const time = times.get(id);
      if (time !== undefined) frames.push({ id, beat, time });
    }
    return new TimeProtection(this.end, frames);
  }
}
