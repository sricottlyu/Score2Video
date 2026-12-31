import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, type Ref } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { floorIndex } from '@core/floorIndex';
import { buildSpatialMap } from '@core/spatial/spatialMap';
import { backdrop, drawOverlay } from '@core/video/overlays';
import type { VideoFrame, VideoScene, VideoSheet } from '@core/video/frame';
import type { ScoreChunk } from '@core/video/sheet';
import { useProjectStore } from '@renderer/store/projectStore';
import { engrave } from './scoreLayout';
import '../styles/video.css';

// 仅轨道、谱表和谱色影响排版。拍号和对位模式变化只需用原来的坐标重建查询表。
export function useVideoSheet(): VideoSheet | null {
  const { score, tracks, staves, measures, staff, notes, mode } = useProjectStore(useShallow(
    ({ scoreBundle, snapshot: s }) => ({
      score: scoreBundle, tracks: s.visibleTrackIndices, staves: s.trackStaffModes, measures: s.measures,
      staff: s.visual.staffLineColor, notes: s.visual.noteAndTabColor, mode: s.visual.scrollMappingMode
    })
  ));
  const result = useMemo(() => {
    if (!score) return null;
    try {
      return engrave(score, tracks, staves, staff, notes);
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    }
  }, [score, tracks, staves, staff, notes]);
  useEffect(() => {
    if (result instanceof Error) useProjectStore.setState({ loadError: '谱面渲染失败：' + result.message });
  }, [result]);
  return useMemo(() => {
    if (!result || result instanceof Error) return null;
    const { bounds, ...sheet } = result;
    return { ...sheet, map: buildSpatialMap(bounds, measures, mode).data };
  }, [result, measures, mode]);
}

// 两侧各预留半屏，只有越过谱片边界时才增删节点。整首曲子始终只保留矢量字符串。
function notationWindow(host: HTMLDivElement, chunks: ScoreChunk[]) {
  const parser = new DOMParser();
  const mounted = new Map<number, Element>();
  return (x: number, width: number) => {
    const left = x - width / 2;
    const right = x + width * 1.5;
    const start = floorIndex(chunks, left, c => c.x);
    for (const [i, element] of mounted) {
      if (i < start || chunks[i].x >= right) {
        element.remove();
        mounted.delete(i);
      }
    }
    for (let i = start; i < chunks.length && chunks[i].x < right; i++) {
      if (mounted.has(i)) continue;
      const chunk = chunks[i];
      const svg = parser.parseFromString(chunk.svg, 'image/svg+xml').documentElement;
      if (svg.localName !== 'svg') throw new Error('无法显示谱面，请重新载入曲谱。');
      svg.setAttribute('width', String(chunk.width));
      svg.setAttribute('height', String(chunk.height));
      svg.setAttribute('style', 'position:absolute;left:' + chunk.x + 'px;top:' + chunk.y + 'px');
      mounted.set(i, host.appendChild(document.importNode(svg, true)));
    }
  };
}

export interface PreviewHandle {
  show(frame: VideoFrame): void;
  videoX(clientX: number): number;
}

// 导出窗口只传时间，工作台通过句柄更新播放帧。两种视图使用相同的谱片和叠加绘制。
export function VideoPreview({ scene, time, ref }: { scene: VideoScene; time?: number; ref?: Ref<PreviewHandle> }) {
  const host = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const highlight = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const notation = useRef<HTMLDivElement>(null);
  const drawScore = useRef<ReturnType<typeof notationWindow>>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const last = useRef<VideoFrame | null>(null);
  const ratio = useRef(1);
  const { layout: l, sheet, visual } = scene;
  const bg = backdrop(scene);

  useLayoutEffect(() => {
    const el = notation.current!;
    drawScore.current = notationWindow(el, sheet.chunks);
    return () => el.replaceChildren();
  }, [sheet.chunks]);

  const show = useCallback((frame: VideoFrame) => {
    last.current = frame;
    const canvas = overlay.current;
    const score = layer.current;
    const bar = highlight.current;
    if (!canvas || !score || !bar) return;
    bar.hidden = !frame.highlight;
    if (frame.highlight) {
      bar.style.width = frame.highlight.width + 'px';
      bar.style.transform = 'translate3d(' + frame.highlight.x + 'px,0,0)';
    }
    drawScore.current?.(frame.shift / l.scale, l.width / l.scale);
    score.style.transform = 'translate3d(' + -frame.shift + 'px,' + l.y + 'px,0) scale(' + l.scale + ')';
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(canvas.width / l.width, 0, 0, canvas.height / l.height, 0, 0);
    ctx.clearRect(0, 0, l.width, l.height);
    drawOverlay(ctx, scene, frame);
  }, [l, scene]);

  useImperativeHandle(ref, () => ({
    show, videoX: clientX => (clientX - surface.current!.getBoundingClientRect().left) / ratio.current
  }), [show]);

  useLayoutEffect(() => {
    if (time !== undefined) show(scene.at(time));
  }, [scene, time, show]);

  const redraw = useRef(show);
  useLayoutEffect(() => { redraw.current = show; }, [show]);

  useLayoutEffect(() => {
    const parent = host.current!;
    const resize = () => {
      const canvas = overlay.current!;
      const r = ratio.current = Math.max(.001, Math.min(parent.clientWidth / l.width, parent.clientHeight / l.height));
      surface.current!.style.transform = 'translate(-50%, -50%) scale(' + r + ')';
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(l.width * r * dpr));
      canvas.height = Math.max(1, Math.round(l.height * r * dpr));
      if (last.current) redraw.current(last.current);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [l.width, l.height]);

  return <div className="video-preview" ref={host}>
    <div ref={surface} className={'video-surface' + (visual.videoMode === 'overlayStrip' ? ' score-stage--checkerboard' : '')}
      style={{ width: l.width, height: l.height }}>
      <div className="overlay-backdrop-card" style={{ backgroundColor: bg.color, top: bg.top, height: bg.height }} />
      <div className="measure-underlay" ref={highlight}
        style={{ backgroundColor: visual.highlightColor, top: l.top, height: l.bottom - l.top }} />
      <div className="score-scroll-layer" ref={layer}>
        <div className="alphatab-host" ref={notation} style={{ fontSize: sheet.fontSize }} />
      </div>
      <canvas ref={overlay} className="score-overlay-canvas" />
    </div>
    {l.reduced && <span className="video-fit-note">已缩小至 {Math.round(l.scale / l.unit * 100)}% 以完整显示谱面</span>}
  </div>;
}
