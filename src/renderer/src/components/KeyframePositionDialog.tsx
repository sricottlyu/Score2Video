import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock3, X } from 'lucide-react';
import { beatAtOffset, pulseLength, pulseOffset, type MeasureTimingInfo } from '@core/tempo/measureTiming';
import type { TempoMap, TempoKeyframe } from '@core/tempo/tempoMap';
import { formatTimeMs } from '@core/timeline/timecode';
import { useProjectStore } from '@renderer/store/projectStore';
import '../styles/keyframePosition.css';

function describeBeat(engine: TempoMap, beat: number) {
  if (beat >= engine.getTotalBeats()) return '曲尾';
  const m = engine.measureAt(engine.measureIndexAt(beat))!;
  const bar = m.measureIndex + 1;
  const original = bar === m.originalBarNumber ? '' : '（原谱 M' + m.originalBarNumber + '）';
  const offset = pulseOffset(m, beat);
  const label = offset < 1e-8 ? '开头' : '+' + formatOffset(offset) + ' 拍';
  return 'M' + bar + original + ' ' + label;
}

function formatOffset(offset: number) {
  return offset.toFixed(8).replace(/\.?0+$/, '');
}

function difference(seconds: number) {
  const ms = Math.abs(seconds) * 1000;
  if (ms < 1e-6) return '不变';
  const value = ms < 1 ? '不足 1 毫秒' : ms < 1000 ? Number(ms.toFixed(1)) + ' 毫秒' : (ms / 1000).toFixed(3) + ' 秒';
  return (seconds < 0 ? '提前 ' : '推迟 ') + value;
}

function readOffset(measure: MeasureTimingInfo | undefined, text: string) {
  if (!measure || !/^\+?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text.trim())) return null;
  return beatAtOffset(measure, Number(text));
}

export function KeyframePositionDialog({ frame, engine, close }: {
  frame: TempoKeyframe; engine: TempoMap; close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const original = engine.measureAt(engine.measureIndexAt(frame.beat))!;
  const startBar = original.measureIndex + 1;
  const startTime = engine.beatToTimeSec(frame.beat);
  const startOffset = formatOffset(pulseOffset(original, frame.beat));
  const [bar, setBar] = useState(String(startBar));
  const [offset, setOffset] = useState(startOffset);
  const moveKeyframe = useProjectStore(s => s.moveKeyframe);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLInputElement>('[name=offset]')?.select();
    return () => element.close();
  }, []);

  const measure = /^\d+$/.test(bar.trim()) ? engine.measureAt(Number(bar) - 1) : undefined;
  const count = measure && measure.durationBeats / pulseLength(measure.denominator);
  // 初始读数经过格式化，原值直接确认时保留精确位置。
  const beat = measure === original && offset === startOffset ? frame.beat : readOffset(measure, offset);
  const plan = beat === null ? null : engine.planKeyframeMove(frame.id, beat);
  let error = '';
  if (!measure) {
    error = '请输入 1 到 ' + engine.measureCount + ' 之间的展开小节编号。';
  } else if (beat === null) {
    error = '本小节的拍偏移范围为 0 到 ' + count + '，可以输入小数。';
  } else if (plan && !plan.ok && plan.reason !== 'unchanged') {
    error = '目标必须在前后两个关键帧之间，不能与其他关键帧重合或跨过它们。';
  }
  const previewBeat = plan?.ok ? plan.beat : frame.beat;
  const previewTime = plan?.ok ? plan.timeSec : startTime;

  return createPortal(
    <dialog ref={dialog} className="keyframe-position" aria-labelledby="position-title"
      onCancel={event => { event.preventDefault(); close(); }} onKeyDown={event => event.stopPropagation()}>
      <form onSubmit={event => {
        event.preventDefault();
        if (!plan?.ok) return;
        moveKeyframe(frame.id, plan.beat);
        close();
      }}>
        <header>
          <h2 id="position-title"><Clock3 size={18} /> 移动关键帧</h2>
          <button type="button" className="icon-btn-sm" aria-label="关闭" onClick={close}><X size={15} /></button>
        </header>
        <div className="position-current">当前　{describeBeat(engine, frame.beat)}　·　{formatTimeMs(startTime)}</div>
        <div className="position-fields">
          <label>展开小节<input name="bar" inputMode="numeric" value={bar} onChange={e => setBar(e.target.value)} /></label>
          <label>小节内偏移（拍）<input name="offset" inputMode="decimal" value={offset}
            onChange={e => setOffset(e.target.value)} /></label>
          <small>{measure && '原谱 M' + measure.originalBarNumber + '　·　' + measure.numerator + '/' +
            measure.denominator + ' 拍　·　'}0 为小节开头，支持小数拍。</small>
        </div>
        <div className="position-shortcuts">
          {['上一小节线', '本小节开头', '下一小节线'].map((label, i) => {
            const target = Number(bar) + i - 1;
            return <button type="button" key={label} className="btn-secondary btn-xs"
              disabled={!measure || target < 1 || target > engine.measureCount}
              onClick={() => { setBar(String(target)); setOffset('0'); }}>{label}</button>;
          })}
        </div>
        <div className="position-result" aria-live="polite">
          {error ? <span role="alert">{error}</span> : <>
            <strong>目标　{describeBeat(engine, previewBeat)}　·　{formatTimeMs(previewTime)}</strong>
            <span>本帧{difference(previewTime - startTime)}　·　后续关键帧{difference(plan?.ok ? plan.shiftSec : 0)}</span>
          </>}
        </div>
        <footer>
          <small>保留两侧速度和曲线形状</small>
          <button type="button" className="btn-secondary" onClick={close}>取消</button>
          <button type="submit" className="btn-primary" disabled={!plan?.ok}>应用</button>
        </footer>
      </form>
    </dialog>, document.body
  );
}
