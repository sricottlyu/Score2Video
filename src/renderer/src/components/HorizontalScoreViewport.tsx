import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent
} from 'react';
import * as alphaTab from '@coderline/alphatab';
import { Video } from 'lucide-react';
import {
  computePlayheadViewport,
  computeScoreVerticalBandLayout
} from '@core/spatial/playheadChoreography';
import { buildSpatialMap, type SpatialMap } from '@core/spatial/spatialMap';
import { stopExternalAudio } from '@renderer/audio/externalAudioPlayer';
import { useProjectStore } from '@renderer/store/projectStore';

interface TrackBadgeLayout {
  shortName: string;
  yCenter: number;
}

interface SvgChunkBox {
  el: HTMLElement;
  left: number;
  right: number;
  visible: boolean;
}

interface StageDragSession {
  pointerId: number;
  startX: number;
  baseScrollX: number;
  moved: boolean;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(255,255,255,${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * 60fps 横向滚动曲谱预览与自由翻谱定位视口：
 * 集成 AlphaTabApi 水平排版、离屏 SVG 分片裁剪、三段式平滑摄像机、自由滑动点击改游标与一键归位视频预览
 */
export function HorizontalScoreViewport() {
  const stageRef = useRef<HTMLDivElement>(null);
  const scoreHostRef = useRef<HTMLDivElement>(null);
  const scrollTransformRef = useRef<HTMLDivElement>(null);
  const backdropStripRef = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const browseSliderRef = useRef<HTMLInputElement>(null);

  const apiRef = useRef<alphaTab.AlphaTabApi | null>(null);
  const spatialMapRef = useRef<SpatialMap | null>(null);
  const trackBadgesRef = useRef<TrackBadgeLayout[]>([]);
  const scoreHeightRef = useRef<number>(0);
  const scoreBandRef = useRef<{ top: number; bottom: number } | null>(null);
  const svgChunksRef = useRef<SvgChunkBox[]>([]);

  // 自由翻谱定位状态（全部放入 ref 保证 60fps 与拖拽零 React 渲染抖动，仅在偏离状态翻转时切换一次 UI 按钮）
  const manualScrollXRef = useRef<number | null>(null);
  const maxScrollXRef = useRef<number>(0);
  const lastActiveScrollXRef = useRef<number>(0);
  const lastFitScaleRef = useRef<number>(1);
  const stageDragRef = useRef<StageDragSession | null>(null);

  const [viewportSize, setViewportSize] = useState({ width: 1000, height: 480 });
  const viewportSizeRef = useRef({ width: 1000, height: 480 });
  const [isDragOver, setIsDragOver] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [isDetachedView, setIsDetachedView] = useState(false);
  const isDetachedRef = useRef(false);

  const scoreBundle = useProjectStore((s) => s.scoreBundle);
  const visibleTrackIndices = useProjectStore((s) => s.snapshot.visibleTrackIndices);
  const trackStaffModes = useProjectStore((s) => s.snapshot.trackStaffModes);
  const measures = useProjectStore((s) => s.snapshot.measures);
  const visual = useProjectStore((s) => s.snapshot.visual);
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const videoPreviewSnapToken = useProjectStore((s) => s.videoPreviewSnapToken);

  const loadScoreBytes = useProjectStore((s) => s.loadScoreBytes);
  const importExternalAudioBytes = useProjectStore((s) => s.importExternalAudioBytes);
  const loadDemoScore = useProjectStore((s) => s.loadDemoScore);

  // 仅订阅节拍签名字符串，将播放期间 React 组件重渲染从 60Hz 降至实际拍点切换频率 (2~4Hz)
  const metronomeSig = useProjectStore((s) => {
    if (!s.scoreBundle) return '';
    const t = s.currentTimeSec;
    const ms = s.snapshot.measures;
    if (t < 0 && s.snapshot.countInEnabled) {
      const countIn = s.tempoEngine.computeCountInWindow(s.snapshot.countInBars);
      const openingBar = ms[0];
      const num = Math.max(1, openingBar?.numerator ?? 4);
      const den = openingBar?.denominator ?? 4;
      const openingBpm = s.tempoEngine.bpmAtBeat(0);
      const secPerPulse = 60 / openingBpm / (den === 8 ? 2 : 1);
      const elapsedInPre = t - countIn.preStartSec;
      const activeIdx = Math.max(0, Math.floor(elapsedInPre / secPerPulse)) % num;
      return `pre:${num}:${activeIdx}`;
    }

    const beat = s.tempoEngine.timeSecToBeat(Math.max(0, t));
    const currentMeasure =
      ms.find((m) => beat >= m.startBeat - 1e-5 && beat < m.startBeat + m.durationBeats - 1e-5) ??
      ms[0];
    if (!currentMeasure) return '';

    const beatOffset = Math.max(0, beat - currentMeasure.startBeat);
    const pulseUnit = currentMeasure.durationBeats / Math.max(1, currentMeasure.numerator);
    const activeIdx = Math.min(
      currentMeasure.numerator - 1,
      Math.floor(beatOffset / Math.max(0.05, pulseUnit))
    );
    return `bar:${currentMeasure.numerator}:${activeIdx}`;
  });

  // 监听预览舞台尺寸变化
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, Math.floor(entry.contentRect.width));
        const h = Math.max(220, Math.floor(entry.contentRect.height));
        viewportSizeRef.current = { width: w, height: h };
        setViewportSize({ width: w, height: h });
      }
    });
    observer.observe(stageEl);
    return () => observer.disconnect();
  }, []);

  // 绘制当前帧的游标线、小节高亮框、左侧常驻轨道角标、分片可见性裁剪并更新 translate3d 偏移
  const drawFrameAtTime = useCallback((timeSec: number) => {
    const store = useProjectStore.getState();
    const canvas = overlayCanvasRef.current;
    const transformEl = scrollTransformRef.current;
    const spatial = spatialMapRef.current;
    if (!canvas || !transformEl) return;

    const dpr = window.devicePixelRatio || 1;
    const { width, height } = viewportSizeRef.current;
    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    if (!spatial || !store.scoreBundle) {
      ctx.restore();
      return;
    }

    const beat = store.tempoEngine.timeSecToBeat(timeSec);
    const rawHeight = scoreHeightRef.current || transformEl.offsetHeight || height;
    const band = scoreBandRef.current;
    const { fitScale, verticalOffset, stripTop, stripBottom, stripHeight } =
      computeScoreVerticalBandLayout({
        rawScoreHeight: rawHeight,
        bandTopUnscaled: band?.top ?? 0,
        bandBottomUnscaled: band?.bottom ?? rawHeight,
        viewportHeight: height
      });

    if (backdropStripRef.current) {
      backdropStripRef.current.style.top = `${stripTop}px`;
      backdropStripRef.current.style.height = `${stripHeight}px`;
    }

    const scoreX = spatial.beatToX(beat) * fitScale;
    const maxScrollX = Math.max(0, spatial.totalWidth * fitScale - width);
    const videoViewport = computePlayheadViewport({
      scoreX,
      startScoreX: spatial.startScoreX * fitScale,
      endScoreX: spatial.endScoreX * fitScale,
      totalScoreWidth: spatial.totalWidth * fitScale,
      viewportWidth: width,
      anchorRatio: store.snapshot.visual.anchorRatio,
      musicTimeSec: timeSec,
      scoreEndTimeSec: store.scoreEndTimeSec
    });

    let activeScrollX = videoViewport.scrollX;
    let activeCursorX = videoViewport.cursorX;
    let nextDetached = false;

    if (manualScrollXRef.current !== null && !store.isPlaying) {
      activeScrollX = Math.min(maxScrollX, Math.max(0, manualScrollXRef.current));
      manualScrollXRef.current = activeScrollX;
      activeCursorX = scoreX - activeScrollX;
      nextDetached = Math.abs(activeScrollX - videoViewport.scrollX) > 1.5;
    }

    maxScrollXRef.current = maxScrollX;
    lastActiveScrollXRef.current = activeScrollX;
    lastFitScaleRef.current = fitScale;

    if (nextDetached !== isDetachedRef.current) {
      isDetachedRef.current = nextDetached;
      setIsDetachedView(nextDetached);
    }

    if (browseSliderRef.current) {
      if (maxScrollX <= 2) {
        browseSliderRef.current.style.display = 'none';
      } else {
        browseSliderRef.current.style.display = 'block';
        browseSliderRef.current.max = String(Math.round(maxScrollX));
        browseSliderRef.current.value = String(Math.round(activeScrollX));
      }
    }

    // 离屏 SVG 分片可见性裁剪：仅保留当前视口附近分片参与绘制，显著提升长曲谱流畅度
    if (svgChunksRef.current.length > 0) {
      const visLeftUnscaled = activeScrollX / fitScale - 650;
      const visRightUnscaled = (activeScrollX + width) / fitScale + 650;
      for (const chunk of svgChunksRef.current) {
        const shouldBeVisible = chunk.right >= visLeftUnscaled && chunk.left <= visRightUnscaled;
        if (shouldBeVisible !== chunk.visible) {
          chunk.visible = shouldBeVisible;
          chunk.el.style.visibility = shouldBeVisible ? 'visible' : 'hidden';
        }
      }
    }

    // 使用 GPU 合成层进行纵向居中、等比缩放与水平亚像素平移
    transformEl.style.transform = `translate3d(${-activeScrollX}px, ${verticalOffset}px, 0) scale(${fitScale})`;

    // 1. 当前小节高亮底色框（上下边界与曲谱纵向包络及横条严丝合缝对齐）
    if (store.snapshot.visual.showMeasureHighlight) {
      const highlight = spatial.getMeasureHighlight(beat);
      if (highlight) {
        const hx = highlight.x * fitScale - activeScrollX;
        const hw = highlight.width * fitScale;
        if (hx + hw >= -4 && hx <= width + 4) {
          ctx.fillStyle = store.snapshot.visual.highlightColor;
          ctx.fillRect(hx, stripTop, hw, stripHeight);
        }
      }
    }

    // 2. 垂直播放游标线与顶部三角指示器
    const cursorX = activeCursorX;
    if (cursorX >= -12 && cursorX <= width + 12) {
      const cursorTop = Math.max(4, stripTop);
      const cursorBottom = Math.min(height - 4, Math.max(cursorTop + 8, stripBottom));
      ctx.strokeStyle = store.snapshot.visual.cursorColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cursorX, cursorTop);
      ctx.lineTo(cursorX, cursorBottom);
      ctx.stroke();

      ctx.fillStyle = store.snapshot.visual.cursorColor;
      ctx.beginPath();
      ctx.moveTo(cursorX - 6, cursorTop - 4);
      ctx.lineTo(cursorX + 6, cursorTop - 4);
      ctx.lineTo(cursorX, cursorTop + 5);
      ctx.closePath();
      ctx.fill();
    }

    // 3. 最左侧常驻轨道名角标
    if (store.snapshot.visual.showPinnedTrackBadges && trackBadgesRef.current.length > 0) {
      ctx.font = '600 11px "Microsoft YaHei UI", "Segoe UI", sans-serif';
      ctx.textBaseline = 'middle';
      for (const badge of trackBadgesRef.current) {
        const textWidth = ctx.measureText(badge.shortName).width;
        const pillW = textWidth + 14;
        const pillH = 20;
        const x = 10;
        const badgeMinY = Math.max(6, stripTop + 2);
        const badgeMaxY = Math.min(height - pillH - 6, stripBottom - pillH - 2);
        const desiredY = verticalOffset + badge.yCenter * fitScale - pillH / 2;
        const y =
          badgeMaxY >= badgeMinY
            ? Math.min(badgeMaxY, Math.max(badgeMinY, desiredY))
            : Math.max(2, stripTop + (stripHeight - pillH) / 2);

        ctx.fillStyle = 'rgba(17, 19, 24, 0.78)';
        ctx.beginPath();
        ctx.roundRect(x, y, pillW, pillH, 5);
        ctx.fill();

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#f8fafc';
        ctx.fillText(badge.shortName, x + 7, y + pillH / 2);
      }
    }

    ctx.restore();
  }, []);

  // 初始化 AlphaTabApi 实例
  useEffect(() => {
    const hostEl = scoreHostRef.current;
    if (!hostEl) return;

    const settings = new alphaTab.Settings();
    settings.core.engine = 'svg';
    settings.core.fontDirectory = './font/';
    settings.core.enableLazyLoading = false;
    settings.core.useWorkers = false;
    settings.display.layoutMode = alphaTab.LayoutMode.Horizontal;
    settings.display.scale = 1.0;
    settings.display.padding = [28, 40, 28, 40];
    settings.player.enablePlayer = false;

    const api = new alphaTab.AlphaTabApi(hostEl, settings);
    apiRef.current = api;

    api.error.on((err) => {
      useProjectStore.setState({
        loadError: `谱面渲染失败：${err instanceof Error ? err.message : String(err)}`
      });
    });

    api.postRenderFinished.on(() => {
      const state = useProjectStore.getState();
      if (!api.boundsLookup) return;

      spatialMapRef.current = buildSpatialMap(
        api.boundsLookup,
        state.snapshot.measures,
        state.snapshot.visual.scrollMappingMode
      );

      let minSysTop = Number.POSITIVE_INFINITY;
      let maxSysBottom = 0;
      for (const sys of api.boundsLookup.staffSystems) {
        minSysTop = Math.min(minSysTop, sys.realBounds.y, sys.visualBounds.y);
        maxSysBottom = Math.max(
          maxSysBottom,
          sys.realBounds.y + sys.realBounds.h,
          sys.visualBounds.y + sys.visualBounds.h
        );
      }
      scoreHeightRef.current = Math.max(maxSysBottom, hostEl.offsetHeight);
      scoreBandRef.current =
        Number.isFinite(minSysTop) && maxSysBottom > minSysTop
          ? { top: minSysTop, bottom: maxSysBottom }
          : null;

      // 采集横向 SVG 分片盒模型供视口裁剪提速使用
      const rawSvgs = Array.from(hostEl.querySelectorAll<HTMLElement>('.at-surface-svg'));
      svgChunksRef.current = rawSvgs
        .map((el) => {
          const left = el.offsetLeft;
          const widthVal = el.offsetWidth;
          return {
            el,
            left,
            right: left + widthVal,
            visible: true
          };
        })
        .filter((chunk) => chunk.right > chunk.left);

      const firstSys = api.boundsLookup.staffSystems[0];
      const firstMasterBar = firstSys?.bars[0];
      const badges: TrackBadgeLayout[] = [];
      if (firstMasterBar && state.scoreBundle) {
        const trackSpanMap = new Map<number, { minY: number; maxY: number }>();
        for (const barBounds of firstMasterBar.bars) {
          const trackIdx = barBounds.bar.staff.track.index;
          const topY = barBounds.realBounds.y;
          const bottomY = barBounds.realBounds.y + barBounds.realBounds.h;
          const prev = trackSpanMap.get(trackIdx);
          if (!prev) {
            trackSpanMap.set(trackIdx, { minY: topY, maxY: bottomY });
          } else {
            prev.minY = Math.min(prev.minY, topY);
            prev.maxY = Math.max(prev.maxY, bottomY);
          }
        }

        for (const [trackIdx, span] of trackSpanMap.entries()) {
          const meta = state.scoreBundle.tracks.find((t) => t.index === trackIdx);
          if (meta) {
            badges.push({
              shortName: meta.shortName,
              yCenter: 0.5 * (span.minY + span.maxY)
            });
          }
        }
      }
      trackBadgesRef.current = badges;

      drawFrameAtTime(useProjectStore.getState().currentTimeSec);
    });

    return () => {
      api.destroy();
      apiRef.current = null;
      spatialMapRef.current = null;
      scoreBandRef.current = null;
      svgChunksRef.current = [];
    };
  }, [drawFrameAtTime]);

  // 曲谱、轨道过滤、谱表切换或颜色主题变化时刷新 AlphaTab 渲染
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !scoreBundle) return;

    const score = scoreBundle.unrolledScore;
    for (const track of score.tracks) {
      const mode = trackStaffModes[track.index] ?? 'both';
      for (const staff of track.staves) {
        if (staff.isPercussion) {
          staff.showStandardNotation = true;
          staff.showTablature = false;
          continue;
        }
        if (staff.isStringed) {
          staff.showTablature = mode === 'both' || mode === 'tab';
          staff.showStandardNotation = mode === 'both' || mode === 'standard';
        } else {
          staff.showStandardNotation = true;
          staff.showTablature = false;
        }
      }
    }

    const res = api.settings.display.resources;
    const staffColor = alphaTab.model.Color.fromJson(visual.staffLineColor);
    const noteColor = alphaTab.model.Color.fromJson(visual.noteAndTabColor);
    if (staffColor) {
      res.staffLineColor = staffColor;
      res.barSeparatorColor = staffColor;
    }
    if (noteColor) {
      res.mainGlyphColor = noteColor;
      res.secondaryGlyphColor = noteColor;
      res.scoreInfoColor = noteColor;
      res.barNumberColor = noteColor;
    }

    api.updateSettings();
    const renderTracks = visibleTrackIndices.length > 0 ? visibleTrackIndices : [0];
    api.renderScore(score, renderTracks);
  }, [
    scoreBundle,
    visibleTrackIndices,
    trackStaffModes,
    measures,
    visual.staffLineColor,
    visual.noteAndTabColor
  ]);

  // 切换滚谱对位模式或小节时间参数时，直接复用已有排版坐标重算空间映射
  useEffect(() => {
    const api = apiRef.current;
    if (!api?.boundsLookup || !scoreBundle) return;
    spatialMapRef.current = buildSpatialMap(
      api.boundsLookup,
      measures,
      visual.scrollMappingMode
    );
    drawFrameAtTime(useProjectStore.getState().currentTimeSec);
  }, [scoreBundle, measures, visual.scrollMappingMode, drawFrameAtTime]);

  // 来自外部（时间轴标尺定位 / 回起点 / 导入新曲谱 / 启动播放）时自动归位回视频预览画面
  useEffect(() => {
    manualScrollXRef.current = null;
    if (isDetachedRef.current) {
      isDetachedRef.current = false;
      setIsDetachedView(false);
    }
    drawFrameAtTime(useProjectStore.getState().currentTimeSec);
  }, [scoreBundle, videoPreviewSnapToken, drawFrameAtTime]);

  // 暂停态下直接订阅 currentTimeSec 变更重绘 Canvas，避免高频 React 重渲染
  useEffect(() => {
    return useProjectStore.subscribe((state, prevState) => {
      if (!state.isPlaying && state.currentTimeSec !== prevState.currentTimeSec) {
        drawFrameAtTime(state.currentTimeSec);
      }
    });
  }, [drawFrameAtTime]);

  // 窗口尺寸或外观参数变化时立即重绘并同步横条高度
  useEffect(() => {
    drawFrameAtTime(useProjectStore.getState().currentTimeSec);
  }, [
    viewportSize,
    drawFrameAtTime,
    visual.videoMode,
    visual.backdropCardColor,
    visual.overlayBackdropOpacity,
    visual.scrollMappingMode,
    visual.anchorRatio,
    visual.showMeasureHighlight,
    visual.showPinnedTrackBadges,
    visual.cursorColor,
    visual.highlightColor
  ]);

  // 60fps 播放驱动循环
  useEffect(() => {
    if (!isPlaying) return;

    manualScrollXRef.current = null;
    if (isDetachedRef.current) {
      isDetachedRef.current = false;
      setIsDetachedView(false);
    }

    let rafId = 0;
    let lastTimestamp = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTimestamp) / 1000);
      lastTimestamp = now;

      const store = useProjectStore.getState();
      const nextTime = store.currentTimeSec + dt;
      const stopTarget =
        store.auditionEndSec !== null
          ? Math.min(store.renderEndSec, store.auditionEndSec)
          : store.renderEndSec;

      if (nextTime >= stopTarget) {
        stopExternalAudio();
        useProjectStore.setState({
          currentTimeSec: stopTarget,
          isPlaying: false,
          auditionEndSec: null
        });
        drawFrameAtTime(stopTarget);
        return;
      }

      store.setCurrentTimeSec(nextTime);
      drawFrameAtTime(nextTime);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, drawFrameAtTime]);

  // 非 passive 滚轮翻谱：在曲谱视口滚轮快速左右查看段落
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl || !scoreBundle) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const store = useProjectStore.getState();
      if (store.isPlaying) {
        stopExternalAudio();
        useProjectStore.setState({ isPlaying: false, auditionEndSec: null });
      }
      const deltaPx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const base = manualScrollXRef.current ?? lastActiveScrollXRef.current;
      const next = Math.min(maxScrollXRef.current, Math.max(0, base + deltaPx * 1.15));
      manualScrollXRef.current = next;
      drawFrameAtTime(useProjectStore.getState().currentTimeSec);
    };

    stageEl.addEventListener('wheel', onWheel, { passive: false });
    return () => stageEl.removeEventListener('wheel', onWheel);
  }, [scoreBundle, drawFrameAtTime]);

  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !scoreBundle || !spatialMapRef.current) return;
    const target = e.target as HTMLElement;
    if (target.closest('.return-preview-btn') || target.closest('.score-browse-dock')) {
      return;
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // 忽略合成事件或不支持指针捕获时的异常
    }
    stageDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      baseScrollX: manualScrollXRef.current ?? lastActiveScrollXRef.current,
      moved: false
    };
  };

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = stageDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) >= 4) {
      drag.moved = true;
      setIsPanning(true);
      const store = useProjectStore.getState();
      if (store.isPlaying) {
        stopExternalAudio();
        useProjectStore.setState({ isPlaying: false, auditionEndSec: null });
      }
    }

    if (drag.moved) {
      const nextScroll = Math.min(
        maxScrollXRef.current,
        Math.max(0, drag.baseScrollX - dx)
      );
      manualScrollXRef.current = nextScroll;
      drawFrameAtTime(useProjectStore.getState().currentTimeSec);
    }
  };

  const handleStagePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = stageDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // 忽略指针释放异常
    }
    stageDragRef.current = null;
    setIsPanning(false);

    // 未拖动即视为单击谱面：按点击像素位置精准反查拍点并移动游标，同时停留在当前翻谱画面
    if (!drag.moved && spatialMapRef.current && stageRef.current) {
      const store = useProjectStore.getState();
      if (store.snapshot.initialBpm === null) return;

      if (store.isPlaying) {
        stopExternalAudio();
        useProjectStore.setState({ isPlaying: false, auditionEndSec: null });
      }

      const rect = stageRef.current.getBoundingClientRect();
      const clickLocalX = e.clientX - rect.left;
      const activeScrollX = lastActiveScrollXRef.current;
      const fitScale = lastFitScaleRef.current || 1;
      manualScrollXRef.current = activeScrollX;

      const clickedUnscaledX = (activeScrollX + clickLocalX) / fitScale;
      const clickedBeat = spatialMapRef.current.xToBeat(clickedUnscaledX);
      const targetSec = store.tempoEngine.beatToTimeSec(clickedBeat);

      store.seekToTimeSec(targetSec, { fromScoreViewport: true });
      drawFrameAtTime(targetSec);
    }
  };

  const handleReturnToVideoPreview = () => {
    manualScrollXRef.current = null;
    isDetachedRef.current = false;
    setIsDetachedView(false);
    drawFrameAtTime(useProjectStore.getState().currentTimeSec);
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const filePath = window.score2videoApi?.getPathForFile(file) || null;
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (['wav', 'mp3', 'flac', 'ogg', 'aac', 'm4a'].includes(ext)) {
      void importExternalAudioBytes(bytes, file.name, filePath, 0);
      return;
    }
    loadScoreBytes(bytes, file.name, filePath);
  };

  const isOverlayMode = visual.videoMode === 'overlayStrip';
  const parsedMetronome = (() => {
    if (!metronomeSig) return null;
    const [kind, totalStr, activeStr] = metronomeSig.split(':');
    return {
      isPreRoll: kind === 'pre',
      totalBeats: Number(totalStr) || 4,
      activeBeatIdx: Number(activeStr) || 0
    };
  })();

  return (
    <div
      ref={stageRef}
      className={`score-stage ${isOverlayMode ? 'score-stage--checkerboard' : ''} ${
        isDragOver ? 'score-stage--dragover' : ''
      } ${scoreBundle ? (isPanning ? 'score-stage--panning' : 'score-stage--browsable') : ''}`}
      style={!isOverlayMode ? { backgroundColor: visual.backgroundColor } : undefined}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      onPointerCancel={handleStagePointerUp}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => void handleDrop(e)}
    >
      {/* 透明横条模式下的自适应通栏直角衬底 */}
      {scoreBundle && isOverlayMode && (
        <div
          ref={backdropStripRef}
          className="overlay-backdrop-card"
          style={{
            backgroundColor: hexToRgba(visual.backdropCardColor, visual.overlayBackdropOpacity)
          }}
        />
      )}

      {/* 横向滚谱内容容器：通过 GPU translate3d 平滑平移 */}
      <div
        ref={scrollTransformRef}
        className="score-scroll-layer"
        style={{ visibility: scoreBundle ? 'visible' : 'hidden' }}
      >
        <div ref={scoreHostRef} className="alphatab-host" />
      </div>

      {/* 60fps 游标、小节高亮与左侧常驻轨道角标叠加画布 */}
      <canvas ref={overlayCanvasRef} className="score-overlay-canvas" />

      {/* 画面顶部视觉节拍器指示灯 */}
      {scoreBundle && parsedMetronome && (
        <div className="visual-metronome-pill">
          <span className="metronome-tag">
            {parsedMetronome.isPreRoll ? '预备拍' : '节拍'}
          </span>
          <div className="metronome-dots">
            {Array.from({ length: parsedMetronome.totalBeats }, (_, i) => {
              const isActive = i === parsedMetronome.activeBeatIdx;
              const isStrong = i === 0;
              return (
                <span
                  key={i}
                  className={`metronome-dot ${isActive ? 'is-active' : ''} ${
                    isStrong ? 'is-strong' : ''
                  }`}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* 严格前置条件：仅当用户自由浏览偏离当前时间戳对应的视频画面时才浮现“回到视频预览画面” */}
      {scoreBundle && isDetachedView && (
        <button
          type="button"
          className="return-preview-btn"
          onClick={handleReturnToVideoPreview}
          title="将曲谱视角对齐回当前游标时间戳对应的视频预览画面"
        >
          <Video size={14} />
          <span>回到视频预览画面</span>
        </button>
      )}

      {/* 曲谱自由滑动迷你进度条（仅当曲谱横向可滚动时自动显现） */}
      {scoreBundle && (
        <div className="score-browse-dock">
          <input
            ref={browseSliderRef}
            type="range"
            className="score-browse-slider"
            min={0}
            max={1000}
            defaultValue={0}
            title="左右滑动自由翻看全曲，单击谱面即可移动游标"
            onChange={(e) => {
              const store = useProjectStore.getState();
              if (store.isPlaying) {
                stopExternalAudio();
                useProjectStore.setState({ isPlaying: false, auditionEndSec: null });
              }
              manualScrollXRef.current = Number(e.target.value);
              drawFrameAtTime(useProjectStore.getState().currentTimeSec);
            }}
          />
        </div>
      )}

      {/* 尚未加载曲谱时的引导空状态 */}
      {!scoreBundle && (
        <div className="empty-stage-card">
          <h2>导入曲谱开始生成动态谱</h2>
          <p>
            支持 Guitar Pro（<code>.gp3</code> ~ <code>.gp</code>）与 MusicXML（
            <code>.musicxml</code> / <code>.xml</code> / <code>.mxl</code>），可直接拖拽文件到此处。
          </p>
          <div className="empty-stage-actions">
            <button type="button" className="btn-primary" onClick={loadDemoScore}>
              一键加载内置摇滚乐队示例曲谱
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
