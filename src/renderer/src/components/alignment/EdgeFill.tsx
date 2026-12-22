import { useMemo, useState } from 'react';
import { edgeReference, type Edge, type EdgePlan } from '@core/alignment/edgeFill';
import { MAX_BPM, MIN_BPM } from '@core/tempo/tempoSegment';
import type { Editor } from './useAlignment';
import type { ReviewAudio } from './useReviewAudio';

function name(side: Edge) { return side === 'start' ? '开头' : '结尾'; }

function bars(first: number, end: number) {
  return '第 ' + (first + 1) + (first + 1 === end ? '' : '–' + end) + ' 小节';
}

function summary({ side, filled, first, last, skipped, partial }: EdgePlan) {
  const head = side === 'start';
  return [
    filled.length ? '补齐' + bars(head ? first + skipped : first, head ? last : last - skipped) : '',
    skipped ? '跳过' + bars(head ? first : last - skipped, head ? first + skipped : last) : '',
    partial >= .0005 ? name(side) + ' ' + partial.toFixed(3) + ' 秒只走谱、无录音' : ''
  ].filter(Boolean).join(' · ');
}

export function EdgeFill({ editor, audio }: { editor: Editor; audio: ReviewAudio }) {
  const { snapshot, range, results, fills } = editor;
  const rows = results!.rows;
  const refs = useMemo(() => (['start', 'end'] as const)
    .map(side => edgeReference(snapshot, range, rows, side)).filter(r => r !== undefined), [snapshot, range, rows]);
  const [side, choose] = useState<Edge>();
  const [speed, setSpeed] = useState('');
  const ref = refs.find(r => r.side === side);
  const plan = ref?.plan(Number(speed));
  const missing = rows[0].missing || rows.at(-1)!.missing;
  if (!refs.length && !fills.length) {
    if (!missing) return null;
    const hint = range.protect ? '要补齐首尾，请取消关键帧保护后重新分析。' :
      rows.every(m => m.missing) ? '没有可参考的小节，请先锁定一个录音起点。' :
      '局部选段的接缝受保护。请把范围扩大到曲首或曲尾再补齐。';
    return <small className="edge-hint">{hint}</small>;
  }
  return <div className="edge-fill">
    {!!refs.length && <div className="alignment-row">
      {refs.map(r => <button key={r.side} data-edge={r.side} className="btn-secondary btn-xs"
        aria-pressed={r === ref} onClick={() => {
          choose(r === ref ? undefined : r.side);
          setSpeed(Number.isFinite(r.bpm) && r.bpm > 0 ? String(Number(r.bpm.toFixed(6))) : '');
        }}>补齐{name(r.side)} · {r.count} 小节</button>)}
      {ref && <>
        <button className="btn-secondary btn-xs" title="定位到参考小节，核对起点与拍速"
          onClick={() => { audio.stop(); editor.select(ref.index); }}>参考第 {ref.index + 1} 小节</button>
        <label>参考 BPM <input type="number" className="wide" aria-label="参考 BPM" min={MIN_BPM} max={MAX_BPM} step="any"
          value={speed} onChange={e => setSpeed(e.target.value)}/></label>
        <button className="btn-primary btn-xs preview-fill" disabled={!plan}
          onClick={() => { if (plan) { audio.stop(); editor.fillEdge(plan); choose(undefined); } }}>预览补齐</button>
      </>}
      {!ref && !fills.length && <small>沿用相邻小节的速度，可先调整再试听。</small>}
    </div>}
    {ref && <div className="alignment-row">
      <strong>{plan ? summary(plan) : '请输入 ' + MIN_BPM + '–' + MAX_BPM + ' BPM'}</strong>
      {ref.quality < .55 && <small className="issue">参考小节也需核对，请试听。</small>}
    </div>}
    {fills.map(({ plan: p }) => <div className="alignment-row fill-summary" key={p.side}>
      <strong>{name(p.side)}草稿 · {Number(p.bpm.toFixed(3))} BPM</strong>
      <span>补齐前 · {summary(p)}</span>
      {!!p.filled.length && <button className="btn-secondary btn-xs listen-fill"
        onClick={() => audio.listenRecording(p.filled[0].start, false)}>试听补齐{name(p.side)}</button>}
      {p === fills.at(-1)?.plan && <button className="btn-secondary btn-xs undo-fill" onClick={() => {
        audio.stop(); editor.undoFill(); choose(undefined);
      }}>撤回上次补齐</button>}
    </div>)}
  </div>;
}
