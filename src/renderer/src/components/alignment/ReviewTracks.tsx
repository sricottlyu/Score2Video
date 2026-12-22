import { useEffect, useMemo, useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { voiceRoutes } from '@core/audio/performancePlan';
import type { Editor } from './useAlignment';

// 自动模式只根据编辑目标挑选乐器。连续播放跨过小节线时不切换乐器或重新排版。
export function useReviewTracks({ score, snapshot, selected, instruments }: Editor) {
  const bound = useMemo(() => new Set(voiceRoutes(score.tracks, { ...snapshot.sound, enabled: true })
    .map(v => v.track)), [score, snapshot.sound]);
  const sounding = score.tracks.filter(({ index }) => score.unrolledScore.tracks[index].staves.some(staff =>
    staff.bars[selected]?.voices.some(v => v.beats.some(b => !b.isRest && b.notes.length))));
  const visible = sounding.filter(t => snapshot.visibleTrackIndices.includes(t.index));
  const available = visible.length ? visible : sounding;
  const auto = available.find(t => bound.has(t.index)) ?? available[0]
    ?? score.tracks[snapshot.visibleTrackIndices[0]] ?? score.tracks[0];
  const tracks = useMemo(() => instruments ?? [auto.index], [instruments, auto.index]);
  const notes = sounding.filter(t => tracks.includes(t.index));
  const audible = notes.some(t => bound.has(t.index));
  const notice = !notes.length ? '所选轨道本小节休止' : !audible ? '有音符的轨道未绑定音色' :
    notes.some(t => !bound.has(t.index)) ? '未绑定音色的轨道仅显示' : '';
  return { tracks, bound, audible, notice };
}

export function ReviewTracks({ editor, selection, onChange }: {
  editor: Editor; selection: ReturnType<typeof useReviewTracks>; onChange: (tracks?: number[]) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const { tracks, bound } = selection;
  const all = editor.score.tracks;
  const name = (i: number) => all[i].name || '音轨 ' + (i + 1);
  const label = !editor.instruments ? '自动 · ' + name(tracks[0]) : tracks.length === all.length
    ? '全部 ' + tracks.length + ' 轨' : tracks.length === 1 ? name(tracks[0]) : '已选 ' + tracks.length + ' 轨';
  useEffect(() => {
    const node = menu.current!;
    const dismiss = (e: Event) => {
      if (node.open && !node.contains(e.target as Node)) node.open = false;
    };
    function escape(e: KeyboardEvent) {
      if (node.open && e.key === 'Escape') {
        e.preventDefault();
        node.open = false;
        node.querySelector('summary')?.focus();
      }
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape, true);
    };
  }, []);
  return <details className="review-tracks" ref={menu}>
    <summary className="btn-secondary btn-xs" aria-label="核对音轨" title={label}>
      <span>{label}</span><ChevronDown size={14}/>
    </summary>
    <div className="review-options">
      <div className="alignment-row">
        <button className="btn-secondary btn-xs" onClick={() => onChange()}>自动选轨</button>
        <button className="btn-secondary btn-xs" onClick={() => onChange(all.map(t => t.index))}>全选</button>
      </div>
      {all.map(({ index }) => <label key={index}>
        <input type="checkbox" checked={tracks.includes(index)} disabled={tracks.length === 1 && tracks[0] === index}
          onChange={e => onChange(e.target.checked ? [...tracks, index].sort((a, b) => a - b) :
            tracks.filter(i => i !== index))}/>
        <span>{index + 1} · {name(index)}</span>
        {!bound.has(index) && <small>未绑定</small>}
      </label>)}
    </div>
  </details>;
}
