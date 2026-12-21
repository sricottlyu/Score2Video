import { useCallback, useEffect, useRef, useState, type RefObject,
  type DragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { roundToMs, snapTimelineTime, timelineXToTime, timeToTimelineX,
  type SnapCandidateKind, type TimelineBarlineTick } from '@core/timeline/magneticSnap';
import { hitTempo, type Handle } from './tempoLane';
import { timelineHandleTarget } from '@core/tempo/curveEditing';
import { RULER_HEIGHT, type CachedTimelineLayout, type AudioDropPreviewState } from './timelineCanvas';
import type { Alignment, PointerSpeedEdit, SpeedSide } from '@core/tempo/tempoSegment';
import { useProjectStore } from '@renderer/store/projectStore';
import { alignmentAt, pointerSpeedEdit, segmentAtSide } from '@renderer/store/tempoSelection';

type ActiveDragState =
  | { kind: 'playhead' }
  | { kind: 'keyframeBpm'; id: string; side: SpeedSide; edit: PointerSpeedEdit; toggle: boolean;
      startY: number; startBpm: number; scale: number; moved: boolean }
  | { kind: 'bezierHandle'; handle: Handle; startX: number; startY: number }
  | { kind: 'barline'; bar: TimelineBarlineTick; startX: number; scale: number; moved: boolean; options: Alignment }
  | { kind: 'audioMove'; anchorPointerTimeSec: number; initialOffsetSec: number }
  | { kind: 'audioTrimStart' }
  | { kind: 'audioTrimEnd' };

type ContextPopoverState =
  | { kind: 'keyframe'; id: string }
  | {
      kind: 'barline';
      x: number;
      y: number;
      measureIndex: number;
      originalBarNumber: number;
      valueStr: string;
    }
  | {
      kind: 'audioOffset';
      x: number;
      y: number;
      valueStr: string;
    };

function safeCapturePointer(el: HTMLCanvasElement, pointerId: number): void {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // 忽略非实机指针或合成事件捕获异常
  }
}

function safeReleasePointer(el: HTMLCanvasElement, pointerId: number): void {
  try {
    if (el.hasPointerCapture(pointerId)) {
      el.releasePointerCapture(pointerId);
    }
  } catch {
    // 忽略指针释放异常
  }
}

