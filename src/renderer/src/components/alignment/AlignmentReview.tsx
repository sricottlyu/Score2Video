import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatTimeMs } from '@core/timeline/timecode';
import { voiceRoutes } from '@core/audio/performancePlan';
import type { Match } from '@core/alignment/guide';
import type { ProjectStoreState } from '@renderer/store/projectStore';
import type { Editor } from './useAlignment';
import { AlignmentWave } from './AlignmentWave';
import { ScoreExcerpt } from './ScoreExcerpt';
import { useReviewAudio } from './useReviewAudio';

function label(m: Match) {
  return m.missing ? '未匹配' : m.repeatFrom !== undefined ? '疑似重复' : m.gap ? '多出录音' :
    m.quality < .55 ? '需核对' : '候选';
}

function MeasureList({ editor }: { editor: Editor }) {
  const { snapshot, range, results, selected, select, preview, labels } = editor;
  const { onlyIssues, filter } = editor;
  const list = useRef<HTMLDivElement>(null);
  const issues = results!.rows.filter(m => label(m) !== '候选').length;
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
    <label><input type="checkbox" disabled={!issues && !onlyIssues} checked={onlyIssues} onChange={e => filter(e.target.checked)}/> 只看需核对的 {issues} 处</label>
    <div className="alignment-list" ref={list}>{results!.rows.map((m, i) => {
      const index = i + range.from;
      const status = label(m);
      if (onlyIssues && status === '候选' && index !== selected) return null;
      const { startBeat, durationBeats } = snapshot.measures[index];
      const tempo = preview?.tempo;
      const seconds = tempo && tempo.movingTimeAtBeat(startBeat + durationBeats) - tempo.movingTimeAtBeat(startBeat);
      return <button key={index} aria-pressed={selected === index} title={labels[index].title} onClick={() => select(index)}>
        <b>第 {index + 1} 小节</b>
        <span>{m.missing ? '待定位' : formatTimeMs(m.start)}</span>
        <small className={status !== '候选' ? 'issue' : ''}>
          {results!.pins[index] !== undefined ? status === '候选' ? '已锁定' : status + ' · 已锁定' : status}
        </small>
        {!!seconds && <small>平均 {(60 * durationBeats / seconds).toFixed(1)} BPM</small>}
      </button>;
    })}</div>
  </aside>;
}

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
  const { selected, select, score, snapshot, range, results, labels, instrument, setInstrument } = editor;
  const match = results!.rows[selected - range.from];
  // 自动选轨时优先看当前有谱、有音色的可见轨道。手动指定后，换小节也保留选择。
  const voices = voiceRoutes(score.tracks, { ...snapshot.sound, enabled: true });
  const sounding = score.tracks.filter(({ index }) => score.unrolledScore.tracks[index].staves.some(staff =>
    staff.bars[selected]?.voices.some(v => v.beats.some(b => !b.isRest && b.notes.length))));
  const visible = sounding.filter(t => snapshot.visibleTrackIndices.includes(t.index));
  const available = visible.length ? visible : sounding;
  const auto = available.find(t => voices.some(r => r.track === t.index)) ?? available[0]
    ?? score.tracks[snapshot.visibleTrackIndices[0]] ?? score.tracks[0];
  const track = instrument ?? auto.index;
  const audio = useReviewAudio(state, editor, track);
  const silent = !sounding.some(t => t.index === track);
  const unavailable = silent ? '本小节休止，可切换乐器' : !audio.bound ? '该轨未绑定音色，可在「声音」中设置' : '';
  return <div className="alignment-review">
    <MeasureList editor={editor}/>
    <section className="alignment-detail">
      <div className="alignment-row excerpt-controls">
        <button aria-label="上一小节" disabled={selected <= range.from} className="icon-btn"
          onClick={() => select(selected - 1)}><ChevronLeft size={16}/></button>
        <strong title={labels[selected].title}>第 {selected + 1} 小节</strong>
        <button aria-label="下一小节" disabled={selected + 1 >= range.to} className="icon-btn"
          onClick={() => select(selected + 1)}><ChevronRight size={16}/></button>
        <select aria-label="核对乐器" value={instrument ?? 'auto'}
          onChange={e => setInstrument(e.target.value === 'auto' ? undefined : Number(e.target.value))}>
          <option value="auto">自动 · {auto.name || '音轨 ' + (auto.index + 1)}</option>
          {score.tracks.map(t => <option key={t.index} value={t.index}>{t.index + 1} · {t.name || '未命名音轨'}</option>)}
        </select>
        <button className="btn-secondary btn-xs" disabled={!!unavailable} onClick={audio.listenScore}>
          {audio.playing === 'score' ? '停止试听' : '听本小节曲谱'}
        </button>
        {unavailable && <small>{unavailable}</small>}
      </div>
      <ScoreExcerpt editor={editor} track={track}/>
      <AlignmentWave key={'wave-' + selected} editor={editor} state={state} audio={audio}/>
      {audio.warning && <p className="issue">{audio.warning}</p>}
      <MatchAdvice key={'advice-' + selected} editor={editor} match={match}/>
    </section>
  </div>;
}
