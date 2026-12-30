import { Video } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type DragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createScene, type VideoSheet } from '@core/video/frame';
import { useProjectStore } from '@renderer/store/projectStore';
import { ImportScoreButton } from './ImportScoreButton';
import { VideoPreview, type PreviewHandle } from './VideoPreview';

interface Drag {
  id: number;
  start: number;
  scroll: number;
  moved: boolean;
}

export function HorizontalScoreViewport({ sheet }: { sheet: VideoSheet | null }) {
  const preview = useRef<PreviewHandle>(null);
  const slider = useRef<HTMLInputElement>(null);
  const drag = useRef<Drag | null>(null);
  const scroll = useRef(0);
  const manual = useRef<number | undefined>(undefined);
  const [dragOver, setDragOver] = useState(false);
  const [panning, setPanning] = useState(false);
  const [detached, setDetached] = useState(false);
  const score = useProjectStore(s => s.scoreBundle);
  const snapshot = useProjectStore(s => s.snapshot);
  const tempoEngine = useProjectStore(s => s.tempoEngine);
  const snap = useProjectStore(s => s.videoPreviewSnapToken);
  const scene = useMemo(() => sheet && createScene(sheet, snapshot, {
    tempoEngine, scoreEndTimeSec: tempoEngine.getScoreEndTimeSec()
  }), [sheet, snapshot, tempoEngine]);

  const show = useCallback((time: number) => {
    if (!scene) return;
    const frame = scene.at(time, manual.current);
    scroll.current = frame.scroll;
    preview.current?.show(frame);
    if (slider.current) slider.current.value = String(frame.scroll);
    if (frame.detached !== detached) setDetached(frame.detached);
  }, [scene, detached]);

  const browse = (offset?: number) => {
    if (useProjectStore.getState().isPlaying) useProjectStore.getState().togglePlay();
    manual.current = offset;
    show(useProjectStore.getState().currentTimeSec);
  };

  useLayoutEffect(() => {
    manual.current = undefined;
  }, [sheet, snap]);

  useLayoutEffect(() => {
    show(useProjectStore.getState().currentTimeSec);
    return useProjectStore.subscribe((next, prev) => {
      if (next.currentTimeSec !== prev.currentTimeSec) show(next.currentTimeSec);
    });
  }, [show, snap]);

  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = stage.current!;
    if (!scene) return;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      const view = preview.current!;
      browse(scroll.current + (view.videoX(delta) - view.videoX(0)) * 1.15);
    }
    host.addEventListener('wheel', wheel, { passive: false });
    return () => host.removeEventListener('wheel', wheel);
  }, [scene, show]);

  function start(event: ReactPointerEvent<HTMLDivElement>) {
    if (!scene || event.button || (event.target as HTMLElement).closest('button, input')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, start: event.clientX, scroll: scroll.current, moved: false };
  }

  function move(event: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId || !preview.current) return;
    if (!d.moved && Math.abs(event.clientX - d.start) < 4) return;
    if (!d.moved) setPanning(true);
    d.moved = true;
    browse(d.scroll + preview.current.videoX(d.start) - preview.current.videoX(event.clientX));
  }

  function finish(event: ReactPointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    drag.current = null;
    setPanning(false);
    if (event.type === 'pointercancel' || d.moved || !scene || snapshot.initialBpm === null) return;
    const x = preview.current!.videoX(event.clientX);
    if (x < 0 || x > scene.layout.width) return;
    browse(scroll.current);
    useProjectStore.getState().seekToTimeSec(scene.timeAt(x, scroll.current), { fromScoreViewport: true });
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void useProjectStore.getState().importDroppedFile(file);
  }

  return <div ref={stage}
    className={'score-stage' + (dragOver ? ' score-stage--dragover' : '') +
      (score ? panning ? ' score-stage--panning' : ' score-stage--browsable' : '')}
    onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}
    onDragOver={e => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={drop}>
    {scene && <VideoPreview ref={preview} scene={scene} />}
    {scene && detached && <button type="button" className="return-preview-btn" onClick={() => browse()}>
      <Video size={14} />回到视频预览画面
    </button>}
    {scene && scene.maxScroll > 2 && <div className="score-browse-dock">
      <input ref={slider} type="range" className="score-browse-slider" min={0} max={scene.maxScroll}
        defaultValue={0} step="any" aria-label="左右翻看曲谱" onChange={e => browse(Number(e.currentTarget.value))} />
    </div>}
    {!score && <div className="empty-stage-card">
      <h2>导入曲谱或打开工程</h2>
      <p>支持 Guitar Pro、MusicXML 和 .s2v 工程，也可以把文件拖到这里。</p>
      <div className="empty-stage-actions">
        <ImportScoreButton includeProject />
        <button type="button" className="btn-secondary" onClick={() => useProjectStore.getState().loadDemoScore()}>加载内置示例</button>
      </div>
    </div>}
  </div>;
}
