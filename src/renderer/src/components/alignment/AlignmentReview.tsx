import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatTimeMs } from '@core/timeline/timecode';
import type { Match } from '@core/alignment/guide';
import type { ProjectStoreState } from '@renderer/store/projectStore';
import type { Editor } from './useAlignment';
import { EdgeFill } from './EdgeFill';
import { useFillPreview } from './useFillPreview';
import { AlignmentWave } from './AlignmentWave';
import { ReviewScore } from './ReviewScore';
import { ReviewTracks, useReviewTracks } from './ReviewTracks';
import { useReviewAudio } from './useReviewAudio';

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
  results: NonNullable<Editor['results']>;
  select: (index: number) => void;
};

// 只依赖列表实际使用的状态，连续输入 BPM 或调整临时橙线时无需重绘整列小节。
const MeasureList = memo(function MeasureList({
  range, selected, preview, labels, onlyIssues, filter, waits, results, select
}: ListProps) {
  const list = useRef<HTMLDivElement>(null);
  const { status, issues, gaps } = useMemo(() => {
    const gaps: number[] = [];
    let issues = 0;
    const status = results.rows.map((m, i, rows) => {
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
  }, [selected, onlyIssues, status]);
  return <aside className="alignment-sidebar">
    <div className="review-filter">
      <label><input type="checkbox" disabled={!issues && !onlyIssues} checked={onlyIssues}
        onChange={e => filter(e.target.checked)}/> 需核对 {issues}</label>
      {!!gaps.length && <button className="btn-secondary btn-xs" disabled={next === selected}
        title={'连续未匹配的小节算一处，跳到第 ' + (next + 1) + ' 小节'}
        onClick={() => select(next)}>缺口 {gaps.length} 处 ↓</button>}
    </div>
    <div className="alignment-list" ref={list}>{results.rows.map((m, i) => {
      const index = i + range.from;
      const { text, issue } = status[i];
      if (onlyIssues && !issue && index !== selected) return null;
      const bpm = preview?.averageBpms[i];
      return <button key={index} aria-pressed={selected === index} title={labels[index].title} onClick={() => select(index)}>
        <b>第 {index + 1} 小节</b>
        <span>{m.missing ? '待定位' : formatTimeMs(m.start)}</span>
        <small className={m.inferred ? 'inferred' : issue ? 'issue' : ''}>
          {results.pins[index] !== undefined ? text === '候选' ? '已锁定' : text + ' · 已锁定' : text}
        </small>
        {bpm !== undefined && <small>平均 {bpm.toFixed(1)} BPM</small>}
      </button>;
    })}</div>
  </aside>;
});

function MatchAdvice({ editor, match }: { editor: Editor; match: Match }) {
  const { range, selected, waits, setWaits } = editor;
  const [gap, setGap] = useState(() => waits[selected] ? String(waits[selected]) : match.gap.toFixed(3));
  if (match.missing) return <p className="issue">未找到可靠起点。先听谱再对照录音，确认确实漏奏才需要跳过。</p>;
  if (!match.gap) return null;
  return <div className="alignment-row extra">
    <label>前面多出约 {match.gap.toFixed(3)} 秒 · 停留秒数
      <input className="wide" type="number" min=".001" step=".001" value={gap} onChange={e => setGap(e.target.value)}/>
    </label>
    <button className="btn-secondary btn-xs" disabled={!(Number(gap) >= .001)}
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
  useEffect(() => {
    window.score2videoApi?.reportAlignment?.(audio.playing ?? 'review', selection.tracks.length);
  }, [audio.playing, selection.tracks]);
  const trial = useFillPreview(editor, audio.stop);
  const [fit, setFit] = useState(false);

  const { stop } = audio;
  const { select: changeTarget } = editor;
  const select = useCallback((index: number) => {
    stop();
    changeTarget(index);
  }, [stop, changeTarget]);
  return <div className="alignment-review">
    <MeasureList range={range} results={results!} selected={selected} labels={labels} select={select}
      preview={editor.preview} waits={editor.waits} onlyIssues={editor.onlyIssues} filter={editor.filter}/>
    <section className="alignment-detail">
      <EdgeFill editor={editor} audio={audio} trial={trial}/>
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
      <ReviewScore editor={editor} tracks={selection.tracks} progress={audio.progress} select={select} fit={fit} recording={audio.playing === 'recording'}/>
      <AlignmentWave editor={editor} state={state} audio={audio} trial={trial}/>
      {audio.warning && <p className="issue">{audio.warning}</p>}
      <MatchAdvice key={selected} editor={editor} match={match}/>
    </section>
  </div>;
}
