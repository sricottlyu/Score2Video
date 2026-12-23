import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatTimeMs } from '@core/timeline/timecode';
import type { Match } from '@core/alignment/guide';
import type { ProjectStoreState } from '@renderer/store/projectStore';
import type { Editor } from './useAlignment';
import { EdgeFill, useEdgePreview } from './EdgeFill';
import { AlignmentWave } from './AlignmentWave';
import { ReviewScore } from './ReviewScore';
import { ReviewTracks, useReviewTracks } from './ReviewTracks';
import { useReviewAudio } from './useReviewAudio';

function label(m: Match) {
  return m.missing ? '未匹配' : m.reference ? '中段参考' : m.inferred === 'middle' ? '中段插线' : m.inferred ? '匀速推算' : m.repeatFrom !== undefined ? '疑似重复' : m.gap ? '多出录音' :
    m.quality < .55 ? '需核对' : '候选';
}

const MeasureList = memo(function MeasureList({ editor, select }: { editor: Editor; select: (index: number) => void }) {
  const { snapshot, range, results, selected, preview, labels } = editor;
  const { onlyIssues, filter } = editor;
  const list = useRef<HTMLDivElement>(null);
  const issues = results!.rows.filter(m => !m.inferred && label(m) !== '候选').length;
  const unmatched = results!.rows.flatMap((m, i) => m.missing ? [range.from + i] : []);
  const next = unmatched.find(index => index > selected) ?? unmatched[0];
  useEffect(() => {
    const el = list.current!;
    const active = el.querySelector<HTMLElement>('[aria-pressed=true]');
    if (!active) return;
    const top = active.offsetTop;
    if (top < el.scrollTop || top + active.offsetHeight > el.scrollTop + el.clientHeight) {
      el.scrollTop = top - (el.clientHeight - active.offsetHeight) / 2;
    }
  }, [selected, onlyIssues, results]);
  return <aside className="alignment-sidebar">
    <div className="review-filter">
      <label><input type="checkbox" disabled={!issues && !onlyIssues} checked={onlyIssues}
        onChange={e => filter(e.target.checked)}/> 需核对 {issues}</label>
      {!!unmatched.length && <button className="btn-secondary btn-xs" title="跳到下一个未匹配小节"
        onClick={() => select(next)}>未匹配 {unmatched.length} ↓</button>}
    </div>
    <div className="alignment-list" ref={list}>{results!.rows.map((m, i) => {
      const index = i + range.from;
      const status = label(m);
      if (onlyIssues && (status === '候选' || m.inferred) && index !== selected) return null;
      const { startBeat, durationBeats } = snapshot.measures[index];
      const tempo = preview?.tempo;
      const seconds = tempo && tempo.movingTimeAtBeat(startBeat + durationBeats) - tempo.movingTimeAtBeat(startBeat);
      return <button key={index} aria-pressed={selected === index} title={labels[index].title} onClick={() => select(index)}>
        <b>第 {index + 1} 小节</b>
        <span>{m.missing ? '待定位' : formatTimeMs(m.start)}</span>
        <small className={m.inferred ? 'inferred' : status !== '候选' ? 'issue' : ''}>
          {results!.pins[index] !== undefined ? status === '候选' ? '已锁定' : status + ' · 已锁定' : status}
        </small>
        {!!seconds && <small>平均 {(60 * durationBeats / seconds).toFixed(1)} BPM</small>}
      </button>;
    })}</div>
  </aside>;
});

function MatchAdvice({ editor, match }: { editor: Editor; match: Match }) {
  const { range, selected, waits, setWaits } = editor;
  const [gap, setGap] = useState(match.gap.toFixed(3));
  if (match.missing) return <p className="issue">未找到可靠起点。先听谱再对照录音，确认确实漏奏才需要跳过。</p>;
  if (!match.gap) return null;
  return <div className="alignment-row extra">
    <label>前面多出约 {match.gap.toFixed(3)} 秒
      <input className="wide" type="number" step=".001" value={gap} onChange={e => setGap(e.target.value)}/>
    </label>
    <button className="btn-secondary btn-xs" disabled={!(Number(gap) > 0)}
      onClick={() => setWaits({ ...waits, [selected]: Number(gap) })}>用作停留</button>
    <button className="btn-secondary btn-xs" onClick={() => setWaits({ ...waits, [selected]: 0 })}>按变速处理</button>
    {waits[selected] !== undefined && <strong>{waits[selected] ? '停留 ' + waits[selected] + ' 秒' : '变速'}</strong>}
    {match.repeatFrom !== undefined && <small>可能多演了第 {match.repeatFrom + range.from + 1} 至 {selected} 小节，请试听后核对演奏顺序。</small>}
  </div>;
}

export function AlignmentReview({ state, editor }: { state: ProjectStoreState; editor: Editor }) {
  const { selected, range, results, labels } = editor;
  const match = results!.rows[selected - range.from];
  const selection = useReviewTracks(editor);
  const audio = useReviewAudio(state, editor, selection.tracks);
  const edge = useEdgePreview(editor);
  const [fit, setFit] = useState(false);

  const { stop } = audio;
  const { select: changeTarget } = editor;
  const select = useCallback((index: number) => {
    stop();
    changeTarget(index);
  }, [stop, changeTarget]);
  return <div className="alignment-review">
    <MeasureList editor={editor} select={select}/>
    <section className="alignment-detail">
      <EdgeFill editor={editor} audio={audio} edge={edge}/>
      <div className="alignment-row review-controls">
        <button aria-label="上一小节" disabled={selected <= range.from} className="icon-btn"
          onClick={() => select(selected - 1)}><ChevronLeft size={16}/></button>
        <strong title={labels[selected].title}><small>编辑</small> 第 {selected + 1} 小节</strong>
        <button aria-label="下一小节" disabled={selected + 1 >= range.to} className="icon-btn"
          onClick={() => select(selected + 1)}><ChevronRight size={16}/></button>
        <ReviewTracks editor={editor} selection={selection} onChange={editor.setInstruments}/>
        <button className="btn-secondary btn-xs listen-score" disabled={!selection.audible && audio.playing !== 'score'} title="当前试听不中断，下次听谱使用新选轨" onClick={audio.listenScore}>
          {audio.playing === 'score' ? '停止试听' : '听本小节曲谱'}
        </button>
        {selection.notice && <small>{selection.notice}</small>}
        {selection.tracks.length > 1 && <button className="btn-secondary btn-xs fit-tracks" aria-pressed={fit}
          onClick={() => setFit(!fit)}>{fit ? '恢复字号' : '适应高度'}</button>}
      </div>
      <ReviewScore editor={editor} tracks={selection.tracks} progress={audio.progress} select={select} fit={fit}/>
      <AlignmentWave editor={editor} state={state} audio={audio} plan={edge.plan} closeEdge={() => edge.choose(undefined)}/>
      {audio.warning && <p className="issue">{audio.warning}</p>}
      <MatchAdvice key={selected} editor={editor} match={match}/>
    </section>
  </div>;
}
