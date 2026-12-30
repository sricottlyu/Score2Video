import type { ProjectTiming } from '../project/projectTiming';

export type ExportRange =
  | { kind: 'all' }
  | { kind: 'time'; start: number; end: number }
  | { kind: 'bars'; from: number; to: number };

export function readRange(value: unknown): ExportRange {
  if (value && typeof value === 'object' && 'kind' in value) {
    const range = value as ExportRange;
    if (range.kind === 'time' && Number.isFinite(range.start) && Number.isFinite(range.end)) {
      return { kind: 'time', start: range.start, end: range.end };
    }
    if (range.kind === 'bars' && Number.isSafeInteger(range.from) && Number.isSafeInteger(range.to)) {
      return { kind: 'bars', from: range.from, to: range.to };
    }
  }
  return { kind: 'all' };
}

// 小节号为演奏顺序的一基序号。停留归入恢复拍以前，严格按 [入点, 出点) 取样。
export function resolveRange(range: ExportRange, timing: ProjectTiming) {
  const { renderStartSec, renderEndSec, tempoEngine: tempo, scoreEndTimeSec } = timing;
  if (range.kind === 'all') return { start: renderStartSec, end: renderEndSec };
  if (range.kind === 'time') {
    if (!(range.start >= renderStartSec && range.end <= renderEndSec && range.end > range.start)) {
      throw new Error('请在当前工程范围内设置入点和出点，出点要晚于入点。');
    }
    return { start: range.start, end: range.end };
  }
  const { from, to } = range;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || from > to || to > tempo.measureCount) {
    throw new Error('请按当前演奏顺序选择有效的小节范围。');
  }
  const at = (i: number) => tempo.beatToTimeSec(tempo.getBarStartBeat(i));
  return { start: at(from - 1), end: to === tempo.measureCount ? scoreEndTimeSec : at(to) };
}
