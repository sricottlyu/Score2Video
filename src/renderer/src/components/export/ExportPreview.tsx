import { Pause, Play, SkipBack, StepBack, StepForward } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { PreparedMix } from '@core/audio/mixPlan';
import type { ProjectTiming } from '@core/project/projectTiming';
import { formatTimeMs } from '@core/timeline/timecode';
import type { VideoScene } from '@core/video/frame';
import { frameCount } from '@core/video/frameCount';
import { PlaybackClock } from '@renderer/audio/playbackClock';
import { useProjectStore } from '@renderer/store/projectStore';
import { VideoPreview } from '../VideoPreview';

interface PreviewProps {
  scene: VideoScene | null;
  timing: ProjectTiming;
  start: number;
  end: number;
  mix?: PreparedMix;
  busy: boolean;
}

export function ExportPreview({ scene, timing, start, end, mix, busy }: PreviewProps) {
  const [time, setTime] = useState(start);
  const [playing, setPlaying] = useState(false);
  const [warning, setWarning] = useState('');
  const snapshot = useProjectStore(s => s.snapshot);
  const scoreBundle = useProjectStore(s => s.scoreBundle);
  const audioAsset = useProjectStore(s => s.audioAsset);
  const { fps, kind } = snapshot.output;
  const lastFrame = Math.max(0, frameCount(end - start, fps) - 1);
  const index = Math.max(0, Math.min(lastFrame, Math.floor((time - start) * fps + 1e-7)));
  const display = kind === 'wav' ? time : start + index / fps;

  // 试听不借用工作台的播放位置。复用导出的演奏事件，设备补偿只影响本地显示。
  const clock = useMemo(() => new PlaybackClock(() => ({
    ...timing, snapshot, scoreBundle, audioAsset: mix?.recording ? audioAsset : null, plan: mix?.plan
  }), setWarning), [timing, snapshot, scoreBundle, audioAsset, mix]);

  useEffect(() => {
    setPlaying(false);
    setWarning('');
    return () => clock.release();
  }, [clock]);

  useEffect(() => { setTime(start); }, [start, end]);
  useEffect(() => {
    if (!playing || busy) {
      clock.stop();
      if (busy) setPlaying(false);
      return;
    }
    let id: number;
    function tick() {
      const next = clock.read();
      setTime(Math.min(end, next));
      if (next >= end) setPlaying(false);
      else id = requestAnimationFrame(tick);
    }
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [clock, playing, end, busy]);

  function seek(value: number) {
    setPlaying(false);
    setTime(Math.min(end, Math.max(start, value)));
  }
  function toggle() {
    if (!playing) {
      const value = time >= end ? start : time;
      setTime(value);
      clock.start(value, end);
    }
    setPlaying(!playing);
  }
  return <>
    <div className="export-screen">
      {scene ? <VideoPreview scene={scene} time={display} /> : <span>暂时没有可显示的谱面</span>}
      {warning && <div className="preview-warning">{warning}</div>}
    </div>
    <div className="export-player">
      <div className="export-playback">
        <button className="icon-btn" title="回到入点" onClick={() => seek(start)}><SkipBack size={14} /></button>
        <button className="icon-btn" title="上一帧" disabled={index === 0}
          onClick={() => seek(start + (index - 1) / fps)}><StepBack size={14} /></button>
        <button className="icon-btn export-play" title={playing ? '暂停试听' : '播放选段'} disabled={!mix || busy}
          onClick={toggle}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
        <button className="icon-btn" title="下一帧" disabled={index >= lastFrame}
          onClick={() => seek(start + (index + 1) / fps)}><StepForward size={14} /></button>
        <time>{formatTimeMs(time)}　/　{formatTimeMs(end)}</time>
      </div>
      <input aria-label="定位导出预览" type="range" min={start} max={end} step="any" value={time}
        onChange={e => seek(e.currentTarget.valueAsNumber)} />
    </div>
  </>;
}
