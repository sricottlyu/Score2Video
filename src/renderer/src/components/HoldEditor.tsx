import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { PauseCircle, X } from 'lucide-react';
import { pulseLength, pulseOffset } from '@core/tempo/measureTiming';
import type { TempoMap } from '@core/tempo/tempoMap';
import { formatTimeMs } from '@core/timeline/timecode';
import { useProjectStore } from '@renderer/store/projectStore';
import { RULER_HEIGHT, type CachedTimelineLayout } from './timelineCanvas';

interface Draft {
  engine: TempoMap;
  beat: number;
  seconds: string;
  count: string;
  clicks: boolean;
  picking: boolean;
}

function draftAt(engine: TempoMap, time: number): Draft {
  const nearby = engine.holds.atTime(time) ?? engine.holds.windows.find(h => Math.abs(h.end - time) <= .0005);
  const raw = engine.timeSecToBeat(time);
  const m = engine.measureAt(engine.measureIndexAt(raw))!;
  // 标尺按毫秒读数，优先还原被舍入的小节线与关键帧。
  const beat = nearby?.beat ?? [m.startBeat, m.startBeat + m.durationBeats,
    ...engine.getKeyframes().map(f => f.beat)].find(b => Math.abs(engine.beatToTimeSec(b) - time) <= .0005)
    ?? Math.max(0, Math.min(engine.getTotalBeats(), raw));
  const h = engine.holds.atBeat(beat);
  return { engine, beat, seconds: String(h?.durationSec ?? 2), count: String(h?.pulses ?? m.numerator),
    clicks: !!h?.pulses, picking: false };
}

export function useHoldEditor(engine: TempoMap, layout: RefObject<CachedTimelineLayout | null>) {
  const [draft, setDraft] = useState<Draft>();
  const playing = useProjectStore(s => s.isPlaying);
  const close = () => setDraft(undefined);
  useEffect(() => {
    if (playing || draft?.engine !== engine) setDraft(undefined);
    if (!draft?.picking) return;
    function cancel(e: KeyboardEvent) {
      if (e.key === 'Escape') setDraft(d => d && { ...d, picking: false });
    }
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [draft, playing, engine]);

  function open(time: number) {
    if (!playing && engine.measureCount) setDraft(draftAt(engine, time));
  }

  const pick = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!draft?.picking || !layout.current || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const end = layout.current.viewStartSec + x / layout.current.pxPerSec;
    setDraft({ ...draft, seconds: (end - engine.beatToTimeSec(draft.beat, 'start')).toFixed(3), picking: false });
  };

  const edit = (e: MouseEvent<HTMLCanvasElement>) => {
    if (!layout.current || playing) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    if (y < RULER_HEIGHT || y > layout.current.audioTop) return;
    const time = layout.current.viewStartSec + (e.clientX - rect.left) / layout.current.pxPerSec;
    if (!engine.holds.atTime(time)) return;
    e.stopPropagation();
    open(time);
  };

  return {
    open, pick, edit,
    editor: draft?.engine !== engine || playing ? null : draft.picking
      ? <div className="timeline-warn-strip">在波形或时间轴上点选恢复位置，可滚动缩放。
        <button className="btn-secondary btn-xs" onClick={() => setDraft({ ...draft, picking: false })}>返回 (Esc)</button></div>
      : <HoldDialog draft={draft} change={setDraft} close={close} />
  };
}

function HoldDialog({ draft, change, close }: {
  draft: Draft; change: (draft: Draft) => void; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector('input')?.select();
    return () => node.close();
  }, []);
  const { beat, engine, clicks } = draft;
  const m = engine.measureAt(engine.measureIndexAt(beat))!;
  const old = engine.holds.atBeat(beat);
  const start = engine.beatToTimeSec(beat, 'start');
  const duration = Math.round(Number(draft.seconds) * 1000) / 1000;
  const count = Number(draft.count);
  const validCount = Number.isInteger(count) && count >= 1 && count <= 256;
  const valid = duration >= .001 && duration <= 86400 && (!clicks || validCount);
  const shift = duration - (old?.durationSec ?? 0);
  const unit = 60 * pulseLength(m.denominator) / engine.bpmAtBeat(beat);
  const update = (patch: Partial<Draft>) => change({ ...draft, ...patch });
  function apply(value: number | null) {
    useProjectStore.getState().setHold(beat, value, clicks ? count : undefined);
    close();
  }
  return createPortal(
    <dialog ref={dialog} className="keyframe-position" aria-label="停留区间"
      onCancel={e => { e.preventDefault(); close(); }} onKeyDown={e => e.stopPropagation()}>
      <form onSubmit={e => { e.preventDefault(); if (valid) apply(duration); }} noValidate>
        <header><h2><PauseCircle size={18} />{old ? '编辑停留区间' : '添加停留区间'}</h2>
          <button type="button" className="icon-btn-sm" onClick={close} aria-label="关闭"><X size={14}/></button></header>
        <p className="position-current">从 {formatTimeMs(start)} 停在 M{m.measureIndex + 1}（原谱 M{m.originalBarNumber}）+{Number(pulseOffset(m, beat).toFixed(3))} 拍</p>
        <div className="position-fields">
          <label>停留时长（秒）<input type="number" min=".001" step=".001" value={draft.seconds}
            onChange={e => update({ seconds: e.target.value })}/></label>
          <label>等待拍数<input type="number" min="1" max="256" value={draft.count}
            onChange={e => update({ count: e.target.value })}/></label>
        </div>
        <div className="position-shortcuts">
          <button type="button" className="btn-secondary btn-xs" onClick={() => update({ picking: true })}>点选恢复位置</button>
          <button type="button" className="btn-secondary btn-xs" disabled={!validCount}
            onClick={() => update({ seconds: (count * unit).toFixed(3) })}>按当前速度换算时长</button>
        </div>
        <p className="position-current" style={{ marginTop: 14 }}><label><input type="checkbox" checked={clicks}
          onChange={e => update({ clicks: e.target.checked })}/> 等待期间均分拍数，跟随曲中节拍器设置</label></p>
        {engine.holds.windows.length > 0 && <select aria-label="切换停留区间" value={old?.beat ?? ''}
          onChange={e => change(draftAt(engine, engine.holds.atBeat(Number(e.target.value))!.start))}>
          <option disabled value="">查看已有停留</option>
          {engine.holds.windows.map(h => <option key={h.beat} value={h.beat}>{formatTimeMs(h.start)} · {h.durationSec} 秒</option>)}
        </select>}
        <div className="position-result" aria-live="polite">{valid ? <>
          <strong>{formatTimeMs(start + duration)} 恢复滚动　·　后续平移 {shift >= 0 ? '+' : ''}{shift.toFixed(3)} 秒</strong>
          <span>录音继续，曲谱停留，恢复时再触发新音符。</span></>
          : <span role="alert">时长应为 0.001 到 86400 秒，提示拍数为 1 到 256 的整数。</span>}</div>
        <footer>{old && <button type="button" className="btn-secondary" onClick={() => apply(null)}>删除停留</button>}
          <small/><button type="button" className="btn-secondary" onClick={close}>取消</button>
          <button className="btn-primary" disabled={!valid}>应用</button></footer>
      </form>
    </dialog>, document.body);
}
