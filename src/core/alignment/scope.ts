import type { EditableProjectSnapshot } from '../project/s2vProjectFile';

// 整首演奏中的左闭右开范围。录音摆放只改变已识别结果的工程时间，不参与音频搜索。
export interface AnalysisRange {
  from: number;
  to: number;
  protect: boolean;
}

export type RecordingPlacement = 'keep' | 'zero';

export function validAnalysisRange({ from, to }: AnalysisRange, count: number) {
  return Number.isInteger(from) && Number.isInteger(to) && from >= 0 && from < to && to <= count;
}

export function analysisScope(range: AnalysisRange, count: number) {
  const local = range.from > 0 || range.to < count;
  return {
    local,
    fixedStart: range.from > 0 || range.protect,
    fixedEnd: range.to < count || range.protect,
    canMoveRecording: !local && !range.protect
  };
}

// 新录音沿用从零开始的习惯。工程已摆过录音或安排过开头停留时，优先保留位置。
export function initialPlacement(snapshot: EditableProjectSnapshot): RecordingPlacement {
  return snapshot.externalAudio?.offsetSec || snapshot.holds?.[0]?.beat === 0 ? 'keep' : 'zero';
}
