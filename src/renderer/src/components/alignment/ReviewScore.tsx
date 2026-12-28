import { memo, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useReviewLayout } from './useReviewLayout';
import { reviewPageSize } from './reviewScoreSection';
import type { Editor } from './useAlignment';
import type { ReviewAudio } from './useReviewAudio';

const LOOKAHEAD = 3;

interface ScoreProps {
  editor: Editor;
  tracks: number[];
  progress: ReviewAudio['progress'];
  select: (index: number) => void;
  fit: boolean;
}

export const ReviewScore = memo(function ReviewScore({ recording, ...props }: ScoreProps & { recording: boolean }) {
  const { editor: { selected, labels, range }, progress, select } = props;
  const total = labels.length;
  const count = reviewPageSize(total, props.editor.score.tracks.length);
  const [page, setPage] = useState(() => ({ first: Math.floor(selected / count) * count, ahead: false }));
  const first = Math.min(page.first, Math.floor((total - 1) / count) * count);
  const scrollTop = useRef(0);

  // 长谱只在接近边界时预排下一段。到界复用同一个组件和谱面，暂停、跳转或翻过后即释放多余页。
  useLayoutEffect(() => {
    let lastIndex: number | undefined;
    return progress.subscribe(frame => {
      const index = frame ? frame.location?.index : selected;
      if (index === lastIndex && index !== undefined) return;
      lastIndex = index;
      if (index === undefined) {
        // 未匹配的空档保留刚才的谱面，不随空白拍来回翻段。
        if (!recording) setPage(p => p.ahead ? { first: p.first, ahead: false } : p);
        return;
      }
      const first = Math.floor(index / count) * count;
      const ahead = recording && first + count < range.to && index >= first + count - LOOKAHEAD;
      setPage(p => p.first === first && p.ahead === ahead ? p : { first, ahead });
    });
  }, [progress, count, selected, recording, range.to]);

  const pages = page.ahead && first + count < range.to ? [first, first + count] : [first];
  return <>
    {count < total && <div className="alignment-row review-pages" aria-label="长曲谱分页">
      <button className="btn-secondary btn-xs" disabled={first <= range.from}
        onClick={() => select(Math.max(range.from, first - 1))}>上一段谱面</button>
      <small>第 {Math.floor(first / count) + 1} / {Math.ceil(total / count)} 段 · 共 {total} 小节 · 播放时自动翻段</small>
      <button className="btn-secondary btn-xs" disabled={first + count >= range.to}
        onClick={() => select(first + count)}>下一段谱面</button>
    </div>}
    <div className="review-book">
      {pages.map(start => <ReviewPage key={start} {...props} first={start} count={count}
        visible={start === first} scrollTop={scrollTop}/>)}
    </div>
  </>;
});

function ReviewPage({ editor, tracks, progress, select, fit, first, count, visible, scrollTop }: ScoreProps & {
  first: number; count: number; visible: boolean; scrollTop: RefObject<number>;
}) {
  const { selected, labels, range } = editor;
  const host = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { layout, ready, failed, retry } = useReviewLayout(host, editor, tracks, first, count);

  useLayoutEffect(() => {
    const el = viewport.current!;
    // 固定预留横向滚动条的位置，避免临界宽度下滚动条显隐反复改变排版比例。
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.offsetHeight - 12 }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const header = labels.slice(first, first + count).some(l => l.before || l.after) ? 44 : 24;
  const top = (layout?.band?.top ?? 0) - 6;
  const height = (layout?.band?.bottom ?? 0) - top + 6;
  const shownTracks = layout?.tracks ?? tracks;
  const minScale = shownTracks.length === 1 ? .45 : fit ? .12 : .75;
  const scale = Math.max(minScale, Math.min(1.25, (size.height - header - 1) / height));
  const width = layout ? layout.spatial.totalWidth * scale + 10 : 0;
  const left = Math.max(0, (size.width - width) / 2);

  useLayoutEffect(() => {
    if (!visible || !layout) return;
    const el = viewport.current!;
    el.scrollTop = scrollTop.current;
    const head = cursor.current!;
    const target = layout.bars.find(b => b.index === selected);
    const buttons = el.querySelectorAll('.review-page button');
    let active: Element | undefined;
    const unsubscribe = progress.subscribe(frame => {
      const location = frame?.location;
      const current = location && buttons[location.index - layout.first];
      if (current !== active) {
        active?.removeAttribute('aria-current');
        current?.setAttribute('aria-current', 'step');
        active = current;
      }
      head.hidden = !current;
      if (location && current) {
        const x = left + layout.spatial.beatToX(location.beat) * scale;
        head.style.transform = 'translateX(' + x + 'px)';
        el.scrollLeft = x - size.width * .36;
      } else if (!frame && target) {
        el.scrollLeft = left + (target.x + target.w / 2) * scale - size.width / 2;
      }
    });
    return () => {
      unsubscribe();
      active?.removeAttribute('aria-current');
    };
  }, [layout, scale, left, size.width, selected, progress, visible, scrollTop]);

  return <div className={visible ? 'alignment-sheet' : 'review-standby'} ref={viewport}
    aria-busy={!ready && !failed} aria-label="滚动核对曲谱" aria-hidden={!visible} tabIndex={visible ? undefined : -1}
    onScroll={e => { if (visible) scrollTop.current = e.currentTarget.scrollTop; }}>
    <div className="review-page" style={{ width: width + left, height: height * scale + header }}>
      <div className="review-layer" style={{ left, top: header - top * scale,
        visibility: layout && !failed ? 'visible' : 'hidden', transform: 'scale(' + scale + ')' }}>
        <div ref={host}/>
      </div>
      {visible && !failed && layout?.bars.map(({ index, x, w }) => {
        const label = labels[index];
        const width = w * scale;
        const note = [label.before, label.after].filter(Boolean).join(' · ');
        return <button key={index} type="button" aria-pressed={selected === index} title={label.title}
          data-before={label.before || undefined} data-after={label.after || undefined}
          aria-label={label.text} tabIndex={index === selected ? 0 : -1}
          disabled={index < range.from || index >= range.to} onClick={() => select(index)}
          style={{ left: left + x * scale, width }}>
          <span>{width > (label.suffix ? 140 : 72) ? label.text : label.compact}
            {note && <em className="score-seam">{note}</em>}
          </span>
        </button>;
      })}
      <div className="score-head" hidden ref={cursor}/>
      {visible && shownTracks.length > 1 && <div className="review-badges" aria-hidden="true">
        {layout?.badges.map(({ shortName, yCenter }, i) =>
          <span key={i} style={{ top: header + (yCenter - top) * scale }}>{shortName || shownTracks[i] + 1}</span>)}
      </div>}
    </div>
    {visible && layout && !ready && <small className="review-updating" role="status">正在更新音轨…</small>}
    {visible && !layout && <span className="review-error" role="status">{failed
      ? <>这组音轨排版失败，可减少音轨或 <button type="button" onClick={retry}>重试</button></>
      : '正在排版…'}</span>}
  </div>;
}
