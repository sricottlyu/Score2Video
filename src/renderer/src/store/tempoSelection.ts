import { isUniform, type Alignment, type DurationMode, type PointerSpeedEdit, type SpeedEdit, type SpeedSide, type TempoKeyframe } from '@core/tempo/tempoSegment';

// 这里保存的是操作偏好。实际使用时，变速段会把段操作降为点操作。
export interface TempoSelection {
  selectedKeyframeId: string | null;
  selectedSide: SpeedSide;
  speedEdit: SpeedEdit;
  durationMode: DurationMode | null;
  alignment: Alignment;
}

export const emptySelection: TempoSelection = {
  selectedKeyframeId: null,
  selectedSide: 'right',
  speedEdit: 'span',
  durationMode: null,
  alignment: { left: 'span', right: 'span' }
};

export function segmentAtSide(frames: TempoKeyframe[], id: string | null, side: SpeedSide) {
  const index = frames.findIndex(k => k.id === id);
  const start = side === 'right' ? index : index - 1;
  return { index, selected: frames[index], a: frames[start], b: frames[start + 1] };
}

// V 的目标是一侧，W 的目标是整条小节线。等时开关只在同一对端点之间保留。
export function selectTempoSide(
  prev: TempoSelection & { snapshot: { keyframes: TempoKeyframe[] } },
  id: string | null, side: SpeedSide, frames = prev.snapshot.keyframes
): TempoSelection {
  if (!id) return emptySelection;
  const sameFrame = id === prev.selectedKeyframeId;
  let durationMode: DurationMode | null = null;
  if (prev.durationMode) {
    const old = segmentAtSide(prev.snapshot.keyframes, prev.selectedKeyframeId, prev.selectedSide);
    const next = segmentAtSide(frames, id, side);
    if (next.a && next.b && old.a?.id === next.a.id && old.b?.id === next.b.id) {
      durationMode = isUniform(next.a, next.b) || next.a.curveToNext?.legacyBeat ? 'balanced' : prev.durationMode;
    }
  }
  return {
    selectedKeyframeId: id,
    selectedSide: side,
    durationMode,
    speedEdit: sameFrame && side === prev.selectedSide ? prev.speedEdit : emptySelection.speedEdit,
    alignment: sameFrame || !prev.selectedKeyframeId ? prev.alignment : emptySelection.alignment
  };
}

export function speedEditFor(uniform: boolean, preference: SpeedEdit): SpeedEdit {
  return uniform ? preference : 'point';
}

export function pointerSpeedEdit(uniform: boolean, selection: Pick<TempoSelection, 'speedEdit' | 'durationMode'>): PointerSpeedEdit {
  return selection.durationMode ?? speedEditFor(uniform, selection.speedEdit);
}

// 未加点的小节线左右共用所在段。悬停只预览目标的选项，不修改当前选择。
export function alignmentAt(
  frames: TempoKeyframe[], selectedId: string | null, preference: Alignment, beat?: number
) {
  const target = beat ?? frames.find(k => k.id === selectedId)?.beat;
  const i = target === undefined ? -1 : frames.findIndex(k => k.beat >= target - 1e-8);
  const at = i >= 0 && Math.abs(frames[i].beat - target!) < 1e-8 ? frames[i] : undefined;
  const next = at ? i + 1 : i;
  const leftUniform = i <= 0 || isUniform(frames[i - 1], frames[i]);
  const rightUniform = next <= 0 || next >= frames.length || isUniform(frames[next - 1], frames[next]);
  const choices = !selectedId || selectedId === at?.id ? preference : emptySelection.alignment;
  const options: Alignment = {
    left: speedEditFor(leftUniform, choices.left),
    right: choices.right === 'keep' ? 'keep' : speedEditFor(rightUniform, choices.right)
  };
  return { target, at, leftUniform, rightUniform, hasRight: next < frames.length, choices, options };
}
