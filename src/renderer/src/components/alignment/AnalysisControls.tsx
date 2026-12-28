import { Undo2 } from 'lucide-react';
import { analysisScope } from '@core/alignment/scope';
import { formatTimeMs } from '@core/timeline/timecode';
import type { Editor } from './useAlignment';
import { VisitInput } from './VisitInput';

const lockHint = '固定已对准的关键帧和选段首尾，只调整其间的速度。切换后需重新分析。';

function rangeHint(editor: Editor, keep: boolean) {
  const { range, protection, draftTempo } = editor;
  if (range.protect) return lockHint;
  if (range.from > 0) {
    const beat = draftTempo.getBarStartBeat(range.from);
    const time = protection ? protection.startTime(draftTempo, beat) : draftTempo.beatToTimeSec(beat);
    return `${editor.barName(range.from)}固定在 ${formatTimeMs(time)}。要重找这条小节线，请向前多选一节。`;
  }
  return keep ? '按录音在工程中的位置对齐，首拍前谱面停在开头。' :
    '录音和裁剪线一起平移，让第一拍从工程 0 秒开始。';
}

// 直接读待提交的时间图和录音位置。这里不再计算一遍摆放规则。
function FirstBeat({ editor, keep }: { editor: Editor; keep: boolean }) {
  const { range, snapshot, preview, barName } = editor;
  if (!preview?.next) return rangeHint(editor, keep);
  const fileTime = preview.rows[0].start;
  const time = preview.tempo.beatToTimeSec(snapshot.measures[range.from].startBeat);
  const delta = preview.next.externalAudio!.offsetSec - snapshot.externalAudio!.offsetSec;
  const old = snapshot.holds?.[0]?.beat === 0 ? snapshot.holds[0].durationSec : 0;
  const wait = !range.from && (time > 0 || old > 0);
  return <span className="alignment-time">
    {range.protect && '已锁定关键帧。'}{barName(range.from)}首拍　录音 {formatTimeMs(fileTime)} → <strong>工程 {formatTimeMs(time)}</strong>
    {Math.abs(delta) >= .0005 && ` · 录音${delta < 0 ? '前' : '后'}移 ${Math.abs(delta).toFixed(3)} 秒`}
    {wait && ` · 开头停留 ${old && old !== time ? old.toFixed(3) + ' → ' : ''}${time.toFixed(3)} 秒`}
  </span>;
}

export function AnalysisControls({ editor }: { editor: Editor }) {
  const { labels, valid, order, range, results, progress, placement, setPlacement, resize } = editor;
  const count = labels.length;
  const { local, canMoveRecording } = analysisScope(range, count);
  const only = valid && order?.trim && !local;
  const kept = [range.from && `开头 ${range.from} 小节`, range.to < count && `结尾 ${count - range.to} 小节`]
    .filter(Boolean).join('和');
  const keep = !canMoveRecording || placement === 'keep';
  return <fieldset disabled={progress !== null} className="alignment-row analysis-controls" aria-label="分析范围与录音位置">
    <label>{only ? '只演第' : '分析第'} <VisitInput name="分析起始小节" labels={labels} index={range.from}
      onChange={from => resize({ ...range, from })}/></label>
    <label>至 <VisitInput name="分析结束小节" labels={labels} index={range.to - 1}
      onChange={last => resize({ ...range, to: last + 1 })}/> 小节</label>
    {only ? <button className="btn-secondary btn-xs restore-outside" onClick={editor.restoreOutside}
      title="回到只演所选之前的草稿，撤回这次选段后的分析和编辑"><Undo2 size={13}/>恢复其余小节</button> :
      <button className="btn-secondary btn-xs" disabled={valid && !local}
        onClick={() => resize({ ...range, from: 0, to: count })}>{order ? '全部小节' : '全曲'}</button>}
    {valid && local && <button className="btn-secondary btn-xs keep-only" onClick={editor.keepOnly}
      title={`在草稿中跳过${kept}，重新寻找首拍。保留手动锁定，解除原工程的时间保护。`}>只演所选</button>}
    <label className="time-lock" title={lockHint}><input type="checkbox" checked={range.protect}
      onChange={e => resize({ ...range, protect: e.target.checked })}/>锁定已有关键帧时刻</label>
    <button className="btn-primary" disabled={!valid} onClick={() => void editor.analyze()}>
      {results || order ? '重新分析' : '开始分析'}
    </button>
    {!valid ? <small className="issue range-help">请选择仍在演奏的小节，并检查起止顺序和遍次。</small> :
      <div className="range-help">
        {local ? <strong>局部修正 · 录音不动</strong> : <div className="recording-placement" role="group" aria-label="录音位置">
          <button data-placement="keep" title="保留录音偏移和裁剪位置，首拍之前用开头停留衔接。"
            disabled={!canMoveRecording} aria-pressed={keep}
            onClick={() => setPlacement('keep')}>录音不动</button>
          <button data-placement="zero" title="平移录音，让首拍落在工程 0 秒。预备拍和保留的谱前录音仍在它之前。"
            disabled={!canMoveRecording} aria-pressed={!keep}
            onClick={() => setPlacement('zero')}>首拍对齐 0 秒</button>
        </div>}
        <small aria-live="polite">
          {local && `保留${kept}及交界时刻。`}
          <FirstBeat editor={editor} keep={keep}/>
        </small>
      </div>}
  </fieldset>;
}
