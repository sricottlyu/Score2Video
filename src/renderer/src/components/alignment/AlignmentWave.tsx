import { useEffect, useRef, useState } from 'react';
import { sampleWaveformColumns } from '@core/audio/waveformPeaks';
import { formatTimeMs } from '@core/timeline/timecode';
import type { ProjectStoreState } from '@renderer/store/projectStore';
import type { Editor } from './useAlignment';
import type { ReviewAudio } from './useReviewAudio';

export function AlignmentWave({ state, editor, audio }: {
  state: ProjectStoreState; editor: Editor; audio: ReviewAudio;
}) {
  const { preview, range, selected, results, anchors, pin } = editor;
  const m = results!.rows[selected - range.from];
  const peaks = state.audioAsset!.peaks;
  const [zoom, setZoom] = useState(10);
  const [center, setCenter] = useState(m.start);
  const [clicks, setClicks] = useState(false);
  // 未匹配时算法只有搜索落点，不能把该位置伪装成已找到的小节线。
  const [sec, setSec] = useState(m.missing ? '' : m.start.toFixed(3));
  const cursor = sec === '' ? NaN : Number(sec);
  const valid = cursor >= 0 && cursor < peaks.durationSec;
  const localStart = selected === range.from && selected > 0;
  const protectedFrame = range.protect && editor.snapshot.keyframes.some(k =>
    Math.abs(k.beat - editor.snapshot.measures[selected].startBeat) < 1e-8);
  const locked = localStart || protectedFrame;
  const head = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = Math.min(peaks.durationSec, zoom);
  const start = Math.max(0, Math.min(peaks.durationSec - width, center - width / 2));
  const end = start + width;
  const offset = preview?.next?.externalAudio?.offsetSec ?? state.snapshot.externalAudio!.offsetSec;

  useEffect(() => {
    const c = canvas.current!;
    const draw = () => {
      const ratio = window.devicePixelRatio || 1;
      const pixelWidth = Math.round(c.clientWidth * ratio);
      const pixelHeight = Math.round(c.clientHeight * ratio);
      if (!pixelWidth || !pixelHeight) return;
      if (c.width !== pixelWidth) c.width = pixelWidth;
      if (c.height !== pixelHeight) c.height = pixelHeight;
      const header = Math.round(22 * ratio);
      const middle = (header + c.height) / 2;
      const amplitude = (c.height - header) * .46;
      const ctx = c.getContext('2d')!;
      const px = c.width / width;
      const data = sampleWaveformColumns(peaks, { viewStartSec: start, audioOffsetSec: 0, pxPerSec: px, columnCount: c.width });
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.fillStyle = '#378aaa';
      for (let i = 0; i < c.width; i++) {
        ctx.fillRect(i, middle - data[i * 2 + 1] * amplitude, 1, Math.max(1, (data[i * 2 + 1] - data[i * 2]) * amplitude));
      }
      ctx.font = 'bold ' + (12 * ratio) + 'px "Microsoft YaHei UI", sans-serif';
      const lines: { bar: number; x: number; color: string }[] = [];
      results?.rows.forEach((match, i) => {
        if (match.missing) return;
        const bar = i + range.from;
        const t = preview?.tempo ? preview.tempo.beatToTimeSec(preview.tempo.getBarStartBeat(bar)) - offset : match.start;
        const x = (t - start) * px;
        if (x < 0 || x > c.width) return;
        if (match.gap) {
          ctx.fillStyle = '#ac8fff40';
          ctx.fillRect(x - match.gap * px, 0, match.gap * px, c.height);
        }
        const color = selected === bar ? '#fff' : match.quality < .55 ? '#fbbf24' : '#64efc6';
        ctx.fillStyle = color;
        ctx.fillRect(Math.round(x), header, Math.ceil(ratio), c.height - header);
        lines.push({ bar, x, color });
      });
      // 缩到全曲时仍优先标出所选小节，隐藏互相覆盖的次要编号。
      const labelWidth = ctx.measureText('第 ' + range.to + ' 小节').width + 10 * ratio;
      const labelX = (x: number) => Math.min(x + 4 * ratio, c.width - labelWidth);
      const focus = lines.find(l => l.bar === selected);
      let next = 0;
      for (const { bar, x, color } of lines) {
        const tx = labelX(x);
        if (bar !== selected && (tx < next || (focus && Math.abs(tx - labelX(focus.x)) < labelWidth))) continue;
        ctx.fillStyle = color;
        ctx.fillText('第 ' + (bar + 1) + ' 小节', tx, 16 * ratio);
        next = tx + labelWidth;
      }
      if (valid) {
        ctx.fillStyle = '#ffae3d';
        ctx.fillRect(Math.round((cursor - start) * px - ratio), header, 2 * ratio, c.height - header);
      }
    };
    const observer = new ResizeObserver(draw);
    observer.observe(c);
    return () => observer.disconnect();
  }, [cursor, valid, selected, results, range, start, width, peaks, preview, offset]);

  function listen(mode: 'wave' | 'point') {
    const from = mode === 'point' ? cursor : start;
    // 选点紧靠右边缘时把视野移过去，留足试听空间。
    const origin = mode === 'point' && (from < start || end - from < Math.min(2, width / 2))
      ? Math.max(0, Math.min(peaks.durationSec - width, from - width * .2)) : start;
    if (origin !== start) setCenter(origin + width / 2);
    audio.listenRecording(mode, from, origin + width, clicks, t => {
      if (head.current) head.current.style.left = ((t - origin) / width) * 100 + '%';
    });
  }

  return <>
    <div className="alignment-row wave-actions">
      <b>录音</b>
      <button className="btn-secondary btn-xs" onClick={() => listen('wave')}>
        {audio.playing === 'wave' ? '停止试听' : '听这段录音'}
      </button>
      <button className="btn-secondary btn-xs" disabled={!valid} onClick={() => listen('point')}>
        {audio.playing === 'point' ? '停止试听' : '从橙线听'}
      </button>
      {preview?.next && <label><input type="checkbox" checked={clicks}
        onChange={e => { audio.stop(); setClicks(e.target.checked); }}/> 加节拍</label>}
      <small>{m.missing ? '尚未定位。点波形标出本小节的第一拍。' : '点波形移动橙线，对准本小节的第一拍。'}</small>
    </div>
    <div className="alignment-wave">
      <canvas ref={canvas} aria-label="候选小节线与录音波形"
        onPointerDown={e => {
          if (e.button !== 0) return;
          audio.stop();
          const rect = e.currentTarget.getBoundingClientRect();
          setSec((start + width * (e.clientX - rect.left) / rect.width).toFixed(3));
        }} />
      {(audio.playing === 'wave' || audio.playing === 'point') && <div className="alignment-head" ref={head}/>}
    </div>
    <div className="alignment-row wave-range">
      <small>{formatTimeMs(start)}</small>
      <input type="range" min="0" max={peaks.durationSec} step=".01" value={center} aria-label="查看录音位置"
        onChange={e => { audio.stop(); setCenter(Number(e.target.value)); }} />
      <small>{formatTimeMs(end)}</small>
      <select aria-label="波形范围" value={zoom} onChange={e => {
        audio.stop();
        if (valid && cursor >= start && cursor <= end) setCenter(cursor);
        setZoom(Number(e.target.value));
      }}>
        {[2, 5, 10, 30, 60].map(s => <option key={s} value={s}>{s} 秒</option>)}
        <option value={peaks.durationSec}>全曲</option>
      </select>
    </div>
    <div className="alignment-row wave-pin">
      <label>第 {selected + 1} 小节起点
        <input type="number" className="wide" min="0" step=".001" value={sec} placeholder="请选点"
          onChange={e => { audio.stop(); setSec(e.target.value); }}/> 秒
      </label>
      <button className="btn-secondary btn-xs" disabled={locked || !valid}
        onClick={() => pin(cursor)}>{locked ? '已保护' : '锁定起点并重算'}</button>
      {!locked && anchors[selected] !== undefined &&
        <button className="btn-secondary btn-xs" onClick={() => pin(null)}>解除锁定</button>}
      <small>{localStart ? '选段起点接着前一小节，需向前扩大范围才能修改。' :
        protectedFrame ? '取消上方的关键帧保护后可修改。' :
        valid ? '橙线 ' + formatTimeMs(cursor) : '按录音文件的时间选点'}</small>
    </div>
  </>;
}
