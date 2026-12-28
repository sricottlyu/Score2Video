import { memo, useEffect, useMemo, useRef } from 'react';
import { formatTimeMs } from '@core/timeline/timecode';
import type { Match } from '@core/alignment/guide';
import type { Editor } from './useAlignment';

function matchStatus(m: Match, wait?: number) {
  if (m.missing) return { text: '未匹配', issue: true };
  if (m.inferred) {
    const text = m.reference ? '中段参考' : m.inferred === 'middle' ? '中段插线' : '匀速推算';
    return { text, issue: false };
  }
  if (m.gap && wait === undefined) {
    return { text: m.repeatFrom !== undefined ? '疑似重复' : '多出录音', issue: true };
  }
  const issue = m.quality < .55;
  const text = m.gap ? (wait ? '已设停留' : '已按变速处理') : issue ? '需核对' : '候选';
  return { text, issue };
}

type ListProps = Pick<Editor, 'range' | 'selected' | 'preview' | 'labels' | 'onlyIssues' | 'filter' | 'waits'> & {
  results: Editor['results'];
  anchors: Editor['anchors'];
  select: (index: number) => void;
};

// 只依赖列表实际使用的状态，连续输入 BPM 或调整临时橙线时无需重绘整列小节。
export const MeasureList = memo(function MeasureList({
  range, selected, preview, labels, onlyIssues, filter, waits, results, anchors, select
}: ListProps) {
  const list = useRef<HTMLDivElement>(null);
  const { status, issues, gaps } = useMemo(() => {
    const gaps: number[] = [];
    let issues = 0;
    const status = results?.rows.map((m, i, rows) => {
      const index = range.from + i;
      if (m.missing && !rows[i - 1]?.missing) gaps.push(index);
      const item = matchStatus(m, waits[index]);
      if (item.issue) issues++;
      return item;
    });
    return { status, issues, gaps };
  }, [results, range.from, waits]);
  const next = gaps.find(index => index > selected) ?? gaps[0];
  useEffect(() => {
    const el = list.current!;
    const active = el.querySelector<HTMLElement>('[aria-pressed=true]');
    if (!active) return;
    const top = active.offsetTop;
    if (top < el.scrollTop || top + active.offsetHeight > el.scrollTop + el.clientHeight) {
      el.scrollTop = top - (el.clientHeight - active.offsetHeight) / 2;
    }
  }, [selected, onlyIssues, status, range]);
  return <aside className="alignment-sidebar">
    {results ? <div className="review-filter">
      <label><input type="checkbox" disabled={!issues && !onlyIssues} checked={onlyIssues}
        onChange={e => filter(e.target.checked)}/> 需核对 {issues}</label>
      {!!gaps.length && <button className="btn-secondary btn-xs" disabled={next === selected}
        title={'连续未匹配的小节算一处，跳到' + labels[next].text}
        onClick={() => select(next)}>缺口 {gaps.length} 处 ↓</button>}
    </div> : <div className="review-filter">
      <strong>新演奏顺序</strong><small>共 {range.to - range.from} 小节</small>
    </div>}
    <div className="alignment-list" ref={list}>{labels.slice(range.from, range.to).map((label, i) => {
      const index = i + range.from;
      const m = results?.rows[i];
      const statusRow = status?.[i];
      if (onlyIssues && statusRow && !statusRow.issue && index !== selected && !label.before && !label.after) return null;
      const bpm = preview?.averageBpms[i];
      const { text, issue } = statusRow ?? { text: '待重算', issue: false };
      const locked = (results?.pins ?? anchors)[index] !== undefined;
      return <button key={index} aria-pressed={selected === index} title={label.title} onClick={() => select(index)}>
        {label.before && <span className="order-seam">{label.before}</span>}
        <b>第 {label.number} 小节{label.suffix && <em>{label.suffix}</em>}</b>
        {m && <span className="measure-time">{m.missing ? '待定位' : formatTimeMs(m.start)}</span>}
        <small className={!m ? 'pending' : m.inferred ? 'inferred' : issue ? 'issue' : ''}>
          {!locked ? text : !m ? '已锁定 · 待重算' : text === '候选' ? '已锁定' : text + ' · 已锁定'}
        </small>
        {bpm !== undefined && <small className="measure-time">平均 {bpm.toFixed(1)} BPM</small>}
        {label.after && <span className="order-seam after">{label.after}</span>}
      </button>;
    })}</div>
  </aside>;
});
