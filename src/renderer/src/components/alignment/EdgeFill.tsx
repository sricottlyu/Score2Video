import { visitRange, type VisitLabel } from '@core/alignment/reviewOrder';
import type { Edge, EdgePlan } from '@core/alignment/edgeFill';
import { MAX_BPM, MIN_BPM } from '@core/tempo/tempoSegment';
import type { FillPreview } from './useFillPreview';
import type { Editor } from './useAlignment';
import type { ReviewAudio } from './useReviewAudio';

function name(side: Edge) { return side === 'start' ? '开头' : '结尾'; }

function summary({ side, filled, first, last, skipped, partial }: EdgePlan, labels: VisitLabel[]) {
  const head = side === 'start';
  return [
    filled.length ? '补齐' + visitRange(labels, head ? first + skipped : first, head ? last : last - skipped) : '',
    skipped ? '跳过' + visitRange(labels, head ? first : last - skipped, head ? first + skipped : last) : '',
    partial >= .0005 ? name(side) + ' ' + partial.toFixed(3) + ' 秒只走谱、无录音' : ''
  ].filter(Boolean).join(' · ');
}

export function EdgeFill({ editor, audio, trial }: { editor: Editor; audio: ReviewAudio; trial: FillPreview }) {
  const { range, results, edgeFills } = editor;
  const rows = results!.rows;
  const { refs, ref, edge: plan, speed, setSpeed, choose } = trial;
  const missing = rows[0].missing || rows.at(-1)!.missing;
  if (!refs.length && !edgeFills.length) {
    if (!missing) return null;
    const hint = range.protect ? '要补齐首尾，请取消「锁定已有关键帧时刻」后重新分析。' :
      rows.every(m => m.missing) ? '没有可参考的小节，请先锁定一个录音起点。' :
      '局部选段的接缝受保护。请把范围扩大到曲首或曲尾再补齐。';
    return <small className="edge-hint">{hint}</small>;
  }
  return <div className="edge-fill">
    {!!refs.length && <div className="alignment-row">
      {refs.map(r => <button key={r.side} data-edge={r.side} className="btn-secondary btn-xs"
        aria-pressed={r === ref} onClick={() => choose(r)}>补齐{name(r.side)} · {r.count} 小节</button>)}
      {ref && <>
        <button className="btn-secondary btn-xs" title="定位到参考小节，核对起点与拍速"
          onClick={() => editor.select(ref.index)}>参考{editor.barName(ref.index)}</button>
        <label>参考 BPM <input type="number" className="wide" aria-label="参考 BPM" min={MIN_BPM} max={MAX_BPM} step="any"
          value={speed} onChange={e => setSpeed(e.target.value)}/></label>
        <input type="range" className="bpm-range" aria-label="拖动调整参考 BPM"
          min={MIN_BPM} max={MAX_BPM} step=".1" value={plan?.bpm ?? (Number(speed) || ref.bpm || MIN_BPM)}
          onChange={e => setSpeed(e.target.value)}/>
        <button className="btn-primary btn-xs preview-fill" disabled={!plan}
          onClick={trial.adopt}>采用到草稿</button>
        <button className="btn-secondary btn-xs cancel-fill" onClick={() => choose(undefined)}>取消试算</button>
      </>}
      {!ref && !edgeFills.length && <small>沿用相邻小节的速度，可先调整再试听。</small>}
    </div>}
    {ref && <div className="alignment-row">
      <strong>{plan ? summary(plan, editor.labels) : '请输入 ' + MIN_BPM + '–' + MAX_BPM + ' BPM'}</strong>
      {plan && <small className="ghost-legend">{plan.filled.length
        ? '紫色虚线：试算小节线，尚未写入草稿' : '试算小节均在有效录音外，没有可显示的小节线'}</small>}
      {ref.quality < .55 && <small className="issue">参考小节也需核对，请试听。</small>}
    </div>}
    {edgeFills.map(({ plan: p, labels }) => <div className="alignment-row fill-summary" key={p.side}>
      <strong>{name(p.side)}草稿 · {Number(p.bpm.toFixed(3))} BPM</strong>
      <span>补齐前 · {summary(p, labels)}</span>
      {!!p.filled.length && <button className="btn-secondary btn-xs listen-fill"
        onClick={() => audio.listenRecording(p.filled[0].start, false)}>试听补齐{name(p.side)}</button>}
      {p === editor.lastFill && <button className="btn-secondary btn-xs undo-fill" onClick={trial.undo}>撤回上次补齐</button>}
    </div>)}
  </div>;
}
