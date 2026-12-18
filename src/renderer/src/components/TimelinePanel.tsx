import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent
} from 'react';
import { Play } from 'lucide-react';
import { sampleWaveformColumns } from '@core/audio/waveformPeaks';
import { dbToLinearGain } from '@core/project/s2vProjectFile';
import {
  DEFAULT_PX_PER_SEC,
  buildVisibleTimelineGrid,
  clampTimelineZoom,
  roundToMs,
  snapTimelineTime,
  timeToTimelineX,
  timelineXToTime,
  zoomTimelineAroundX,
  type SnapCandidateKind,
  type TimelineBarlineTick,
  type VisibleTimelineGrid
} from '@core/timeline/magneticSnap';
import { drawTempoLane, hitTempo, type Handle, type TempoLane } from './tempoLane';
import type { Alignment, SpeedEdit, SpeedSide } from '@core/tempo/tempoSegment';
import { AlignmentBar, KeyframePopoverBar } from '@renderer/components/KeyframePopoverBar';
import { TimelineToolbar } from '@renderer/components/TimelineToolbar';
import { useProjectStore } from '@renderer/store/projectStore';

const RULER_HEIGHT = 38;
const AUDIO_EXTENSIONS = ['wav', 'mp3', 'flac', 'ogg', 'aac', 'm4a'];

interface CachedTimelineLayout {
  width: number;
  height: number;
  viewStartSec: number;
  viewEndSec: number;
  pxPerSec: number;
  grid: VisibleTimelineGrid;
  minDisplayBpm: number;
  maxDisplayBpm: number;
  tempoTop: number;
  tempoHeight: number;
  audioTop: number;
  audioHeight: number;
  showAudioLane: boolean;
}

type ActiveDragState =
  | { kind: 'playhead' }
  | { kind: 'keyframeBpm'; id: string; side: SpeedSide; edit: SpeedEdit; toggle: boolean;
      startY: number; startBpm: number; scale: number; moved: boolean }
  | { kind: 'bezierHandle'; handle: Handle; startX: number; startY: number }
  | { kind: 'barline'; bar: TimelineBarlineTick; startX: number; scale: number; moved: boolean; options: Alignment }
  | { kind: 'audioMove'; anchorPointerTimeSec: number; initialOffsetSec: number }
  | { kind: 'audioTrimStart' }
  | { kind: 'audioTrimEnd' };

type ContextPopoverState =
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

interface AudioDropPreviewState {
  timeSec: number;
  x: number;
  snappedKind: SnapCandidateKind | null;
}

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

