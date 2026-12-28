import { useEffect, useImperativeHandle, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatTimeMs } from '@core/timeline/timecode';
import { visitRange } from '@core/alignment/reviewOrder';
import type { Match } from '@core/alignment/guide';
import type { ProjectStoreState } from '@renderer/store/projectStore';
import type { Editor } from './useAlignment';
import { EdgeFill } from './EdgeFill';
import { useFillPreview } from './useFillPreview';
import { AlignmentWave } from './AlignmentWave';
import { ReviewScore } from './ReviewScore';
import { ReviewTracks, useReviewTracks } from './ReviewTracks';
import { useReviewAudio, type ReviewAudio } from './useReviewAudio';
import { MeasureList } from './MeasureList';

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
    {match.repeatFrom !== undefined && <small>可能多演了{visitRange(editor.labels, match.repeatFrom + range.from, selected)}，请试听后核对演奏顺序。</small>}
  </div>;
}

interface ReviewProps {
  state: ProjectStoreState;
  editor: Editor;
}

// 录音标线、补齐和停留都依赖已识别的行。重新排序时将它们整体卸载，保留按新谱核对的能力。
function MatchedReview({ editor, state, audio, match, children }: ReviewProps & {
  audio: ReviewAudio; match: Match; children: ReactNode;
}) {
  const trial = useFillPreview(editor, audio.stop);
  return <>
    <EdgeFill editor={editor} audio={audio} trial={trial}/>
    {children}
    <AlignmentWave editor={editor} state={state} audio={audio} trial={trial}/>
    <MatchAdvice key={editor.selected} editor={editor} match={match}/>
  </>;
}

function PendingReview({ editor }: { editor: Editor }) {
  const { selected, anchors, pin } = editor;
  const anchor = anchors[selected];
  return <div className="alignment-row pending-review">
    <span>可继续看谱、试听或调整其他段。完成后点上方「重新分析」更新录音位置。</span>
    {anchor !== undefined && <>
      <strong>手动锁定 {formatTimeMs(anchor)}</strong>
      <button className="btn-secondary btn-xs pending-unpin" onClick={() => pin(null)}>解除锁定</button>
    </>}
  </div>;
}

export function AlignmentReview({ state, editor }: ReviewProps) {
  const { selected, range, results, labels } = editor;
  const match = results?.rows[selected - range.from];
  const selection = useReviewTracks(editor);
  const audio = useReviewAudio(state, editor, selection.tracks);
  useEffect(() => {
    window.score2videoApi?.reportAlignment?.(audio.playing ?? 'review', selection.tracks.length);
  }, [audio.playing, selection.tracks]);
  const [fit, setFit] = useState(false);

  const { select } = editor;
  useImperativeHandle(editor.stopAudition, () => audio.stop, [audio.stop]);
  const sheet = <>
    <div className="alignment-row review-controls">
      <button aria-label="上一小节" disabled={selected <= range.from} className="icon-btn"
        onClick={() => select(selected - 1)}><ChevronLeft size={16}/></button>
      <strong title={labels[selected].title}><small>编辑</small> {labels[selected].text}</strong>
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
  </>;
  return <div className="alignment-review">
    <MeasureList range={range} results={results} selected={selected} labels={labels} select={select}
      preview={editor.preview} anchors={editor.anchors} waits={editor.waits} onlyIssues={editor.onlyIssues} filter={editor.filter}/>
    <section className="alignment-detail">
      {match ? <MatchedReview editor={editor} state={state} audio={audio} match={match}>{sheet}</MatchedReview>
        : <>{sheet}<PendingReview editor={editor}/></>}
      {audio.warning && <p className="issue">{audio.warning}</p>}
    </section>
  </div>;
}
