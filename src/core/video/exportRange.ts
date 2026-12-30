import type { ProjectTiming } from '../project/projectTiming';

export type ExportRange =
  | { kind: 'all' }
  | { kind: 'time'; start: number; end: number }
  | { kind: 'bars'; from: number; to: number };

export type ExportSelection = Exclude<ExportRange, { kind: 'all' }>;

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

// 小节线按演奏顺序从零编号。停留归入恢复拍以前，末尾的停留也计入最后一节。
function barline({ tempoEngine: tempo, scoreEndTimeSec }: ProjectTiming, index: number) {
  return index === tempo.measureCount ? scoreEndTimeSec : tempo.beatToTimeSec(tempo.getBarStartBeat(index));
}

// 编辑速度、录音或演奏顺序后，原选段可能失效。标尺提示用户修正，导出时严格拒绝。
export function rangeBounds(range: ExportRange, timing: ProjectTiming) {
  const { renderStartSec, renderEndSec, tempoEngine: tempo } = timing;
  if (range.kind === 'all') return { start: renderStartSec, end: renderEndSec };
  if (range.kind === 'time') {
    const { start, end } = range;
    return Number.isFinite(start) && Number.isFinite(end) && start >= renderStartSec && end <= renderEndSec && end > start
      ? { start, end } : null;
  }
  const { from, to } = range;
  return range.kind === 'bars' && Number.isInteger(from) && Number.isInteger(to) &&
    from >= 1 && from <= to && to <= tempo.measureCount
    ? { start: barline(timing, from - 1), end: barline(timing, to) } : null;
}

export function resolveRange(range: ExportRange, timing: ProjectTiming) {
  const bounds = rangeBounds(range, timing);
  if (bounds) return bounds;
  throw new Error(range.kind === 'time' ? '请在当前工程范围内设置入点和出点，出点要晚于入点。'
    : '请按当前演奏顺序选择有效的小节范围。');
}

// 按恢复后的秒数二分查找。直接反查拍位会把停留中的任意时刻都归入下一节。
function barIndex(timing: ProjectTiming, seconds: number) {
  let left = 0, right = timing.tempoEngine.measureCount;
  while (right - left > 1) {
    const mid = Math.floor((left + right) / 2);
    if (barline(timing, mid) <= seconds) left = mid;
    else right = mid;
  }
  return left;
}

export function switchRange(range: ExportRange, kind: ExportRange['kind'], timing: ProjectTiming): ExportRange {
  if (kind === 'all' || !timing.tempoEngine.measureCount) return { kind: 'all' };
  const { start, end } = rangeBounds(range, timing) ?? resolveRange({ kind: 'all' }, timing);
  if (kind === 'time') return { kind, start, end };
  // 时间区间含入点、不含出点。纯预备拍和纯余韵选段分别取最近的首节与末节。
  const from = barIndex(timing, start) + 1;
  const last = barIndex(timing, end);
  const to = end > barline(timing, last) ? last + 1 : last;
  return { kind, from, to: Math.max(from, to) };
}

export function moveRangeEdge(
  range: ExportSelection, edge: 'start' | 'end', seconds: number, timing: ProjectTiming
): ExportSelection {
  if (range.kind === 'time') {
    // 拖动按一毫秒限距，但数字输入已有更短选段时，向内拖不能反向扩展它。
    const gap = Math.min(.001, range.end - range.start);
    return edge === 'start'
      ? { ...range, start: Math.max(timing.renderStartSec, Math.min(seconds, range.end - gap)) }
      : { ...range, end: Math.min(timing.renderEndSec, Math.max(seconds, range.start + gap)) };
  }
  const index = barIndex(timing, seconds);
  const midpoint = (barline(timing, index) + barline(timing, index + 1)) / 2;
  const line = seconds < midpoint ? index : index + 1;
  return edge === 'start'
    ? { ...range, from: Math.min(range.to, line + 1) }
    : { ...range, to: Math.max(range.from, line) };
}
