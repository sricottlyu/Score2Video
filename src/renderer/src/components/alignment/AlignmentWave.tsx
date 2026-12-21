import { useEffect, useRef, useState } from 'react';
import { sampleWaveformColumns } from '@core/audio/waveformPeaks';
import { formatTimeMs } from '@core/timeline/timecode';
import { PlaybackClock } from '@renderer/audio/playbackClock';
import { deriveTiming } from '@renderer/store/projectEdits';
import type { ProjectStoreState } from '@renderer/store/projectStore';
import type { Editor } from './useAlignment';

export function AlignmentWave({ state, editor, cursor, pick }: {
  state: ProjectStoreState; editor: Editor; cursor: number; pick: (time: number) => void;
}) {
  const { preview, range, selected, results, score } = editor;
  const peaks = state.audioAsset!.peaks;
  const [zoom, setZoom] = useState(10);
  const [center, setCenter] = useState(cursor);
  const [playing, setPlaying] = useState(false);
  const [warning, setWarning] = useState('');
  const head = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = Math.min(peaks.durationSec, zoom);
  const start = Math.max(0, Math.min(peaks.durationSec - width, center - width / 2));
  const end = start + width;
  const offset = preview?.next?.externalAudio?.offsetSec ?? state.snapshot.externalAudio!.offsetSec;

  useEffect(() => {
    const c = canvas.current!;
    const ctx = c.getContext('2d')!;
    const px = c.width / width;
    const data = sampleWaveformColumns(peaks, { viewStartSec: start, audioOffsetSec: 0, pxPerSec: px, columnCount: c.width });
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#378aaa';
    for (let i = 0; i < c.width; i++) {
      ctx.fillRect(i, 87 - data[i * 2 + 1] * 52, 1, Math.max(1, (data[i * 2 + 1] - data[i * 2]) * 52));
    }
    ctx.font = 'bold 16px "Segoe UI"';
    results?.rows.forEach((m, i) => {
      if (m.missing) return;
      const bar = i + range.from;
      const t = preview?.tempo ? preview.tempo.beatToTimeSec(preview.tempo.getBarStartBeat(bar)) - offset : m.start;
      const x = (t - start) * px;
      if (x < -50 || x > c.width + 5) return;
      if (m.gap) {
        ctx.fillStyle = '#ac8fff40';
        ctx.fillRect(x - m.gap * px, 0, m.gap * px, c.height);
      }
      ctx.fillStyle = selected === bar ? '#fff' : m.quality < .55 ? '#fbbf24' : '#64efc6';
      ctx.fillText('M' + (bar + 1), x + 6, 23);
      ctx.fillRect(x, 0, 2, c.height);
    });
    ctx.fillStyle = '#ffae3d';
    ctx.fillRect((cursor - start) * px - 1, 28, 3, c.height - 28);
  }, [cursor, selected, results, range, start, width, peaks, preview, offset]);

  // 在隔离的状态副本上走原播放时钟，退出不动工程游标，也不把试听写进自动保存。
  useEffect(() => {
    if (!playing) return;
    const draft = preview?.next ?? state.snapshot;
    const snapshot = { ...draft, countInEnabled: false,
      externalAudio: { ...draft.externalAudio!, enabled: true },
      sound: { ...draft.sound, enabled: false, songMode: preview?.next ? 'audio' as const : 'off' as const } };
    const timing = deriveTiming(snapshot);
    const session = { ...state, ...timing, scoreBundle: score, snapshot };
    const clock = new PlaybackClock(() => session, setWarning);
    const stop = Math.min(end + offset, timing.effectiveAudioWindow!.endSec);
    let frame = 0;
    const tick = () => {
      const current = clock.read();
      if (current >= stop) return setPlaying(false);
      if (head.current) head.current.style.left = ((current - offset - start) / width) * 100 + '%';
      frame = requestAnimationFrame(tick);
    };
    clock.start(Math.max(start + offset, timing.effectiveAudioWindow!.startSec), stop);
    tick();
    return () => { cancelAnimationFrame(frame); clock.release(); };
  }, [playing, width, start, end, offset, state, preview, score]);

  return <>
    <div className="alignment-wave">
      <canvas ref={canvas} width="960" height="150" aria-label="候选小节线与录音波形"
        onPointerDown={e => {
          setPlaying(false);
          const rect = e.currentTarget.getBoundingClientRect();
          pick(start + width * (e.clientX - rect.left) / rect.width);
        }} />
      {playing && <div className="alignment-head" ref={head}/>}
    </div>
    <div className="alignment-row">
      <small>{formatTimeMs(start)}</small>
      <input type="range" min="0" max={peaks.durationSec} step=".01" value={center} aria-label="查看录音位置"
        onChange={e => { setPlaying(false); setCenter(Number(e.target.value)); }} />
      <small>{formatTimeMs(end)}</small>
      <select aria-label="波形范围" value={zoom} onChange={e => setZoom(Number(e.target.value))}>
        {[2, 5, 10, 30, 60].map(s => <option key={s} value={s}>{s} 秒</option>)}
        <option value={peaks.durationSec}>全曲</option>
      </select>
      <button className="btn-secondary btn-xs" onClick={() => setPlaying(!playing)}>
        {playing ? '停止试听' : preview?.next ? '试听录音与节拍' : '试听录音'}
      </button>
    </div>
    {warning && <small>{warning}</small>}
  </>;
}