function nearestBarline(layout: CachedTimelineLayout, x: number) {
  let nearest: TimelineBarlineTick | null = null;
  let distance = 9;
  for (const bar of layout.grid.barlines) {
    const d = Math.abs(bar.x - x);
    if (d <= distance) {
      distance = d;
      nearest = bar;
    }
  }
  return nearest;
}
export function useTimelineGestures(
  layoutRef: RefObject<CachedTimelineLayout | null>, canvasRef: RefObject<HTMLCanvasElement | null>
) {
  const { importDroppedFile, seekToTimeSec, setSelectedKeyframeId, beginInteractiveEdit,
    commitInteractiveEdit, insertKeyframe, editSpeed, updateKeyframeTransition, alignBarline,
    cancelInteractiveEdit, setExternalAudioOffsetSec, setExternalAudioTrim } = useProjectStore.getState();
  const snapEnabled = useProjectStore(s => s.snapEnabled);
  const scoreBundle = useProjectStore(s => s.scoreBundle);
  const snapshot = useProjectStore(s => s.snapshot);
  const activeTool = useProjectStore(s => s.activeTool);
  const selectedSide = useProjectStore(s => s.selectedSide);
  const selectedKeyframeId = useProjectStore(s => s.selectedKeyframeId);
  const tempoEngine = useProjectStore(s => s.tempoEngine);
  const { keyframes, externalAudio, initialBpm } = snapshot;
  const canEditTempo = Boolean(scoreBundle) && initialBpm !== null;
  const [dragBpmRange, setDragBpmRange] = useState<{ min: number; max: number } | null>(null);
  const [hoverBarline, setHoverBarline] = useState<TimelineBarlineTick | null>(null);
  const [snapGuide, setSnapGuide] = useState<{ x: number; kind: SnapCandidateKind } | null>(null);
  const [audioDropPreview, setAudioDropPreview] = useState<AudioDropPreviewState | null>(null);
  const [contextPopover, setContextPopover] = useState<ContextPopoverState | null>(null);
  const dragRef = useRef<ActiveDragState | null>(null);
  const cancelDrag = useCallback(() => {
    dragRef.current = null;
    setDragBpmRange(null);
    setSnapGuide(null);
    setHoverBarline(null);
    setContextPopover(null);
    cancelInteractiveEdit();
  }, [cancelInteractiveEdit]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancelDrag();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cancelDrag]);
  useEffect(() => {
    if (dragRef.current) cancelDrag();
    if (canvasRef.current) canvasRef.current.style.cursor = 'default';
    setHoverBarline(null);
    setContextPopover(null);
  }, [activeTool, scoreBundle, cancelDrag]);
  function barlineOptions(beat: number) {
    const state = useProjectStore.getState();
    return alignmentAt(state.snapshot.keyframes, state.selectedKeyframeId, state.alignment, beat).options;
  }

  function snap(layout: CachedTimelineLayout, time: number, altPressed: boolean, guide = false) {
    const result = snapTimelineTime({
      rawTimeSec: time, pxPerSec: layout.pxPerSec, snapEnabled, altPressed,
      barlines: layout.grid.barlines, beatTicks: layout.grid.beatTicks
    });
    if (guide) setSnapGuide(result.snappedKind
      ? { x: timeToTimelineX(result.timeSec, layout.viewStartSec, layout.pxPerSec), kind: result.snappedKind }
      : null);
    return result;
  }

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!scoreBundle || !layoutRef.current) return;
    if (e.button !== 0 || dragRef.current) return;

    setContextPopover(null);
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const layout = layoutRef.current;
    const rawTime = timelineXToTime(x, layout.viewStartSec, layout.pxPerSec);

    if (activeTool === 'barline' && canEditTempo) {
      const bar = nearestBarline(layout, x);
      if (bar) {
        if (bar.measureIndex === 0) {
          setSelectedKeyframeId(keyframes[0]?.id ?? null);
          return;
        }
        safeCapturePointer(e.currentTarget, e.pointerId);
        beginInteractiveEdit();
        setHoverBarline(bar);
        dragRef.current = {
          kind: 'barline', bar, startX: e.clientX, scale: layout.pxPerSec, moved: false, options: barlineOptions(bar.beat)
        };
        return;
      }

      if (y <= RULER_HEIGHT) {
        safeCapturePointer(e.currentTarget, e.pointerId);
        dragRef.current = { kind: 'playhead' };
        seekToTimeSec(roundToMs(rawTime));
      }
      return;
    }

    if (y <= RULER_HEIGHT) {
      safeCapturePointer(e.currentTarget, e.pointerId);
      dragRef.current = { kind: 'playhead' };
      const snapped = snap(layout, rawTime, e.altKey);
      seekToTimeSec(snapped.timeSec);
      return;
    }

    if (y < layout.audioTop && canEditTempo) {
      const hit = hitTempo(layout.lane, x, y);
      if (hit?.kind === 'marker') {
        const { id } = hit.marker;
        // 同时命中时优先拖当前侧。等时调速从起点换到终点时，优先命中同段的左三角。
        let side = hit.marker.side;
        if (hit.overlap) {
          if (selectedKeyframeId === id) side = selectedSide;
          else if (useProjectStore.getState().durationMode &&
            segmentAtSide(keyframes, selectedKeyframeId, selectedSide).b?.id === id) side = 'left';
        }
        const marker = layout.lane.markers.find(m => m.id === id && m.side === side)!;
        const frame = keyframes.find(k => k.id === id)!;
        const toggle = selectedKeyframeId === id && selectedSide === side &&
          frame.leftBpm !== undefined && frame.rightBpm !== undefined;
        safeCapturePointer(e.currentTarget, e.pointerId);
        beginInteractiveEdit();
        setSelectedKeyframeId(id, side);
        setDragBpmRange(layout.axis);
        dragRef.current = {
          kind: 'keyframeBpm', id, side, toggle, startY: e.clientY, startBpm: marker.bpm,
          scale: layout.axis.perPixel,
          edit: pointerSpeedEdit(marker.uniform, useProjectStore.getState()), moved: false
        };
        return;
      }
      if (hit?.kind === 'handle') {
        safeCapturePointer(e.currentTarget, e.pointerId);
        beginInteractiveEdit();
        setDragBpmRange(layout.axis);
        dragRef.current = { kind: 'bezierHandle', handle: hit.handle, startX: e.clientX, startY: e.clientY };
        return;
      }
      if (hit?.kind === 'curve') {
        setSelectedKeyframeId(hit.id, 'right');
        return;
      }

      setSelectedKeyframeId(null);
      safeCapturePointer(e.currentTarget, e.pointerId);
      dragRef.current = { kind: 'playhead' };
      seekToTimeSec(roundToMs(rawTime));
      return;
    }

    if (layout.showAudioLane && externalAudio && y >= layout.audioTop) {
      if (externalAudio.keepPreZeroAudio) {
        const startTrimX = timeToTimelineX(externalAudio.clipStartSec, layout.viewStartSec, layout.pxPerSec);
        if (Math.abs(x - startTrimX) <= 9) {
          safeCapturePointer(e.currentTarget, e.pointerId);
          beginInteractiveEdit();
          dragRef.current = { kind: 'audioTrimStart' };
          return;
        }
      }

      const endTrimX = timeToTimelineX(externalAudio.clipEndSec, layout.viewStartSec, layout.pxPerSec);
      if (Math.abs(x - endTrimX) <= 9) {
        safeCapturePointer(e.currentTarget, e.pointerId);
        beginInteractiveEdit();
        dragRef.current = { kind: 'audioTrimEnd' };
        return;
      }

      const clipLeftX = timeToTimelineX(externalAudio.offsetSec, layout.viewStartSec, layout.pxPerSec);
      const clipRightX = timeToTimelineX(
        externalAudio.offsetSec + externalAudio.durationSec,
        layout.viewStartSec,
        layout.pxPerSec
      );
      if (x >= clipLeftX - 4 && x <= clipRightX + 4) {
        safeCapturePointer(e.currentTarget, e.pointerId);
        beginInteractiveEdit();
        dragRef.current = {
          kind: 'audioMove',
          anchorPointerTimeSec: rawTime,
          initialOffsetSec: externalAudio.offsetSec
        };
      }
    }
  };

  const handleCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const layout = layoutRef.current;
    if (!layout) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const drag = dragRef.current;

    if (!drag) {
      if (activeTool === 'barline' && canEditTempo) {
        const bar = nearestBarline(layout, x);
        setHoverBarline(bar);
        e.currentTarget.style.cursor = bar?.measureIndex ? 'ew-resize' : 'default';
      } else {
        if (hoverBarline) setHoverBarline(null);
        const hit = y > RULER_HEIGHT && y < layout.audioTop && hitTempo(layout.lane, x, y);
        e.currentTarget.style.cursor = !hit ? 'default' : hit.kind === 'marker' ? 'ns-resize' :
          hit.kind === 'handle' ? 'grab' : 'pointer';
      }
      return;
    }

    const rawTime = timelineXToTime(x, layout.viewStartSec, layout.pxPerSec);

    if (drag.kind === 'playhead') {
      seekToTimeSec(snap(layout, rawTime, e.altKey, true).timeSec);
      return;
    }

    if (drag.kind === 'keyframeBpm') {
      const dy = drag.startY - e.clientY;
      if (!drag.moved && Math.abs(dy) < 3) return;
      drag.moved = true;
      const bpm = drag.startBpm + dy * drag.scale * (e.shiftKey ? 0.25 : 1);
      editSpeed(drag.id, drag.side, drag.edit, dy === 0 ? drag.startBpm : Math.round(bpm * 10) / 10, false);
      return;
    }

    if (drag.kind === 'bezierHandle') {
      const { point, cp, width, height, id, fixed } = drag.handle;
      const dx = drag.handle.movingDelta(e.clientX - drag.startX) / width;
      const dy = Math.abs(height) > 1 ? (e.clientY - drag.startY) / height : 0;
      updateKeyframeTransition(id, 'customBezier', timelineHandleTarget(cp, point, dx, dy, fixed), false);
      return;
    }

    if (drag.kind === 'barline') {
      const dx = e.clientX - drag.startX;
      if (!drag.moved && Math.abs(dx) < 3) return;
      drag.moved = true;
      setHoverBarline(null);
      alignBarline(drag.bar.measureIndex, drag.bar.timeSec + dx / drag.scale, drag.options, false);
      return;
    }

    if (!externalAudio) return;
    const raw = drag.kind === 'audioMove'
      ? drag.initialOffsetSec + (rawTime - drag.anchorPointerTimeSec) : rawTime;
    const { timeSec } = snap(layout, raw, e.altKey, true);
    if (drag.kind === 'audioMove') setExternalAudioOffsetSec(timeSec, false);
    if (drag.kind === 'audioTrimStart') setExternalAudioTrim(timeSec, externalAudio.clipEndSec, false);
    if (drag.kind === 'audioTrimEnd') setExternalAudioTrim(externalAudio.clipStartSec, timeSec, false);
  };

  const handleCanvasPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    safeReleasePointer(e.currentTarget, e.pointerId);
    setDragBpmRange(null);
    setSnapGuide(null);
    if (drag.kind !== 'playhead') commitInteractiveEdit();
    if (drag.kind === 'barline') {
      setHoverBarline(null);
      if (!drag.moved) insertKeyframe(drag.bar.beat);
    }
    if (drag.kind === 'keyframeBpm' && !drag.moved && drag.toggle) {
      setSelectedKeyframeId(drag.id, drag.side === 'right' ? 'left' : 'right');
    }
  };

  const handleCanvasDoubleClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!canEditTempo || activeTool !== 'pointer' || !layoutRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const layout = layoutRef.current;

    if (y <= RULER_HEIGHT || y >= layout.audioTop) return;

    const rawTime = timelineXToTime(x, layout.viewStartSec, layout.pxPerSec);
    const snapped = snap(layout, rawTime, e.altKey);

    const hit = hitTempo(layout.lane, x, y);
    if (hit && hit.kind !== 'curve') return;
    insertKeyframe(snapped.snappedBeat ?? tempoEngine.timeSecToBeat(snapped.timeSec));
  };

  function editPosition(id: string, side = selectedSide) {
    const index = keyframes.findIndex(k => k.id === id);
    if (index <= 0 || index === keyframes.length - 1 || dragRef.current) return;
    const state = useProjectStore.getState();
    if (state.isPlaying) state.togglePlay();
    setSelectedKeyframeId(id, side);
    setContextPopover({ kind: 'keyframe', id });
  }

  const handleCanvasContextMenu = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (!scoreBundle || !layoutRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const layout = layoutRef.current;

    if (activeTool === 'barline' && canEditTempo) {
      const nearestBar = nearestBarline(layout, x);
      if (!nearestBar?.measureIndex) return;

      const frame = keyframes.find(k => Math.abs(k.beat - nearestBar.beat) < 1e-8);
      setSelectedKeyframeId(frame?.id ?? null, 'left');
      setContextPopover({
        kind: 'barline',
        x: Math.min(layout.width - 230, Math.max(8, x + 8)),
        y: Math.min(layout.height - 110, Math.max(8, y)),
        measureIndex: nearestBar.measureIndex,
        originalBarNumber: nearestBar.originalBarNumber,
        valueStr: nearestBar.timeSec.toFixed(3)
      });
      return;
    }

    if (activeTool === 'pointer' && canEditTempo && y < layout.audioTop) {
      if (y > RULER_HEIGHT) {
        const hit = hitTempo(layout.lane, x, y);
        if (hit?.kind === 'marker') {
          const { id, side } = hit.marker;
          editPosition(id, hit.overlap && id === selectedKeyframeId ? selectedSide : side);
        }
      } else if (y <= 15) {
        const bar = nearestBarline(layout, x);
        const at = bar?.hasKeyframe && keyframes.find(k => Math.abs(k.beat - bar.beat) < 1e-8);
        if (at) editPosition(at.id, at.id === selectedKeyframeId ? selectedSide : 'right');
      }
      return;
    }

    if (activeTool === 'pointer' && layout.showAudioLane && externalAudio && y >= layout.audioTop) {
      setContextPopover({
        kind: 'audioOffset',
        x: Math.min(layout.width - 230, Math.max(8, x + 8)),
        y: Math.min(layout.height - 110, Math.max(8, y - 30)),
        valueStr: externalAudio.offsetSec.toFixed(3)
      });
    }
  };

  function dropPosition(e: DragEvent<HTMLDivElement>) {
    const layout = layoutRef.current;
    if (!layout) return null;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.min(layout.width, Math.max(0, e.clientX - rect.left));
    const raw = timelineXToTime(x, layout.viewStartSec, layout.pxPerSec);
    const { timeSec, snappedKind } = snap(layout, raw, e.altKey);
    return { timeSec, x: timeToTimelineX(timeSec, layout.viewStartSec, layout.pxPerSec), snappedKind };
  }

  function handleTimelineDragOver(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setAudioDropPreview(dropPosition(e));
  }

  const handleTimelineDragLeave = (e: DragEvent<HTMLDivElement>) => {
    const related = e.relatedTarget as Node | null;
    if (related && e.currentTarget.contains(related)) return;
    setAudioDropPreview(null);
  };

  function handleTimelineDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    setAudioDropPreview(null);
    if (file) void importDroppedFile(file, dropPosition(e)?.timeSec ?? audioDropPreview?.timeSec);
  }

  function applyBarlineTime() {
    if (contextPopover?.kind !== 'barline') return;
    const { valueStr, measureIndex } = contextPopover;
    const value = Number(valueStr);
    if (!valueStr.trim() || !Number.isFinite(value)) return;
    alignBarline(measureIndex, value, barlineOptions(tempoEngine.getBarStartBeat(measureIndex)));
    setContextPopover(null);
  }

  return {
    dragRef, dragBpmRange, hoverBarline, snapGuide, audioDropPreview,
    contextPopover, setContextPopover, applyBarlineTime, editPosition,
    dropHandlers: { onDragOver: handleTimelineDragOver, onDragLeave: handleTimelineDragLeave, onDrop: handleTimelineDrop },
    canvasHandlers: {
      onPointerDown: handleCanvasPointerDown, onPointerMove: handleCanvasPointerMove,
      onPointerUp: handleCanvasPointerUp, onPointerCancel: cancelDrag,
      onLostPointerCapture: () => { if (dragRef.current) cancelDrag(); },
      onPointerLeave: () => { if (!dragRef.current) setHoverBarline(null); },
      onDoubleClick: handleCanvasDoubleClick, onContextMenu: handleCanvasContextMenu
    }
  };
}
