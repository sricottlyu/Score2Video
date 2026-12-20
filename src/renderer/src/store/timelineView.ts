import { timelineMinTime, timeToTimelineX } from '@core/timeline/magneticSnap';
import type { ProjectStoreState } from './projectStore';

export function centeredTimelineStart(state: ProjectStoreState, time: number): number {
  const min = timelineMinTime(state.renderStartSec, state.snapshot.externalAudio?.offsetSec);
  return Math.max(min, time - state.timelineWidthPx / (2 * state.timelinePxPerSec));
}

// 仅在目标贴边或离屏时平移视野，保留当前缩放，方便比较微调前后的位置。
export function revealTimelineTime(state: ProjectStoreState, time: number): number {
  const { timelineViewStartSec: start, timelinePxPerSec: scale, timelineWidthPx: width } = state;
  const x = timeToTimelineX(time, start, scale);
  return x >= 24 && x <= width - 24 ? start : centeredTimelineStart(state, time);
}
