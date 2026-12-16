import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import * as alphaTab from '@coderline/alphatab';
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

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(255,255,255,${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * 60fps 横向滚动曲谱预览视口：
 * 集成 AlphaTabApi 水平排版、三段式平滑摄像机、Canvas 高亮与游标叠加层、常驻轨道角标与透明横条预览
 */
export function HorizontalScoreViewport() {
  const stageRef = useRef<HTMLDivElement>(null);
  const scoreHostRef = useRef<HTMLDivElement>(null);
  const scrollTransformRef = useRef<HTMLDivElement>(null);
  const backdropStripRef = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const apiRef = useRef<alphaTab.AlphaTabApi | null>(null);
  const spatialMapRef = useRef<SpatialMap | null>(null);
  const trackBadgesRef = useRef<TrackBadgeLayout[]>([]);
  const scoreHeightRef = useRef<number>(0);
  const scoreBandRef = useRef<{ top: number; bottom: number } | null>(null);

  const [viewportSize, setViewportSize] = useState({ width: 1000, height: 480 });
  const viewportSizeRef = useRef({ width: 1000, height: 480 });
  const [isDragOver, setIsDragOver] = useState(false);

  const scoreBundle = useProjectStore((s) => s.scoreBundle);
  const visibleTrackIndices = useProjectStore((s) => s.snapshot.visibleTrackIndices);
  const trackStaffModes = useProjectStore((s) => s.snapshot.trackStaffModes);
  const measures = useProjectStore((s) => s.snapshot.measures);
  const visual = useProjectStore((s) => s.snapshot.visual);
  const countInEnabled = useProjectStore((s) => s.snapshot.countInEnabled);
  const countInBars = useProjectStore((s) => s.snapshot.countInBars);
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const currentTimeSec = useProjectStore((s) => s.currentTimeSec);
  const tempoEngine = useProjectStore((s) => s.tempoEngine);
  const loadScoreBytes = useProjectStore((s) => s.loadScoreBytes);
  const importExternalAudioBytes = useProjectStore((s) => s.importExternalAudioBytes);
  const loadDemoScore = useProjectStore((s) => s.loadDemoScore);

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

  // 绘制当前帧的游标线、小节高亮框、左侧常驻轨道角标，并更新谱面 translate3d 偏移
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
    const viewport = computePlayheadViewport({
      scoreX,
      startScoreX: spatial.startScoreX * fitScale,
      endScoreX: spatial.endScoreX * fitScale,
      totalScoreWidth: spatial.totalWidth * fitScale,
      viewportWidth: width,
      anchorRatio: store.snapshot.visual.anchorRatio,
      musicTimeSec: timeSec,
      scoreEndTimeSec: store.scoreEndTimeSec
    });

    // 使用 GPU 合成层进行纵向居中、等比缩放与水平亚像素平移
    transformEl.style.transform = `translate3d(${-viewport.scrollX}px, ${verticalOffset}px, 0) scale(${fitScale})`;

    // 1. 当前小节高亮底色框（上下边界与曲谱纵向包络及横条严丝合缝对齐）
    if (store.snapshot.visual.showMeasureHighlight) {
      const highlight = spatial.getMeasureHighlight(beat);
      if (highlight) {
        ctx.fillStyle = store.snapshot.visual.highlightColor;
        ctx.fillRect(
          highlight.x * fitScale - viewport.scrollX,
          stripTop,
          highlight.width * fitScale,
          stripHeight
        );
      }
    }

    // 2. 垂直播放游标线与顶部三角指示器（锚定在曲谱带上下边界，避免单轨横条外刺出）
    const cursorX = viewport.cursorX;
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

    // 3. 最左侧常驻轨道名角标（限制在横条垂直包络范围内）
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
    // 预览改为主线程排版，规避 Electron file:// 离线打包模式下模块 Worker 脚本探测报错
    settings.core.useWorkers = false;
    settings.display.layoutMode = alphaTab.LayoutMode.Horizontal;
    settings.display.scale = 1.0;
    settings.display.padding = [28, 40, 28, 40];
    settings.player.enablePlayer = false;

    const api = new alphaTab.AlphaTabApi(hostEl, settings);
    apiRef.current = api;

    // 透出渲染器错误到界面，避免异常导致静默空白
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

      // 按真实 track.index 聚合所有谱表纵向包围盒（兼容大谱表键盘等双谱表乐器）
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

  // 切换滚谱对位模式或小节时间参数时，直接复用已有排版坐标重算空间映射，无需重排 SVG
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

  // 切换全屏/透明横条模式或横条底色时（即使处于播放态）立即重算同步横条纵高
  useEffect(() => {
    drawFrameAtTime(useProjectStore.getState().currentTimeSec);
  }, [visual.videoMode, visual.backdropCardColor, visual.overlayBackdropOpacity, drawFrameAtTime]);

  // 暂停、拖动进度条或窗口尺寸变化时立即重绘对应时间帧
  useEffect(() => {
    if (!isPlaying) {
      drawFrameAtTime(currentTimeSec);
    }
  }, [
    isPlaying,
    currentTimeSec,
    viewportSize,
    drawFrameAtTime,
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

  // 计算当前顶部视觉节拍器状态
  const metronomeState = (() => {
    if (!scoreBundle) return null;
    if (currentTimeSec < 0 && countInEnabled) {
      const countIn = tempoEngine.computeCountInWindow(countInBars);
      const openingBar = measures[0];
      const num = openingBar?.numerator ?? 4;
      const den = openingBar?.denominator ?? 4;
      const beatsPerBar = Math.max(1, Math.round(num * (4 / den)));
      const openingBpm = tempoEngine.bpmAtBeat(0);
      const secPerPulse = 60 / openingBpm / (den === 8 ? 2 : 1);
      const elapsedInPre = currentTimeSec - countIn.preStartSec;
      const activeBeatIdx = Math.max(0, Math.floor(elapsedInPre / secPerPulse)) % num;
      return { totalBeats: Math.max(1, num), activeBeatIdx, isPreRoll: true, beatsPerBar };
    }

    const beat = tempoEngine.timeSecToBeat(Math.max(0, currentTimeSec));
    const currentMeasure =
      measures.find(
        (m) => beat >= m.startBeat - 1e-5 && beat < m.startBeat + m.durationBeats - 1e-5
      ) ?? measures[0];
    if (!currentMeasure) return null;

    const beatOffset = Math.max(0, beat - currentMeasure.startBeat);
    const pulseUnit = currentMeasure.durationBeats / Math.max(1, currentMeasure.numerator);
    const activeBeatIdx = Math.min(
      currentMeasure.numerator - 1,
      Math.floor(beatOffset / Math.max(0.05, pulseUnit))
    );
    return { totalBeats: currentMeasure.numerator, activeBeatIdx, isPreRoll: false };
  })();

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
      void importExternalAudioBytes(bytes, file.name, filePath);
      return;
    }
    loadScoreBytes(bytes, file.name, filePath);
  };

  const isOverlayMode = visual.videoMode === 'overlayStrip';

  return (
    <div
      ref={stageRef}
      className={`score-stage ${isOverlayMode ? 'score-stage--checkerboard' : ''} ${
        isDragOver ? 'score-stage--dragover' : ''
      }`}
      style={!isOverlayMode ? { backgroundColor: visual.backgroundColor } : undefined}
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
      {scoreBundle && metronomeState && (
        <div className="visual-metronome-pill">
          <span className="metronome-tag">
            {metronomeState.isPreRoll ? '预备拍' : '节拍'}
          </span>
          <div className="metronome-dots">
            {Array.from({ length: metronomeState.totalBeats }, (_, i) => {
              const isActive = i === metronomeState.activeBeatIdx;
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
