import { useEffect, useRef, useState } from 'react';
import { Undo2 } from 'lucide-react';
import { validAnalysisRange } from '@core/alignment/proposal';
import { onlyMissing } from '@core/alignment/guide';
import type { OrderStep } from '@core/alignment/reviewDraft';
import { VisitInput } from './VisitInput';
import type { Editor } from './useAlignment';

function OrderInputs({ editor }: { editor: Editor }) {
  const { results, range, selected, arrange, labels } = editor;
  const item = results?.rows[selected - range.from];
  const [first, setFirst] = useState(item?.repeatFrom !== undefined
    ? range.from + item.repeatFrom : editor.missing?.from ?? selected);
  const [last, setLast] = useState(item?.repeatFrom !== undefined
    ? selected - 1 : (editor.missing?.to ?? selected + 1) - 1);
  const valid = validAnalysisRange(range, labels.length) && first >= range.from && last < range.to && first <= last;
  const wholeRange = first === range.from && last + 1 === range.to;
  const retain = valid && !wholeRange && onlyMissing(results, range.from, first, last + 1);
  return <div>
    <div className="alignment-row">
      <span>第</span>
      <VisitInput name="调整起始小节" labels={labels} scope={range} index={first} onChange={setFirst}/>
      <span>至</span>
      <VisitInput name="调整结束小节" labels={labels} scope={range} index={last} onChange={setLast}/>
      <span>小节</span>
      <button className="btn-secondary btn-xs" disabled={!valid} onClick={() => arrange(first, last + 1, 'repeat')}>再演一遍</button>
      <button className="btn-secondary btn-xs" disabled={!valid || wholeRange}
        onClick={() => arrange(first, last + 1, 'skip')}>跳过这段</button>
    </div>
    <small className={valid && !wholeRange ? undefined : 'issue'}>
      {!valid ? '请按演奏先后选择范围内仍在演奏的小节和遍次。' :
        wholeRange ? '可以整段再演。跳过时，请在分析范围内至少保留一个小节。' :
        retain ? '这段均未匹配。跳过后保留其他录音位置，无需重新分析。' :
        results ? '选段包含已定位的小节。跳过或再演后需重新分析。' :
          '按谱面编号选段。关键帧和停留随谱段移动，原谱不变。'}
    </small>
  </div>;
}

function RemovalDialog({ editor, steps, close }: {
  editor: Editor; steps: OrderStep[]; close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const name = (step: OrderStep) => editor.entries.find(e => e.step === step)?.title;
  return <dialog className="order-confirm" ref={ref} aria-label="确认撤回关联调整"
    onCancel={e => { e.preventDefault(); e.stopPropagation(); close(); }}>
    <h3>撤回「{name(steps[0])}」？</h3>
    <p>以下调整依赖这次改动。撤回后，选中的谱段会消失、断开，或超出演奏范围或遍次上限。</p>
    <ul>{steps.slice(1).map((step, i) => <li key={i}>{name(step)}</li>)}</ul>
    <p>其余调整保留。如出现「待重算」，请在调整完成后重新分析。</p>
    <div className="alignment-row">
      <button className="btn-secondary" onClick={close}>取消</button>
      <button className="btn-primary" onClick={() => { editor.removeOrder(steps[0]); close(); }}>
        一起撤回 {steps.length} 项
      </button>
    </div>
  </dialog>;
}

export function Arrangement({ editor }: { editor: Editor }) {
  const { selected, results, range, visits, order, progress, entries } = editor;
  const [removal, setRemoval] = useState<OrderStep[]>();
  const count = visits.length;
  return <details className="arrange-options" hidden={progress !== null}>
    <summary>调整演奏顺序
      {entries.length ? <strong> · 已调整 {entries.length} 次 · 当前 {count} 小节</strong>
        : <small>（确认有重复或漏奏时使用）</small>}
    </summary>
    <div className="arrange-body">
      <OrderInputs key={[selected, !!results, count, range.from, range.to].join('/')} editor={editor}/>
      {order && <div className="arrange-history">
        <small>点击记录定位 · 连续跳过未匹配段可单独撤回，保留录音位置</small>
        <ol key={entries.length} aria-label="本次演奏顺序调整记录">
          {entries.map(({ step, title, detail, index }, i) => {
            const outside = index < range.from || index >= range.to;
            const hint = i !== 0 ? '保留独立调整，关联操作会先请你确认' :
              step.retained && step.retained === results ? '恢复这段小节，保留对其他小节的校对' :
                '恢复到这次调整前的草稿，之后的重算和编辑也会撤回';
            return <li key={entries.length - i}>
              <button className="arrange-locate" disabled={outside} title={outside ? '位置在当前选段外，请扩大范围' : title}
                onClick={() => editor.select(index)}>{title}</button>
              {detail && <small>{detail}</small>}
              <button className="btn-secondary btn-xs arrange-undo" aria-label={'撤回' + title} title={hint}
                onClick={() => editor.removeOrder(step, related => setRemoval([step, ...related]))}>
                <Undo2 size={13}/>撤回
              </button>
            </li>;
          })}
        </ol>
      </div>}
    </div>
    {removal && <RemovalDialog editor={editor} steps={removal} close={() => setRemoval(undefined)}/>}
  </details>;
}
