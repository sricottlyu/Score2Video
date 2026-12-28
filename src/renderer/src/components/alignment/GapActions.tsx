import { Undo2 } from 'lucide-react';
import { visitRange } from '@core/alignment/reviewOrder';
import type { Editor } from './useAlignment';
import type { FillPreview } from './useFillPreview';

// 不管点到连续缺口中的哪一小节，都先显示完整范围。只想跳过一部分仍可在下方选段。
export function GapActions({ editor, fill }: { editor: Editor; fill: FillPreview }) {
  const { gap, missing, insertion: trial } = fill;
  const { entries, results, selected, labels, lastFill } = editor;
  const latest = entries[0];
  const retained = latest?.index === selected && latest.step.retained === results;
  const canSkip = missing && missing.to - missing.from < results!.rows.length;
  return <>
    {missing && <div className="alignment-row middle-fill">
      {canSkip && <button type="button" className="btn-secondary btn-xs skip-missing"
        title="仅在录音确实没演这一段时跳过。保留其他录音位置，无需重新分析"
        onClick={() => editor.arrange(missing.from, missing.to, 'skip')}>
        跳过{visitRange(labels, missing.from, missing.to)}
      </button>}
      {gap && <button type="button" className="btn-secondary btn-xs try-middle" aria-pressed={!!trial}
        onClick={fill.toggleMiddle}>{trial ? '取消插线预览' : '预览中段插线'}</button>}
      <small>{!canSkip ? '请至少保留一个小节，先选点定位。' : trial && gap ? editor.barName(gap.left) + '与' + editor.barName(gap.right) + '之间等分，可标橙线指定参考点。'
        : gap ? '确认漏奏可直接跳过。若录音里有这段，可先标橙线再插线。'
        : '确认录音中没有这段再跳过，其他录音位置不变。'}</small>
      {trial?.error && <small className="issue" role="alert">{trial.error}</small>}
      {trial?.plan && <>
        <small className="ghost-legend">固定内部参考 {trial.plan.references} 根 · 新插 {trial.plan.filled.length - trial.plan.references} 根 · 橙色虚线为参考，紫色为插线</small>
        <button type="button" className="btn-primary btn-xs use-middle"
          onClick={fill.adopt}>采用到草稿</button>
      </>}
    </div>}
    {retained && <div className="alignment-row skip-result" role="status">
      <strong>已{latest.title}</strong><small>其他录音位置已保留</small>
      <button type="button" className="btn-secondary btn-xs undo-missing" title="恢复这段小节，保留对其他小节的校对"
        onClick={() => editor.removeOrder(latest.step)}><Undo2 size={13}/>撤回跳过</button>
    </div>}
    {lastFill?.side === 'middle' && <div className="alignment-row">
      <small>中段插线草稿 · {visitRange(labels, lastFill.left + 1, lastFill.right)}</small>
      <button className="btn-secondary btn-xs undo-middle" onClick={fill.undo}>撤回上次插线</button>
    </div>}
  </>;
}
