import { useMemo, useState } from 'react';
import { Undo2 } from 'lucide-react';
import { barRange } from '@core/alignment/barLabels';
import { validAnalysisRange } from '@core/alignment/proposal';
import type { OrderStep } from '@core/alignment/reviewDraft';
import type { Editor } from './useAlignment';

function OrderInputs({ editor }: { editor: Editor }) {
  const { results, range, selected, arrange } = editor;
  const item = results?.rows[selected - range.from];
  let end = selected;
  while (results?.rows[end + 1 - range.from]?.missing && item?.missing) end++;
  const [first, setFirst] = useState((item?.repeatFrom !== undefined ? range.from + item.repeatFrom : selected) + 1);
  const [last, setLast] = useState(item?.repeatFrom !== undefined ? selected : end + 1);
  const valid = validAnalysisRange(range, editor.snapshot.measures.length) &&
    Number.isInteger(first) && Number.isInteger(last) && first > range.from && last <= range.to && first <= last;
  const wholeRange = first === range.from + 1 && last === range.to;
  return <div>
    <div className="alignment-row">
      <span>第</span>
      <input type="number" min={range.from + 1} max={range.to} aria-label="调整起始小节" value={first || ''} onChange={e => setFirst(Number(e.target.value))}/>
      <span>至</span>
      <input type="number" min={range.from + 1} max={range.to} aria-label="调整结束小节" value={last || ''} onChange={e => setLast(Number(e.target.value))}/>
      <span>小节</span>
      <button className="btn-secondary btn-xs" disabled={!valid} onClick={() => arrange(first - 1, last, 'repeat')}>再演一遍</button>
      <button className="btn-secondary btn-xs" disabled={!valid || wholeRange}
        onClick={() => arrange(first - 1, last, 'skip')}>跳过这段</button>
    </div>
    <small className={valid && !wholeRange ? undefined : 'issue'}>
      {!valid ? '请按先后顺序填写分析范围内的起止小节。' :
        wholeRange ? '可以整段再演。跳过时，请在分析范围内至少保留一个小节。' :
          '按当前演奏编号选择。关键帧和停留随谱段一起调整，原谱不变。'}
    </small>
  </div>;
}

function describeStep(step: OrderStep) {
  const { from, to, mode, edge, before } = step;
  const count = before.snapshot.measures.length;
  const name = barRange(from, to);
  const note = edge ? (edge.side === 'start' ? '补齐开头' : '补齐结尾') : '';
  return mode === 'repeat'
    ? { title: '再演' + name, detail: '新增' + barRange(to, to + (to - from)) }
    : { title: '跳过' + name, detail: (note ? note + ' · ' : '') + count + ' → ' + (count - to + from) + ' 小节' };
}

export function Arrangement({ editor }: { editor: Editor }) {
  const { selected, results, snapshot, order, progress, undoOrder } = editor;
  const count = snapshot.measures.length;
  const entries = useMemo(() => {
    const items = [];
    for (let step = order; step; step = step.before.order) items.push(describeStep(step));
    return items;
  }, [order]);

  return <details className="arrange-options" hidden={progress !== null}>
    <summary>调整演奏顺序
      {entries.length ? <strong> · 已调整 {entries.length} 次 · 当前 {count} 小节</strong>
        : <small>（确认有重复或漏奏时使用）</small>}
    </summary>
    <div className="arrange-body">
      <OrderInputs key={selected + '/' + !!results + '/' + count} editor={editor}/>
      {order && <div className="arrange-history">
        <div>
          <small>按调整时的编号 · 最新在前</small>
          <ol key={entries.length} aria-label="本次演奏顺序调整记录">
            {entries.map(({ title, detail }, i) =>
              <li key={entries.length - i}><b>{title}</b><small>{detail}</small></li>)}
          </ol>
        </div>
        <div className="arrange-actions">
          <button className="btn-secondary btn-xs arrange-undo" onClick={undoOrder}>
            <Undo2 size={14}/>撤回上次调整
          </button>
          <small>回到调整前的草稿，之后的重算和编辑也会撤回。</small>
        </div>
      </div>}
    </div>
  </details>;
}
