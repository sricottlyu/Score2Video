import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { middleGap, middlePlan, type Marks, type MiddlePlan } from '@core/alignment/middleFill';
import type { Match } from '@core/alignment/guide';
import type { EdgePlan } from '@core/alignment/edgeFill';
import { EdgeGhost } from './EdgeGhost';
import { Crosshair, Pause, Play, ZoomIn, ZoomOut } from 'lucide-react';
import { formatTimeMs } from '@core/timeline/timecode';
import type { DecodedExternalAudio } from '@renderer/audio/externalAudioPlayer';
import type { ProjectStoreState } from '@renderer/store/projectStore';
import { drawReviewWave } from './drawReviewWave';
import { MIN_SPAN, type WaveView } from './reviewTimeline';
import type { Editor } from './useAlignment';
import type { ReviewAudio } from './useReviewAudio';
import { useWaveView } from './useWaveView';

function PlayPosition({ audio, select }: { audio: ReviewAudio; select: (index: number) => void }) {
  const { progress, timeline } = audio;
  const [frame, setFrame] = useState(progress.read);
  useLayoutEffect(() => progress.subscribe(setFrame), [progress]);
  const pos = frame?.location;
  const time = frame?.seconds;
  if (!frame) return <small>点波形选起点 · 拖动或双指滑动平移 · 捏合或 Ctrl + 滚轮缩放</small>;
  return <div className="review-position">
    {time !== undefined && <time>{formatTimeMs(time)}</time>}
    <strong>{!pos ? '暂无匹配' : (timeline.estimated && time !== undefined ? '估计 ' : '') +
      '第 ' + (pos.index + 1) + ' 小节 · ' + (pos.holding ? '停留' : '第 ' + pos.pulse + ' 拍')}</strong>
    {time !== undefined && <button className="btn-secondary btn-xs" disabled={!pos} aria-label="定位到当前小节"
      title="定位到当前小节，切换编辑目标" onClick={() => pos && select(pos.index)}><Crosshair size={14}/>定位此节</button>}
  </div>;
}

function Head({ progress, view }: { progress: ReviewAudio['progress']; view: WaveView }) {
  const line = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => progress.subscribe(frame => {
    const t = frame?.seconds;
    const el = line.current!;
    el.hidden = t === undefined || t < view.start || t > view.start + view.span;
    if (!el.hidden) el.style.left = (t! - view.start) / view.span * 100 + '%';
  }), [progress, view.start, view.span]);
  return <div ref={line} className="alignment-head" hidden/>;
}

function useCanvas(canvas: RefObject<HTMLCanvasElement | null>, draw: (c: HTMLCanvasElement) => void) {
  useLayoutEffect(() => {
    const el = canvas.current!;
    const observer = new ResizeObserver(() => draw(el));
    observer.observe(el);
    return () => observer.disconnect();
  }, [canvas, draw]);
}

