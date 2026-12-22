import { floorIndex } from '../floorIndex';

// 谱面位置按四分音符计，停留时长按工程秒计。等待拍只提示节奏，不消耗谱面拍数。
export interface ScoreHold {
  beat: number;
  durationSec: number;
  pulses?: number;
}

export interface HoldWindow extends ScoreHold {
  start: number;
  end: number;
  movingTime: number;
  elapsed: number;
}

export const HOLD_EPS = 1e-8;
// 秒数经拍位或录音偏移往返会有浮点误差。统一在纳秒内视为到达边界，起点包含、终点不包含。
const TIME_EPS = 1e-9;

export function validateHolds(items: unknown, total: number): ScoreHold[] {
  if (!Array.isArray(items)) throw new Error('停留区间数据损坏。');
  let previous = -1;
  return items.map(item => {
    const { beat, durationSec, pulses } = item ?? {};
    if (!Number.isFinite(beat) || beat < 0 || beat > total || beat <= previous + HOLD_EPS ||
        !Number.isFinite(durationSec) || durationSec < .001 || durationSec > 86400 ||
        (pulses !== undefined && (!Number.isInteger(pulses) || pulses < 1 || pulses > 256))) {
      throw new Error('停留位置重复、超出曲谱或时长与拍数无效。');
    }
    previous = beat;
    return pulses === undefined ? { beat, durationSec } : { beat, durationSec, pulses };
  });
}

// 速度引擎只处理走谱时间。这里单独维护按拍与按秒都递增的停留窗口。
export class HoldMap {
  readonly windows: readonly HoldWindow[];
  readonly duration: number;

  constructor(holds: readonly ScoreHold[], timeAt: (beat: number) => number) {
    let elapsed = 0;
    this.windows = holds.map(h => {
      const movingTime = timeAt(h.beat);
      const start = movingTime + elapsed;
      elapsed += h.durationSec;
      return { ...h, movingTime, start, end: movingTime + elapsed, elapsed };
    });
    this.duration = elapsed;
  }

  atBeat(beat: number) {
    const h = this.windows[floorIndex(this.windows, beat + HOLD_EPS, w => w.beat)];
    return h && Math.abs(h.beat - beat) <= HOLD_EPS ? h : undefined;
  }

  offset(beat: number, before = false) {
    const limit = beat + (before ? -HOLD_EPS : HOLD_EPS);
    const h = this.windows[floorIndex(this.windows, limit, w => w.beat)];
    return h && h.beat <= limit ? h.elapsed : 0;
  }

  private lastStarted(time: number) {
    const limit = time + TIME_EPS;
    const h = this.windows[floorIndex(this.windows, limit, w => w.start)];
    return h && h.start <= limit ? h : undefined;
  }

  atTime(time: number) {
    const h = this.lastStarted(time);
    return h && time + TIME_EPS < h.end ? h : undefined;
  }

  movingTime(time: number) {
    const h = this.lastStarted(time);
    if (!h) return time;
    return time < h.end ? h.movingTime : time - h.elapsed;
  }

  // 一个音符可以在停留前结束，也可能跨过停留。后一种在进入等待时松键。
  release(start: number, end: number) {
    const i = floorIndex(this.windows, start, w => w.start);
    const next = this.windows[i]?.start > start ? this.windows[i] : this.windows[i + 1];
    return next ? Math.min(end, next.start) : end;
  }
}
