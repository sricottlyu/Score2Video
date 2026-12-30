import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent
} from 'react';
import { LocateFixed, Play } from 'lucide-react';
import {
  DEFAULT_PX_PER_SEC, clampTimelineZoom, timeToTimelineX, timelineMinTime, zoomTimelineAroundX
} from '@core/timeline/magneticSnap';
import { AlignmentBar, KeyframePopoverBar } from '@renderer/components/KeyframePopoverBar';
import { KeyframePositionDialog } from './KeyframePositionDialog';
import { useHoldEditor } from './HoldEditor';
import { TimelineToolbar } from '@renderer/components/TimelineToolbar';
import { useProjectStore } from '@renderer/store/projectStore';
import { drawTimelineBase, drawOverlay, type CachedTimelineLayout } from './timelineCanvas';
import { useTimelineGestures } from './useTimelineGestures';
import { useExportRangeRuler } from './ExportRangeRuler';

function LocatePlayheadButton() {
  const locate = useProjectStore(s => s.centerTimelineOnPlayhead);
  // 只订阅是否离屏，播放时不让整条时间轴跟着时钟重绘。
  const offscreen = useProjectStore(s => {
    const x = timeToTimelineX(s.currentTimeSec, s.timelineViewStartSec, s.timelinePxPerSec);
    return x < 0 || x >= s.timelineWidthPx;
  });
  return (
    <button type="button" className={`btn-tool-toggle locate-playhead${offscreen ? ' is-on' : ''}`}
      onClick={locate} title="将时间轴视图移到当前游标，保留播放位置和缩放">
      <LocateFixed size={13} />
      回到游标
    </button>
  );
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
  const selectedKeyframeId = useProjectStore((s) => s.selectedKeyframeId);
  const timelineViewStartSec = useProjectStore((s) => s.timelineViewStartSec);
  const timelinePxPerSec = useProjectStore((s) => s.timelinePxPerSec);
  const externalAudioPeaks = useProjectStore(s => s.audioAsset?.peaks);
  const selectedSide = useProjectStore(s => s.selectedSide);
  const { setExternalAudioOffsetSec, setTimelineViewport } = useProjectStore.getState();

  const [tracksHeight, setTracksHeight] = useState(190);
  const [hasUserResized, setHasUserResized] = useState(false);
  const width = useProjectStore(s => s.timelineWidthPx);
  const [height, setHeight] = useState(180);
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const layoutRef = useRef<CachedTimelineLayout | null>(null);
  const exportRange = useExportRangeRuler(snapshot, {
    tempoEngine, renderStartSec, renderEndSec, scoreEndTimeSec, effectiveAudioWindow
  }, layoutRef);
  const hold = useHoldEditor(tempoEngine, layoutRef);
  const { dragRef, dragBpmRange, hoverBarline, snapGuide, audioDropPreview, contextPopover,
    setContextPopover, applyBarlineTime, editPosition, dropHandlers, canvasHandlers } = useTimelineGestures(layoutRef, canvasRef);
  const overlay = useRef({ hoverBarline, snapGuide, audioDropPreview });
  overlay.current = { hoverBarline, snapGuide, audioDropPreview };
  const { keyframes, externalAudio, initialBpm } = snapshot;
  const moving = contextPopover?.kind === 'keyframe' && contextPopover.id === selectedKeyframeId
    ? keyframes.find(k => k.id === contextPopover.id) : undefined;
  const showAudioLane = Boolean(scoreBundle && externalAudio && externalAudio.enabled);

  const timelineBounds = useMemo(() => {
    const minT = timelineMinTime(renderStartSec, externalAudio?.offsetSec);
    const maxT = Math.max(
      renderEndSec + 1,
      scoreEndTimeSec + 1,
      externalAudio ? externalAudio.offsetSec + externalAudio.durationSec + 1 : 4
    );
    return { minT, maxT };
  }, [renderStartSec, renderEndSec, scoreEndTimeSec, externalAudio]);

  // 锁定关键帧后首尾可能有留白，下一次滚动从当前视图开始，避免跳回边界。
  const minScrollStart = Math.min(timelineBounds.minT, timelineViewStartSec);
  const maxScrollStart = Math.max(
    timelineBounds.minT, timelineViewStartSec, timelineBounds.maxT - width / (2 * timelinePxPerSec)
  );

  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(240, Math.floor(entry.contentRect.width));
        const h = Math.max(110, Math.floor(entry.contentRect.height));
        useProjectStore.setState({ timelineWidthPx: w });
        setHeight(h);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [scoreBundle]);

  const zoomAroundPixel = useCallback(
    (cursorX: number, nextPx: number) => {
      const res = zoomTimelineAroundX({
        cursorX,
        viewportWidth: width,
        viewStartSec: timelineViewStartSec,
        pxPerSec: timelinePxPerSec,
        nextPxPerSec: nextPx,
        minTimeSec: timelineBounds.minT,
        maxTimeSec: timelineBounds.maxT
      });
      setTimelineViewport(res.viewStartSec, res.pxPerSec);
    },
    [
      width,
      setTimelineViewport,
      timelineBounds.maxT,
      timelineBounds.minT,
      timelinePxPerSec,
      timelineViewStartSec
    ]
  );

  const handleFitTimeline = useCallback(() => {
    const span = Math.max(2, timelineBounds.maxT - timelineBounds.minT);
    const targetPx = clampTimelineZoom((width - 24) / span);
    setTimelineViewport(timelineBounds.minT, targetPx);
  }, [width, setTimelineViewport, timelineBounds.maxT, timelineBounds.minT]);

  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el || !scoreBundle) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (dragRef.current || exportRange.dragging) return;
      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect();
        const cursorX = e.clientX - rect.left;
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        zoomAroundPixel(cursorX, timelinePxPerSec * factor);
        return;
      }

      const deltaPx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const deltaSec = deltaPx / Math.max(10, timelinePxPerSec);
      const nextStart = Math.min(maxScrollStart, Math.max(minScrollStart, timelineViewStartSec + deltaSec));
      setTimelineViewport(nextStart, timelinePxPerSec);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [
    scoreBundle,
    exportRange.dragging,
    setTimelineViewport,
    maxScrollStart,
    minScrollStart,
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
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // 轻量前景合成：直接贴上离线缓存底图，只重绘动态播放头、悬停小节高亮、磁吸线与拖入音频预览
  const paintDynamicOverlay = useCallback((timeSec: number) => {
    const canvas = canvasRef.current;
    const offscreen = offscreenCanvasRef.current;
    const layout = layoutRef.current;
    if (!canvas || !offscreen || !layout) return;
    const { hoverBarline, snapGuide, audioDropPreview } = overlay.current;
    drawOverlay(canvas, offscreen, layout, timeSec, hoverBarline, snapGuide, audioDropPreview);
  }, []);

  // 绘制高耗时静态底图到内存离屏 Canvas（仅数据/视野/缩放/波形增益变化时重建）
  useLayoutEffect(() => {
    if (!scoreBundle) return;
    if (!offscreenCanvasRef.current) {
      offscreenCanvasRef.current = document.createElement('canvas');
    }
    const offscreen = offscreenCanvasRef.current;
    layoutRef.current = drawTimelineBase(offscreen, {
      width, height, timelinePxPerSec, timelineViewStartSec, tempoEngine, keyframes, selectedKeyframeId,
      selectedSide, dragBpmRange, showAudioLane, externalAudio, externalAudioPeaks, effectiveAudioWindow
    });
    paintDynamicOverlay(useProjectStore.getState().currentTimeSec);
  }, [
    width,
    height,
    dragBpmRange,
    effectiveAudioWindow,
    externalAudio,
    externalAudioPeaks,
    keyframes,
    paintDynamicOverlay,
    scoreBundle,
    selectedKeyframeId,
    selectedSide,
    showAudioLane,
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
      if (state.currentTimeSec !== prevState.currentTimeSec && state.timelineViewStartSec === prevState.timelineViewStartSec) {
        paintDynamicOverlay(state.currentTimeSec);
      }
    });
  }, [scoreBundle, paintDynamicOverlay]);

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

  return (
    <section
      className={`timeline-panel ${activeTool === 'barline' ? 'timeline-panel--barline-mode' : ''}`}
    >
      <div
        className="timeline-resize-handle"
        onPointerDown={handleSplitterPointerDown}
        title="上下拖拽调整时间轴泳道高度"
      />

      {hold.editor}
      <TimelineToolbar onHold={hold.open}
        onZoomStep={(factor) => zoomAroundPixel(width * 0.3, timelinePxPerSec * factor)}
        onZoomSet={(nextPx) => zoomAroundPixel(width * 0.3, nextPx)}
        onFitTimeline={handleFitTimeline}
      />

      {activeTool === 'barline'
        ? <AlignmentBar beat={contextPopover?.kind === 'barline'
          ? tempoEngine.getBarStartBeat(contextPopover.measureIndex) : hoverBarline?.beat} />
        : <KeyframePopoverBar editPosition={editPosition} />}
      {moving && <KeyframePositionDialog key={moving.id} frame={moving} engine={tempoEngine}
        close={() => setContextPopover(null)} />}

      {initialBpm === null && (
        <div className="timeline-warn-strip">
          当前曲谱未携带初始速度，请先在右侧面板填写“初始 BPM”以解锁播放、加点与 [W] 小节线对轨。
        </div>
      )}

      {exportRange.ruler}
      <div
        ref={canvasWrapRef}
        className="timeline-canvas-wrap"
        style={{ height: `${tracksHeight}px` }}
        {...dropHandlers}
      >
        <canvas
          ref={canvasRef}
          className="timeline-canvas"
          {...canvasHandlers}
          onPointerDownCapture={hold.pick} onDoubleClickCapture={hold.edit}
        />

        {contextPopover && contextPopover.kind !== 'keyframe' && (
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
                        applyBarlineTime();
                      } else if (e.key === 'Escape') {
                        setContextPopover(null);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn-primary btn-xs"
                    onClick={applyBarlineTime}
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
        {exportRange.controls}
        <input
          type="range"
          min={minScrollStart}
          max={Math.max(minScrollStart + 0.1, maxScrollStart)}
          step={0.01}
          value={timelineViewStartSec}
          onChange={(e) => setTimelineViewport(Number(e.target.value), timelinePxPerSec)}
          title="左右平移时间轴视野（也可使用 Shift + 滚轮）"
        />
        <span className="timeline-zoom-label">
          {Math.round((timelinePxPerSec / DEFAULT_PX_PER_SEC) * 100)}%
        </span>
        <LocatePlayheadButton />
      </div>
    </section>
  );
}