function bpmToLaneY(bpm: number, minBpm: number, maxBpm: number, top: number, height: number): number {
  const pad = 14;
  const usable = Math.max(12, height - pad * 2);
  const ratio = (bpm - minBpm) / Math.max(1, maxBpm - minBpm);
  return top + pad + (1 - Math.min(1, Math.max(0, ratio))) * usable;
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

/**
 * 底部非线性缩放多泳道时间轴工作台：
 * 采用离屏双缓冲底图缓存提速，支持直接拖入外部音频实时预览起始落点、音量包络同步缩放及 [V]/[W] 对轨交互
 */
export function TimelinePanel() {
  const scoreBundle = useProjectStore((s) => s.scoreBundle);
  const snapshot = useProjectStore((s) => s.snapshot);
  const tempoEngine = useProjectStore((s) => s.tempoEngine);
  const renderStartSec = useProjectStore((s) => s.renderStartSec);
  const renderEndSec = useProjectStore((s) => s.renderEndSec);
  const scoreEndTimeSec = useProjectStore((s) => s.scoreEndTimeSec);
  const effectiveAudioWindow = useProjectStore((s) => s.effectiveAudioWindow);
  const activeTool = useProjectStore((s) => s.activeTool);
  const snapEnabled = useProjectStore((s) => s.snapEnabled);
  const selectedKeyframeId = useProjectStore((s) => s.selectedKeyframeId);
  const timelineViewStartSec = useProjectStore((s) => s.timelineViewStartSec);
  const timelinePxPerSec = useProjectStore((s) => s.timelinePxPerSec);
  const externalAudioPeaks = useProjectStore((s) => s.externalAudioPeaks);

  const loadScoreBytes = useProjectStore((s) => s.loadScoreBytes);
  const importExternalAudioBytes = useProjectStore((s) => s.importExternalAudioBytes);
  const seekToTimeSec = useProjectStore((s) => s.seekToTimeSec);
  const setTimelineViewport = useProjectStore((s) => s.setTimelineViewport);
  const setSelectedKeyframeId = useProjectStore((s) => s.setSelectedKeyframeId);
  const beginInteractiveEdit = useProjectStore((s) => s.beginInteractiveEdit);
  const commitInteractiveEdit = useProjectStore((s) => s.commitInteractiveEdit);
  const { insertKeyframe, editSpeed, updateKeyframeTransition, alignBarline,
    cancelInteractiveEdit } = useProjectStore.getState();
  const selectedSide = useProjectStore(s => s.selectedSide);
  const alignment = useProjectStore(s => s.alignment);
  const speedEdit = useProjectStore(s => s.speedEdit);
  const laneRef = useRef<TempoLane>({ markers: [], handles: [], lines: [] });
  const setExternalAudioOffsetSec = useProjectStore((s) => s.setExternalAudioOffsetSec);
  const setExternalAudioTrim = useProjectStore((s) => s.setExternalAudioTrim);

  const [tracksHeight, setTracksHeight] = useState(190);
  const [hasUserResized, setHasUserResized] = useState(false);
  const [canvasSize, setCanvasSize] = useState({ width: 960, height: 180 });
  const [hoverBarline, setHoverBarline] = useState<TimelineBarlineTick | null>(null);
  const [snapGuide, setSnapGuide] = useState<{ x: number; kind: SnapCandidateKind } | null>(null);
  const [audioDropPreview, setAudioDropPreview] = useState<AudioDropPreviewState | null>(null);
  const [contextPopover, setContextPopover] = useState<ContextPopoverState | null>(null);

  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const layoutRef = useRef<CachedTimelineLayout | null>(null);
  const dragRef = useRef<ActiveDragState | null>(null);

  const hoverBarlineRef = useRef<TimelineBarlineTick | null>(null);
  const snapGuideRef = useRef<{ x: number; kind: SnapCandidateKind } | null>(null);
  const audioDropPreviewRef = useRef<AudioDropPreviewState | null>(null);

  hoverBarlineRef.current = hoverBarline;
  snapGuideRef.current = snapGuide;
  audioDropPreviewRef.current = audioDropPreview;

  const { keyframes, externalAudio, initialBpm } = snapshot;
  const canEditTempo = Boolean(scoreBundle) && initialBpm !== null;
  const showAudioLane = Boolean(scoreBundle && externalAudio && externalAudio.enabled);

  const cancelDrag = useCallback(() => {
    dragRef.current = null;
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

  const timelineBounds = useMemo(() => {
    const minT = Math.min(
      renderStartSec - 0.5,
      externalAudio ? externalAudio.offsetSec - 0.5 : -0.5,
      -0.5
    );
    const maxT = Math.max(
      renderEndSec + 1,
      scoreEndTimeSec + 1,
      externalAudio ? externalAudio.offsetSec + externalAudio.durationSec + 1 : 4
    );
    return { minT, maxT };
  }, [renderStartSec, renderEndSec, scoreEndTimeSec, externalAudio]);

  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(240, Math.floor(entry.contentRect.width));
        const h = Math.max(110, Math.floor(entry.contentRect.height));
        setCanvasSize({ width: w, height: h });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [scoreBundle]);

  const zoomAroundPixel = useCallback(
    (cursorX: number, nextPx: number) => {
      const res = zoomTimelineAroundX({
        cursorX,
        viewportWidth: canvasSize.width,
        viewStartSec: timelineViewStartSec,
        pxPerSec: timelinePxPerSec,
        nextPxPerSec: nextPx,
        minTimeSec: timelineBounds.minT,
        maxTimeSec: timelineBounds.maxT
      });
      setTimelineViewport(res.viewStartSec, res.pxPerSec);
    },
    [
      canvasSize.width,
      setTimelineViewport,
      timelineBounds.maxT,
      timelineBounds.minT,
      timelinePxPerSec,
      timelineViewStartSec
    ]
  );

  const handleFitTimeline = useCallback(() => {
    const span = Math.max(2, timelineBounds.maxT - timelineBounds.minT);
    const targetPx = clampTimelineZoom((canvasSize.width - 24) / span);
    setTimelineViewport(timelineBounds.minT, targetPx);
  }, [canvasSize.width, setTimelineViewport, timelineBounds.maxT, timelineBounds.minT]);

  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el || !scoreBundle) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect();
        const cursorX = e.clientX - rect.left;
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        zoomAroundPixel(cursorX, timelinePxPerSec * factor);
        return;
      }

      const deltaPx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const deltaSec = deltaPx / Math.max(10, timelinePxPerSec);
      const maxStart = Math.max(
        timelineBounds.minT,
        timelineBounds.maxT - (canvasSize.width / timelinePxPerSec) * 0.5
      );
      const nextStart = Math.min(maxStart, Math.max(timelineBounds.minT, timelineViewStartSec + deltaSec));
      setTimelineViewport(nextStart, timelinePxPerSec);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [
    canvasSize.width,
    scoreBundle,
    setTimelineViewport,
    timelineBounds.maxT,
    timelineBounds.minT,
    timelinePxPerSec,
    timelineViewStartSec,
    zoomAroundPixel
  ]);

  useEffect(() => {
    if (!hasUserResized) {
      setTracksHeight(showAudioLane ? 226 : 168);
    }
  }, [hasUserResized, showAudioLane]);

  const handleSplitterPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = tracksHeight;
    setHasUserResized(true);
    const onMove = (ev: PointerEvent) => {
      const nextH = Math.min(380, Math.max(135, startH + (startY - ev.clientY)));
      setTracksHeight(nextH);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // 轻量前景合成：直接贴上离线缓存底图，只重绘动态播放头、悬停小节高亮、磁吸线与拖入音频预览
  const paintDynamicOverlay = useCallback((timeSec: number) => {
    const canvas = canvasRef.current;
    const offscreen = offscreenCanvasRef.current;
    const layout = layoutRef.current;
    if (!canvas || !offscreen || !layout) return;

    const dpr = window.devicePixelRatio || 1;
    const { width, height, viewStartSec, pxPerSec } = layout;
    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(offscreen, 0, 0);
    ctx.scale(dpr, dpr);

    // 1. [W] 对轨悬停高亮小节线
    const hovered = hoverBarlineRef.current;
    if (hovered && hovered.x >= -10 && hovered.x <= width + 10) {
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hovered.x, 0);
      ctx.lineTo(hovered.x, height);
      ctx.stroke();
    }

    // 2. 拖拽时的磁吸辅助竖线
    const guide = snapGuideRef.current;
    if (guide && guide.x >= 0 && guide.x <= width) {
      ctx.strokeStyle =
        guide.kind === 'zero' ? '#60a5fa' : guide.kind === 'barline' ? '#fbbf24' : '#38bdf8';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(guide.x, 0);
      ctx.lineTo(guide.x, height);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 3. 文件拖入时间轴实时落点幽灵预览（松手前直观对齐拍点/小节线）
    const dropPrev = audioDropPreviewRef.current;
    if (dropPrev) {
      const bandTop = layout.showAudioLane ? layout.audioTop + 2 : Math.max(RULER_HEIGHT + 4, height - 64);
      const bandHeight = height - bandTop - 2;
      const ghostW = Math.max(48, Math.min(width - dropPrev.x, Math.max(80, pxPerSec * 4)));

      ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
      ctx.fillRect(dropPrev.x, bandTop, ghostW, bandHeight);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(dropPrev.x, 0);
      ctx.lineTo(dropPrev.x, height);
      ctx.stroke();

      const tag = `松开导入音频至 ${dropPrev.timeSec >= 0 ? '+' : ''}${dropPrev.timeSec.toFixed(3)}s`;
      ctx.font = '600 11px "Microsoft YaHei UI", "Segoe UI", sans-serif';
      const pillW = ctx.measureText(tag).width + 16;
      const pillX = Math.min(width - pillW - 8, Math.max(8, dropPrev.x + 6));
      const pillY = bandTop + 6;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, 22, 5);
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#e0f2fe';
      ctx.fillText(tag, pillX + 8, pillY + 15);
    }

    // 4. 播放头竖线与顶部三角游标
    const playheadX = timeToTimelineX(timeSec, viewStartSec, pxPerSec);
    if (playheadX >= -8 && playheadX <= width + 8) {
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(playheadX, 0);
      ctx.lineTo(playheadX, height);
      ctx.stroke();

      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(playheadX - 6, 0);
      ctx.lineTo(playheadX + 6, 0);
      ctx.lineTo(playheadX, 8);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }, []);

  // 绘制高耗时静态底图到内存离屏 Canvas（仅数据/视野/缩放/波形增益变化时重建）
  useEffect(() => {
    if (!scoreBundle) return;
    if (!offscreenCanvasRef.current) {
      offscreenCanvasRef.current = document.createElement('canvas');
    }
    const offscreen = offscreenCanvasRef.current;

    const { width, height } = canvasSize;
    const dpr = window.devicePixelRatio || 1;
    if (offscreen.width !== Math.floor(width * dpr) || offscreen.height !== Math.floor(height * dpr)) {
      offscreen.width = Math.floor(width * dpr);
      offscreen.height = Math.floor(height * dpr);
    }

    const ctx = offscreen.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const pxPerSec = clampTimelineZoom(timelinePxPerSec);
    const viewStartSec = timelineViewStartSec;
    const viewEndSec = viewStartSec + width / pxPerSec;

    const tempoTop = RULER_HEIGHT;
    const tempoHeight = showAudioLane
      ? Math.max(76, Math.round((height - RULER_HEIGHT) * 0.52))
      : Math.max(90, height - RULER_HEIGHT);
    const audioTop = tempoTop + tempoHeight;
    const audioHeight = showAudioLane ? Math.max(72, height - audioTop) : 0;

    let minKfBpm = initialBpm ?? 120;
    let maxKfBpm = initialBpm ?? 120;
    for (const kf of keyframes) {
      minKfBpm = Math.min(minKfBpm, kf.leftBpm ?? Infinity, kf.rightBpm ?? Infinity);
      maxKfBpm = Math.max(maxKfBpm, kf.leftBpm ?? 0, kf.rightBpm ?? 0);
    }
    const minDisplayBpm = Math.max(10, Math.floor((minKfBpm - 25) / 10) * 10);
    const maxDisplayBpm = Math.min(
      500,
      Math.max(minDisplayBpm + 40, Math.ceil((maxKfBpm + 30) / 10) * 10)
    );

    const grid = buildVisibleTimelineGrid({
      engine: tempoEngine,
      viewStartSec,
      viewEndSec,
      pxPerSec
    });

    layoutRef.current = {
      width,
      height,
      viewStartSec,
      viewEndSec,
      pxPerSec,
      grid,
      minDisplayBpm,
      maxDisplayBpm,
      tempoTop,
      tempoHeight,
      audioTop,
      audioHeight,
      showAudioLane
    };

    // 1. 背景分区底色
    ctx.fillStyle = '#12151d';
    ctx.fillRect(0, 0, width, height);

    const zeroX = timeToTimelineX(0, viewStartSec, pxPerSec);
    if (zeroX > 0) {
      ctx.fillStyle = 'rgba(30, 41, 59, 0.42)';
      ctx.fillRect(0, 0, Math.min(width, zeroX), height);
    }

    ctx.fillStyle = '#181c25';
    ctx.fillRect(0, 0, width, RULER_HEIGHT);

    // 2. 小节线与拍点微网格
    for (const bt of grid.beatTicks) {
      if (bt.x < 0 || bt.x > width) continue;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bt.x, RULER_HEIGHT - 7);
      ctx.lineTo(bt.x, height);
      ctx.stroke();
    }

    for (const bar of grid.barlines) {
      if (bar.x < -10 || bar.x > width + 10) continue;
      ctx.strokeStyle = bar.hasKeyframe
        ? 'rgba(245, 158, 11, 0.58)'
        : 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(bar.x, 0);
      ctx.lineTo(bar.x, height);
      ctx.stroke();

      if (bar.x >= -24 && bar.x <= width + 24) {
        const barIdxNum = bar.measureIndex + 1;
        const barLabel =
          bar.measureIndex < snapshot.measures.length
            ? barIdxNum === bar.originalBarNumber
              ? `M${bar.originalBarNumber}`
              : `M${barIdxNum}(#${bar.originalBarNumber})`
            : '末';
        ctx.font = '600 10px "Microsoft YaHei UI", "Segoe UI", sans-serif';
        let labelOffsetX = 4;
        if (bar.showTimeSignature) {
          const tsText = `${bar.numerator}/${bar.denominator}`;
          ctx.fillStyle = '#93c5fd';
          ctx.fillText(tsText, bar.x + 4, RULER_HEIGHT - 6);
          labelOffsetX += ctx.measureText(tsText).width + 5;
        }
        ctx.fillStyle = bar.hasKeyframe ? '#fbbf24' : '#cbd5e1';
        ctx.fillText(barLabel, bar.x + labelOffsetX, RULER_HEIGHT - 6);

        if (bar.hasKeyframe) {
          ctx.fillStyle = '#f59e0b';
          ctx.beginPath();
          ctx.moveTo(bar.x, 2);
          ctx.lineTo(bar.x + 5, 7);
          ctx.lineTo(bar.x, 12);
          ctx.lineTo(bar.x - 5, 7);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    // 3. 刻度尺秒/毫秒刻度
    ctx.font = '10px ui-monospace, SFMono-Regular, Consolas, monospace';
    for (const rt of grid.rulerTicks) {
      if (rt.x < -30 || rt.x > width + 30) continue;
      ctx.strokeStyle = rt.major ? 'rgba(203, 213, 225, 0.45)' : 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(rt.x, 0);
      ctx.lineTo(rt.x, rt.major ? 9 : 5);
      ctx.stroke();

      if (rt.major && rt.label) {
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(rt.label, rt.x + 3, 11);
      }
    }

    if (zeroX >= 0 && zeroX <= width) {
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(zeroX, 0);
      ctx.lineTo(zeroX, height);
      ctx.stroke();
    }

    ctx.strokeStyle = '#2c3240';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_HEIGHT);
    ctx.lineTo(width, RULER_HEIGHT);
    ctx.stroke();

    // 4. 速度曲线泳道
    const refBpms = [minDisplayBpm, Math.round((minDisplayBpm + maxDisplayBpm) / 2), maxDisplayBpm];
    ctx.font = '10px ui-monospace, Consolas, monospace';
    for (const rb of refBpms) {
      const ry = bpmToLaneY(rb, minDisplayBpm, maxDisplayBpm, tempoTop, tempoHeight);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(0, ry);
      ctx.lineTo(width, ry);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(148, 163, 184, 0.6)';
      ctx.fillText(`${rb}`, 6, ry - 3);
    }

    laneRef.current = drawTempoLane(ctx, keyframes, tempoEngine, {
      width, pxPerSec, viewStartSec, bottom: audioTop,
      yAt: bpm => bpmToLaneY(bpm, minDisplayBpm, maxDisplayBpm, tempoTop, tempoHeight)
    }, selectedKeyframeId, selectedSide);

    ctx.font = '600 10px "Microsoft YaHei UI", "Segoe UI", sans-serif';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.78)';
    ctx.fillText('速度曲线 (BPM)', 44, tempoTop + 13);

    // 5. 条件渲染外部音频波形泳道（含 dB 增益实时视觉振幅）
    if (showAudioLane && externalAudio) {
      ctx.strokeStyle = '#2c3240';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, audioTop);
      ctx.lineTo(width, audioTop);
      ctx.stroke();

      const clipStartPx = timeToTimelineX(externalAudio.offsetSec, viewStartSec, pxPerSec);
      const clipEndPx = timeToTimelineX(
        externalAudio.offsetSec + externalAudio.durationSec,
        viewStartSec,
        pxPerSec
      );
      const visStartPx = Math.max(0, clipStartPx);
      const visEndPx = Math.min(width, clipEndPx);

      if (visEndPx > visStartPx) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
        ctx.fillRect(visStartPx, audioTop + 2, visEndPx - visStartPx, audioHeight - 4);
      }

      const midY = audioTop + audioHeight / 2;
      const maxAmp = Math.max(10, audioHeight * 0.42);
      const gainMul = dbToLinearGain(externalAudio.gainDb);
      const activeStart = effectiveAudioWindow?.startSec ?? 0;
      const activeEnd = effectiveAudioWindow?.endSec ?? externalAudio.clipEndSec;

      if (externalAudioPeaks) {
        const cols = sampleWaveformColumns(externalAudioPeaks, {
          audioOffsetSec: externalAudio.offsetSec,
          viewStartSec,
          pxPerSec,
          columnCount: width
        });

        for (let px = 0; px < width; px++) {
          const minV = cols[px * 2];
          const maxV = cols[px * 2 + 1];
          if (minV === 0 && maxV === 0) continue;

          const colTime = timelineXToTime(px, viewStartSec, pxPerSec);
          const isMutedOut = colTime < activeStart - 1e-4 || colTime > activeEnd + 1e-4;
          const scaledMin = Math.max(-1, minV * gainMul);
          const scaledMax = Math.min(1, maxV * gainMul);
          const isClipping = !isMutedOut && (maxV * gainMul > 0.99 || minV * gainMul < -0.99);

          const topY = midY - scaledMax * maxAmp;
          const botY = midY - scaledMin * maxAmp;

          ctx.fillStyle = isMutedOut
            ? 'rgba(100, 116, 139, 0.42)'
            : isClipping
              ? 'rgba(245, 158, 11, 0.92)'
              : 'rgba(56, 189, 248, 0.85)';
          ctx.fillRect(px, topY, 1, Math.max(1.5, botY - topY));
        }
      }

      const drawMutedMask = (fromX: number, toX: number) => {
        const left = Math.max(visStartPx, fromX);
        const right = Math.min(visEndPx, toX);
        if (right <= left) return;
        ctx.save();
        ctx.beginPath();
        ctx.rect(left, audioTop + 2, right - left, audioHeight - 4);
        ctx.clip();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.fillRect(left, audioTop + 2, right - left, audioHeight - 4);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
        ctx.lineWidth = 1;
        for (let x = left - audioHeight; x < right + audioHeight; x += 8) {
          ctx.beginPath();
          ctx.moveTo(x, audioTop + audioHeight);
          ctx.lineTo(x + audioHeight, audioTop);
          ctx.stroke();
        }
        ctx.restore();
      };

      drawMutedMask(clipStartPx, timeToTimelineX(activeStart, viewStartSec, pxPerSec));
      drawMutedMask(timeToTimelineX(activeEnd, viewStartSec, pxPerSec), clipEndPx);

      if (externalAudio.keepPreZeroAudio) {
        const trimStartX = timeToTimelineX(externalAudio.clipStartSec, viewStartSec, pxPerSec);
        if (trimStartX >= -10 && trimStartX <= width + 10) {
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(trimStartX, audioTop + 2);
          ctx.lineTo(trimStartX, height - 2);
          ctx.stroke();

          ctx.fillStyle = '#22c55e';
          ctx.beginPath();
          ctx.moveTo(trimStartX, audioTop + 2);
          ctx.lineTo(trimStartX + 10, audioTop + 2);
          ctx.lineTo(trimStartX, audioTop + 12);
          ctx.closePath();
          ctx.fill();
        }
      }

      const trimEndX = timeToTimelineX(externalAudio.clipEndSec, viewStartSec, pxPerSec);
      if (trimEndX >= -10 && trimEndX <= width + 10) {
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(trimEndX, audioTop + 2);
        ctx.lineTo(trimEndX, height - 2);
        ctx.stroke();

        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.moveTo(trimEndX, audioTop + 2);
        ctx.lineTo(trimEndX - 10, audioTop + 2);
        ctx.lineTo(trimEndX, audioTop + 12);
        ctx.closePath();
        ctx.fill();
      }

      ctx.font = '600 10px "Microsoft YaHei UI", "Segoe UI", sans-serif';
      const labelX = Math.max(8, Math.min(width - 240, visStartPx + 8));
      const gainTag = `${externalAudio.gainDb >= 0 ? '+' : ''}${externalAudio.gainDb.toFixed(1)}dB`;
      const offsetTxt = `音频 · ${externalAudio.fileName} (${externalAudio.offsetSec >= 0 ? '+' : ''}${externalAudio.offsetSec.toFixed(3)}s · ${gainTag})`;
      ctx.fillStyle = '#bae6fd';
      ctx.fillText(offsetTxt, labelX, audioTop + 13);
    }

    ctx.restore();
    paintDynamicOverlay(useProjectStore.getState().currentTimeSec);
  }, [
    canEditTempo,
    canvasSize,
    effectiveAudioWindow,
    externalAudio,
    externalAudioPeaks,
    initialBpm,
    keyframes,
    paintDynamicOverlay,
    scoreBundle,
    scoreEndTimeSec,
    selectedKeyframeId,
    selectedSide,
    showAudioLane,
    snapshot.measures.length,
    tempoEngine,
    timelinePxPerSec,
    timelineViewStartSec
  ]);

  // 悬停、磁吸或文件拖入预览状态变化时，只重绘极轻的前景叠加层
  useEffect(() => {
    paintDynamicOverlay(useProjectStore.getState().currentTimeSec);
  }, [hoverBarline, snapGuide, audioDropPreview, paintDynamicOverlay]);

  // 订阅 currentTimeSec 变化（包括 60fps 播放期间），绕过 React 重渲染直接增量更新前景游标
  useEffect(() => {
    if (!scoreBundle) return;
    return useProjectStore.subscribe((state, prevState) => {
      if (state.currentTimeSec !== prevState.currentTimeSec) {
        paintDynamicOverlay(state.currentTimeSec);
      }
    });
  }, [scoreBundle, paintDynamicOverlay]);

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
          kind: 'barline', bar, startX: e.clientX, scale: layout.pxPerSec, moved: false, options: alignment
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
      const snapped = snapTimelineTime({
        rawTimeSec: rawTime,
        pxPerSec: layout.pxPerSec,
        snapEnabled,
        altPressed: e.altKey,
        barlines: layout.grid.barlines,
        beatTicks: layout.grid.beatTicks
      });
      seekToTimeSec(snapped.timeSec);
      return;
    }

    if (y < layout.audioTop && canEditTempo) {
      const hit = hitTempo(laneRef.current, x, y);
      if (hit?.kind === 'marker') {
        const { id } = hit.marker;
        // 同时命中时首次默认选右。已选中时拖动当前侧，松手确认单击才切侧。
        const side = hit.overlap && selectedKeyframeId === id ? selectedSide : hit.marker.side;
        const marker = laneRef.current.markers.find(m => m.id === id && m.side === side)!;
        const frame = keyframes.find(k => k.id === id)!;
        const toggle = selectedKeyframeId === id && selectedSide === side &&
          frame.leftBpm !== undefined && frame.rightBpm !== undefined;
        safeCapturePointer(e.currentTarget, e.pointerId);
        beginInteractiveEdit();
        setSelectedKeyframeId(id, side);
        dragRef.current = {
          kind: 'keyframeBpm', id, side, toggle, startY: e.clientY, startBpm: marker.bpm,
          scale: (layout.maxDisplayBpm - layout.minDisplayBpm) / Math.max(20, layout.tempoHeight - 28),
          edit: marker.uniform ? speedEdit : 'point', moved: false
        };
        return;
      }
      if (hit?.kind === 'handle') {
        safeCapturePointer(e.currentTarget, e.pointerId);
        beginInteractiveEdit();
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
        const hit = y > RULER_HEIGHT && y < layout.audioTop && hitTempo(laneRef.current, x, y);
        e.currentTarget.style.cursor = !hit ? 'default' : hit.kind === 'marker' ? 'ns-resize' :
          hit.kind === 'handle' ? 'grab' : 'pointer';
      }
      return;
    }

    const rawTime = timelineXToTime(x, layout.viewStartSec, layout.pxPerSec);

    if (drag.kind === 'playhead') {
      const snapped = snapTimelineTime({
        rawTimeSec: rawTime,
        pxPerSec: layout.pxPerSec,
        snapEnabled,
        altPressed: e.altKey,
        barlines: layout.grid.barlines,
        beatTicks: layout.grid.beatTicks
      });
      setSnapGuide(
        snapped.snappedKind
          ? { x: timeToTimelineX(snapped.timeSec, layout.viewStartSec, layout.pxPerSec), kind: snapped.snappedKind }
          : null
      );
      seekToTimeSec(snapped.timeSec);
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
      const { point, cp, width, height, id } = drag.handle;
      const dx = (e.clientX - drag.startX) / width;
      const dy = Math.abs(height) > 1 ? (e.clientY - drag.startY) / height : 0;
      updateKeyframeTransition(id, 'customBezier', point === 1 ?
        { ...cp, x1: cp.x1 + dx, y1: cp.y1 + dy } : { ...cp, x2: cp.x2 + dx, y2: cp.y2 + dy }, false);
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

    if (drag.kind === 'audioMove' && externalAudio) {
      const rawOffset = drag.initialOffsetSec + (rawTime - drag.anchorPointerTimeSec);
      const snapped = snapTimelineTime({
        rawTimeSec: rawOffset,
        pxPerSec: layout.pxPerSec,
        snapEnabled,
        altPressed: e.altKey,
        barlines: layout.grid.barlines,
        beatTicks: layout.grid.beatTicks
      });
      setSnapGuide(
        snapped.snappedKind
          ? { x: timeToTimelineX(snapped.timeSec, layout.viewStartSec, layout.pxPerSec), kind: snapped.snappedKind }
          : null
      );
      setExternalAudioOffsetSec(snapped.timeSec, false);
      return;
    }

    if (drag.kind === 'audioTrimStart' && externalAudio) {
      const snapped = snapTimelineTime({
        rawTimeSec: rawTime,
        pxPerSec: layout.pxPerSec,
        snapEnabled,
        altPressed: e.altKey,
        barlines: layout.grid.barlines,
        beatTicks: layout.grid.beatTicks
      });
      setSnapGuide(
        snapped.snappedKind
          ? { x: timeToTimelineX(snapped.timeSec, layout.viewStartSec, layout.pxPerSec), kind: snapped.snappedKind }
          : null
      );
      setExternalAudioTrim(snapped.timeSec, externalAudio.clipEndSec, false);
      return;
    }

    if (drag.kind === 'audioTrimEnd' && externalAudio) {
      const snapped = snapTimelineTime({
        rawTimeSec: rawTime,
        pxPerSec: layout.pxPerSec,
        snapEnabled,
        altPressed: e.altKey,
        barlines: layout.grid.barlines,
        beatTicks: layout.grid.beatTicks
      });
      setSnapGuide(
        snapped.snappedKind
          ? { x: timeToTimelineX(snapped.timeSec, layout.viewStartSec, layout.pxPerSec), kind: snapped.snappedKind }
          : null
      );
      setExternalAudioTrim(externalAudio.clipStartSec, snapped.timeSec, false);
    }
  };

  const handleCanvasPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    safeReleasePointer(e.currentTarget, e.pointerId);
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
    const snapped = snapTimelineTime({
      rawTimeSec: rawTime,
      pxPerSec: layout.pxPerSec,
      snapEnabled,
      altPressed: e.altKey,
      barlines: layout.grid.barlines,
      beatTicks: layout.grid.beatTicks
    });

    const hit = hitTempo(laneRef.current, x, y);
    if (hit && hit.kind !== 'curve') return;
    insertKeyframe(snapped.snappedBeat ?? tempoEngine.timeSecToBeat(snapped.timeSec));
  };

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

    if (activeTool === 'pointer' && layout.showAudioLane && externalAudio && y >= layout.audioTop) {
      setContextPopover({
        kind: 'audioOffset',
        x: Math.min(layout.width - 230, Math.max(8, x + 8)),
        y: Math.min(layout.height - 110, Math.max(8, y - 30)),
        valueStr: externalAudio.offsetSec.toFixed(3)
      });
    }
  };

  // 支持从资源管理器直接把音频文件拖入时间轴并实时预览起始落点
  const handleTimelineDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!scoreBundle || !layoutRef.current || !canvasWrapRef.current) return;
    const rect = canvasWrapRef.current.getBoundingClientRect();
    const x = Math.min(layoutRef.current.width, Math.max(0, e.clientX - rect.left));
    const rawTime = timelineXToTime(x, layoutRef.current.viewStartSec, layoutRef.current.pxPerSec);
    const snapped = snapTimelineTime({
      rawTimeSec: rawTime,
      pxPerSec: layoutRef.current.pxPerSec,
      snapEnabled,
      altPressed: e.altKey,
      barlines: layoutRef.current.grid.barlines,
      beatTicks: layoutRef.current.grid.beatTicks
    });

    setAudioDropPreview({
      timeSec: snapped.timeSec,
      x: timeToTimelineX(snapped.timeSec, layoutRef.current.viewStartSec, layoutRef.current.pxPerSec),
      snappedKind: snapped.snappedKind
    });
  };

  const handleTimelineDragLeave = (e: DragEvent<HTMLDivElement>) => {
    const related = e.relatedTarget as Node | null;
    if (related && e.currentTarget.contains(related)) return;
    setAudioDropPreview(null);
  };

  const handleTimelineDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const previewTimeSec = audioDropPreview?.timeSec ?? 0;
    setAudioDropPreview(null);

    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const filePath = window.score2videoApi?.getPathForFile(file) || null;
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (AUDIO_EXTENSIONS.includes(ext)) {
      if (!scoreBundle) return;
      let targetOffsetSec = previewTimeSec;
      if (layoutRef.current && canvasWrapRef.current) {
        const rect = canvasWrapRef.current.getBoundingClientRect();
        const x = Math.min(layoutRef.current.width, Math.max(0, e.clientX - rect.left));
        const rawTime = timelineXToTime(x, layoutRef.current.viewStartSec, layoutRef.current.pxPerSec);
        targetOffsetSec = snapTimelineTime({
          rawTimeSec: rawTime,
          pxPerSec: layoutRef.current.pxPerSec,
          snapEnabled,
          altPressed: e.altKey,
          barlines: layoutRef.current.grid.barlines,
          beatTicks: layoutRef.current.grid.beatTicks
        }).timeSec;
      }
      await importExternalAudioBytes(bytes, file.name, filePath, targetOffsetSec);
      return;
    }

    loadScoreBytes(bytes, file.name, filePath);
  };

  if (!scoreBundle) {
    return (
      <footer className="timeline-panel timeline-panel--empty">
        <button type="button" className="btn-primary timeline-play-btn" disabled>
          <Play size={14} />
          <span>播放预览</span>
        </button>
        <span className="timeline-empty-hint">
          导入曲谱或加载内置示例后，将展开可缩放波形时间轴、小节线对轨与三次贝塞尔速度曲线编辑器。
        </span>
      </footer>
    );
  }

  const maxScrollStart = Math.max(
    timelineBounds.minT,
    timelineBounds.maxT - (canvasSize.width / Math.max(1, timelinePxPerSec)) * 0.5
  );

  return (
    <section
      className={`timeline-panel ${activeTool === 'barline' ? 'timeline-panel--barline-mode' : ''}`}
    >
      <div
        className="timeline-resize-handle"
        onPointerDown={handleSplitterPointerDown}
        title="上下拖拽调整时间轴泳道高度"
      />

      <TimelineToolbar
        onZoomStep={(factor) => zoomAroundPixel(canvasSize.width * 0.3, timelinePxPerSec * factor)}
        onZoomSet={(nextPx) => zoomAroundPixel(canvasSize.width * 0.3, nextPx)}
        onFitTimeline={handleFitTimeline}
      />

      {activeTool === 'barline'
        ? <AlignmentBar beat={contextPopover?.kind === 'barline'
          ? tempoEngine.getBarStartBeat(contextPopover.measureIndex) : hoverBarline?.beat} />
        : <KeyframePopoverBar />}

      {initialBpm === null && (
        <div className="timeline-warn-strip">
          当前曲谱未携带初始速度，请先在右侧面板填写“初始 BPM”以解锁播放、加点与 [W] 小节线对轨。
        </div>
      )}

      <div
        ref={canvasWrapRef}
        className="timeline-canvas-wrap"
        style={{ height: `${tracksHeight}px` }}
        onDragOver={handleTimelineDragOver}
        onDragLeave={handleTimelineDragLeave}
        onDrop={(e) => void handleTimelineDrop(e)}
      >
        <canvas
          ref={canvasRef}
          className="timeline-canvas"
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={() => { if (dragRef.current) cancelDrag(); }}
          onPointerLeave={() => {
            if (!dragRef.current && hoverBarline) setHoverBarline(null);
          }}
          onDoubleClick={handleCanvasDoubleClick}
          onContextMenu={handleCanvasContextMenu}
        />

        {contextPopover && (
          <div
            className="timeline-context-popover"
            style={{ left: `${contextPopover.x}px`, top: `${contextPopover.y}px` }}
          >
            {contextPopover.kind === 'barline' ? (
              <>
                <div className="popover-title">
                  小节线精确时间 · M{contextPopover.originalBarNumber}
                </div>
                <div className="popover-row">
                  <input
                    type="number"
                    step={0.001}
                    value={contextPopover.valueStr}
                    onChange={(e) =>
                      setContextPopover({ ...contextPopover, valueStr: e.target.value })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const v = Number(contextPopover.valueStr);
                        if (contextPopover.valueStr.trim() && Number.isFinite(v)) {
                          alignBarline(contextPopover.measureIndex, v, alignment);
                          setContextPopover(null);
                        }
                      } else if (e.key === 'Escape') {
                        setContextPopover(null);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn-primary btn-xs"
                    onClick={() => {
                      const v = Number(contextPopover.valueStr);
                      if (contextPopover.valueStr.trim() && Number.isFinite(v)) {
                        alignBarline(contextPopover.measureIndex, v, alignment);
                        setContextPopover(null);
                      }
                    }}
                  >
                    应用 (s)
                  </button>
                </div>
                <div className="popover-footer">
                  <button
                    type="button"
                    className="btn-secondary btn-xs"
                    onClick={() => setContextPopover(null)}
                  >
                    关闭
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="popover-title">外部音频起始偏移 (秒，1ms 精度)</div>
                <div className="popover-row">
                  <input
                    type="number"
                    step={0.001}
                    value={contextPopover.valueStr}
                    onChange={(e) =>
                      setContextPopover({ ...contextPopover, valueStr: e.target.value })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const v = Number(contextPopover.valueStr);
                        if (Number.isFinite(v)) {
                          setExternalAudioOffsetSec(v, true);
                          setContextPopover(null);
                        }
                      } else if (e.key === 'Escape') {
                        setContextPopover(null);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn-primary btn-xs"
                    onClick={() => {
                      const v = Number(contextPopover.valueStr);
                      if (Number.isFinite(v)) {
                        setExternalAudioOffsetSec(v, true);
                        setContextPopover(null);
                      }
                    }}
                  >
                    应用
                  </button>
                </div>
                <div className="popover-footer">
                  <button
                    type="button"
                    className="btn-secondary btn-xs"
                    onClick={() => {
                      setExternalAudioOffsetSec(0, true);
                      setContextPopover(null);
                    }}
                  >
                    归零 0.000s
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-xs"
                    onClick={() => setContextPopover(null)}
                  >
                    关闭
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div className="timeline-scrollbar-row">
        <input
          type="range"
          min={timelineBounds.minT}
          max={Math.max(timelineBounds.minT + 0.1, maxScrollStart)}
          step={0.01}
          value={Math.min(maxScrollStart, Math.max(timelineBounds.minT, timelineViewStartSec))}
          onChange={(e) => setTimelineViewport(Number(e.target.value), timelinePxPerSec)}
          title="左右平移时间轴视野（也可使用 Shift + 滚轮）"
        />
        <span className="timeline-zoom-label">
          {Math.round((timelinePxPerSec / DEFAULT_PX_PER_SEC) * 100)}%
        </span>
      </div>
    </section>
  );
}