function Overview({ asset, progress, view, pan, cursor, plan }: {
  plan?: EdgePlan | MiddlePlan;
  asset: DecodedExternalAudio; progress: ReviewAudio['progress']; view: WaveView; pan: (time: number) => void; cursor: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const duration = asset.peaks.durationSec;
  useCanvas(canvas, useCallback(c => drawReviewWave(c, asset, { start: 0, span: duration }), [asset, duration]));
  return <div className="wave-overview" title="全曲总览 · 点击或拖动浏览录音">
    <canvas ref={canvas}/>
    <EdgeGhost plan={plan} view={{ start: 0, span: duration }}/>
    <div className="wave-window" style={{ left: view.start / duration * 100 + '%', width: view.span / duration * 100 + '%' }}/>
    {Number.isFinite(cursor) && <div className="orange-line" style={{ left: cursor / duration * 100 + '%' }}/>}
    <Head progress={progress} view={{ start: 0, span: duration }}/>
    <input type="range" min="0" max={duration} step="any" aria-label="浏览全曲录音"
      value={view.start + view.span / 2} onChange={e => pan(e.target.valueAsNumber)}/>
  </div>;
}

export function AlignmentWave({ state, editor, audio, plan, closeEdge }: {
  plan?: EdgePlan; closeEdge: () => void; state: ProjectStoreState; editor: Editor; audio: ReviewAudio;
}) {
  const { preview, range, selected, results, anchors, pin } = editor;
  const m = results!.rows[selected - range.from];
  const asset = state.audioAsset!;
  const duration = asset.peaks.durationSec;
  const [clicks, setClicks] = useState(false);
  // 保存在缺失行本身上：换小节仍可分段参考，重算不复用旧行，撤回后原行可恢复。
  const [points, setPoints] = useState(() => new Map<Match, string>());
  const gap = useMemo(() => middleGap(results!, range.from, selected), [results, range.from, selected]);
  const marks = useMemo(() => {
    const out: Marks = {};
    if (gap) for (let i = gap.left + 1; i < gap.right; i++) {
      const text = points.get(results!.rows[i - range.from]);
      if (text !== undefined) out[i] = text;
    }
    return out;
  }, [points, gap, range.from, results]);
  const [opened, open] = useState<Match>();
  useLayoutEffect(() => { if (plan) open(undefined); }, [plan]);
  const leftRow = gap && results!.rows[gap.left - range.from];
  const trial = useMemo(() => {
    if (!gap || opened !== leftRow) return;
    try { return { plan: middlePlan(editor.snapshot, range, results!, selected, marks, editor.waits) }; }
    catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  }, [gap, opened, leftRow, editor.snapshot, range, results, selected, marks, editor.waits]);
  const overlay = trial ? trial.plan : plan;
  const [raw, setRaw] = useState('');
  const sec = gap ? (points.get(m) ?? '') : raw;
  useLayoutEffect(() => setRaw(m.missing ? '' : m.start.toFixed(3)), [selected, m]);
  const setSec = useCallback((value: string) => {
    if (!gap) return setRaw(value);
    setPoints(prev => { const next = new Map(prev); if (value) next.set(m, value); else next.delete(m); return next; });
  }, [gap, m]);
  const cursor = sec === '' ? NaN : Number(sec);
  const { progress, timeline, playing, stop, bounds } = audio;
  const valid = cursor >= bounds.start - .0005 && cursor < bounds.end;
  const pick = useCallback((time: number) => {
    stop();
    setSec(time.toFixed(3));
  }, [stop, setSec]);
  const guideTime = gap ? results!.rows[gap.left - range.from].start +
    (results!.rows[gap.right - range.from].start - results!.rows[gap.left - range.from].start) *
      (selected - gap.left) / (gap.right - gap.left) : m.start;
  const { canvas, view, follow, setFollow, pan, zoom, frameRange } =
    useWaveView(duration, editor.waveSpan, selected, guideTime, progress, pick);
  const shown = useRef<EdgePlan['side']>(undefined);
  useLayoutEffect(() => {
    if (!plan) { shown.current = undefined; return; }
    if (shown.current !== plan.side && plan.filled.length) {
      shown.current = plan.side;
      frameRange(plan.filled[0].start, plan.filled.at(-1)!.end);
    }
  }, [frameRange, plan]);
  const rangeKey = trial && gap ? gap.left + ':' + gap.right : undefined;
  const seen = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (!rangeKey) { seen.current = undefined; return; }
    if (trial?.plan && seen.current !== rangeKey) {
      seen.current = rangeKey;
      frameRange(trial.plan.start, trial.plan.end);
    }
  }, [rangeKey, trial, frameRange]);
  const { start, span } = view;
  const localStart = selected === range.from && selected > 0;
  const protectedFrame = range.protect && editor.snapshot.keyframes.some(k =>
    Math.abs(k.beat - editor.snapshot.measures[selected].startBeat) < 1e-8);
  const locked = localStart || protectedFrame;
  const recording = playing === 'recording' || playing === 'paused';
  const draw = useCallback((c: HTMLCanvasElement) => drawReviewWave(c, asset, view, { selected, timeline, bounds }),
    [asset, view, selected, timeline, bounds.start, bounds.end]);
  useCanvas(canvas, draw);

  function listen(from: number) {
    setFollow(true);
    audio.listenRecording(from, clicks);
  }

  return <>
    {gap && <div className="alignment-row middle-fill">
      <button type="button" className="btn-secondary btn-xs try-middle" aria-pressed={!!trial}
        onClick={() => { closeEdge(); open(trial ? undefined : leftRow); }}>{trial ? '取消插线预览' : '预览中段插线'}</button>
      <small>第 {gap.left + 1}、{gap.right + 1} 小节之间按小节数等分。可先给缺口内一个或多个小节标橙线。</small>
      {trial?.error && <small className="issue" role="alert">{trial.error}</small>}
      {trial?.plan && <>
        <small className="ghost-legend">固定内部参考 {trial.plan.references} 根 · 新插 {trial.plan.filled.length - trial.plan.references} 根 · 橙色虚线为参考，紫色为插线</small>
        <button type="button" className="btn-primary btn-xs use-middle"
          onClick={() => { stop(); editor.fillMiddle(marks); open(undefined); }}>采用到草稿</button>
      </>}
    </div>}
    {editor.lastFill?.side === 'middle' && <div className="alignment-row">
      <small>中段插线草稿 · 第 {editor.lastFill.left + 2}–{editor.lastFill.right} 小节</small>
      <button className="btn-secondary btn-xs undo-middle" onClick={() => { stop(); open(undefined); editor.undoFill(); }}>撤回上次插线</button>
    </div>}
    <div className="alignment-row wave-actions">
      <button className="btn-secondary btn-xs" onClick={() => listen(start)}>从左沿听</button>
      <button className="btn-secondary btn-xs" disabled={!valid} onClick={() => listen(cursor)}>从橙线听</button>
      <button className="btn-secondary btn-xs" disabled={!recording}
        onClick={() => playing === 'paused' ? listen(progress.read()?.seconds ?? start) : audio.pause()}>
        {playing === 'paused' ? <><Play size={13}/>继续</> : <><Pause size={13}/>暂停</>}
      </button>
      {preview?.next && <label><input type="checkbox" checked={clicks}
        onChange={e => {
          setClicks(e.target.checked);
          const position = progress.read()?.seconds;
          if (playing === 'recording' && position !== undefined) audio.listenRecording(position, e.target.checked);
        }}/> 加节拍</label>}
      <PlayPosition audio={audio} select={editor.select}/>
    </div>
    <div className="alignment-wave">
      <canvas ref={canvas} aria-label="候选小节线与录音波形" title="点击修改橙线 · 拖动或双指滑动平移 · 捏合或 Ctrl + 滚轮缩放"/>
      <EdgeGhost plan={overlay} view={view}/>
      {valid && <div className="orange-line" style={{ left: (cursor - start) / span * 100 + '%' }}/>}
      <span className="wave-start">{formatTimeMs(start)}</span>
      <span className="wave-end">{formatTimeMs(start + span)}</span>
      <Head progress={progress} view={view}/>
    </div>
    <div className="alignment-row wave-range">
      <small>全曲总览</small>
      <Overview asset={asset} progress={progress} view={view} pan={pan} cursor={valid ? cursor : NaN} plan={overlay}/>
      <small>{formatTimeMs(duration)}</small>
      <button className="icon-btn" aria-label="缩小波形" onClick={() => zoom(span * 1.5, cursor)}><ZoomOut size={15}/></button>
      <input aria-label="波形缩放" type="range" min="0" max={Math.max(0, Math.log(duration / MIN_SPAN))}
        step="any" value={Math.log(duration / span)} aria-valuetext={span.toFixed(3) + ' 秒'}
        onChange={e => zoom(duration / Math.exp(e.target.valueAsNumber), cursor)}/>
      <button className="icon-btn" aria-label="放大波形" onClick={() => zoom(span / 1.5, cursor)}><ZoomIn size={15}/></button>
      <small>{Number(span.toFixed(2))} 秒</small>
      <button className="btn-secondary btn-xs" onClick={() => zoom(duration, cursor)}>全曲</button>
      <label title="手动浏览时暂停跟随，勾选后回到播放位置">
        <input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)}/>跟随</label>
    </div>
    <div className="alignment-row wave-pin">
      <label>第 {selected + 1} 小节起点
        <input type="number" className="wide" min={bounds.start} step=".001" value={sec} placeholder="请选点"
          onChange={e => { stop(); setSec(e.target.value); }}/> 秒
      </label>
      <button className="btn-secondary btn-xs" disabled={locked || !valid}
        onClick={() => pin(cursor)}>{locked ? '已保护' : '锁定起点并重算'}</button>
      {m.missing && anchors[selected] === undefined && results!.pins[selected] === undefined && sec !== '' &&
        <button className="btn-secondary btn-xs clear-orange" title="清除本小节的临时起点，不更改锁定或匹配结果"
          onClick={() => setSec('')}>删除橙线</button>}
      {!locked && anchors[selected] !== undefined &&
        <button className="btn-secondary btn-xs" onClick={() => pin(null)}>解除锁定</button>}
      {valid && <button className="return-orange" title="回到橙线" onClick={() => pan(cursor)}>橙线 {formatTimeMs(cursor)}</button>}
      <small>{localStart ? '选段起点接着前一小节，需向前扩大范围才能修改。' :
        protectedFrame ? '取消上方的关键帧保护后可修改。' :
        m.inferred && sec === m.start.toFixed(3) && !valid ? '起点在录音之前，已保留这段谱。' :
        sec && !valid ? '请在未裁剪的录音范围内选点' : !sec ? '点波形标出第一拍' : ''}</small>
    </div>
  </>;
}
