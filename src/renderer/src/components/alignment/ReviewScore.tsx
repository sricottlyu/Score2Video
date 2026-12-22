import { memo, useLayoutEffect, useRef, useState } from 'react';
import { useReviewLayout } from './useReviewLayout';
import type { Editor } from './useAlignment';
import type { ReviewAudio } from './useReviewAudio';

const PAGE = 24;

export const ReviewScore = memo(function ReviewScore({ editor, tracks, progress, select, fit }: {
  editor: Editor; tracks: number[]; progress: ReviewAudio['progress']; select: (index: number) => void; fit: boolean;
}) {
  const { selected, labels, range } = editor;
  const host = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const total = labels.length;
  const count = total > 80 ? PAGE : total;
  const pageOf = (index: number) => Math.floor(index / count) * count;
  const [page, setPage] = useState(() => pageOf(selected));
  const first = Math.min(page, pageOf(total - 1));
  // RAF 不驱动整个乐谱更新。只在跨页、停止或切换编辑目标时切换排版窗口。
  useLayoutEffect(() => {
    let previous: number | undefined;
    return progress.subscribe(frame => {
      const index = frame ? frame.location?.index : selected;
      if (index === undefined) return; // 未匹配的空档不来回翻段。
      const next = Math.floor(index / count) * count;
      if (previous !== next) { previous = next; setPage(next); }
    });
  }, [progress, count, selected]);
  const { layout, ready, failed, retry } = useReviewLayout(host, editor, tracks, first, count);

  useLayoutEffect(() => {
    const el = viewport.current!;
    // 固定预留横向滚动条的位置，避免临界宽度下滚动条显隐反复改变排版比例。
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.offsetHeight - 12 }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const top = (layout?.band?.top ?? 0) - 6;
  const height = (layout?.band?.bottom ?? 0) - top + 6;
  const minScale = tracks.length === 1 ? .45 : fit ? .12 : .75;
  const scale = Math.max(minScale, Math.min(1.25, (size.height - 25) / height));
  const width = layout ? layout.spatial.totalWidth * scale + 10 : 0;
  const left = Math.max(0, (size.width - width) / 2);

  useLayoutEffect(() => {
    if (!layout) return;
    const el = viewport.current!;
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
  }, [layout, scale, left, size.width, selected, progress]);

  return <>
    {count < total && <div className="alignment-row review-pages" aria-label="长曲谱分页">
      <button className="btn-secondary btn-xs" disabled={first <= range.from}
        onClick={() => select(Math.max(range.from, first - 1))}>上一段谱面</button>
      <small>谱面 {first + 1}–{Math.min(total, first + count)} / {total} 小节 · 播放时自动翻段</small>
      <button className="btn-secondary btn-xs" disabled={first + count >= range.to}
        onClick={() => select(first + count)}>下一段谱面</button>
    </div>}
    <div className="alignment-sheet" aria-busy={!ready && !failed} ref={viewport} aria-label="滚动核对曲谱">
    <div className="review-page" style={{ width: width + left, height: height * scale + 24 }}>
      <div className="review-layer" style={{ left, top: 24 - top * scale,
        visibility: layout && !failed ? 'visible' : 'hidden', transform: 'scale(' + scale + ')' }}>
        <div ref={host}/>
      </div>
      {!failed && layout?.bars.map(({ index, x, w }) => <button key={index}
        type="button" aria-pressed={selected === index} title={labels[index].title}
        aria-label={'第 ' + (index + 1) + ' 小节'} tabIndex={index === selected ? 0 : -1}
        disabled={index < range.from || index >= range.to} onClick={() => select(index)}
        style={{ left: left + x * scale, width: w * scale }}>
        <span>{w * scale > 72 ? '第 ' + (index + 1) + ' 小节' : index + 1}</span>
      </button>)}
      <div className="score-head" hidden ref={cursor}/>
      {tracks.length > 1 && <div className="review-badges" aria-hidden="true">
        {layout?.badges.map(({ shortName, yCenter }, i) =>
          <span key={i} style={{ top: 24 + (yCenter - top) * scale }}>{shortName || tracks[i] + 1}</span>)}
      </div>}
    </div>
    {layout && !ready && <small className="review-updating" role="status">正在更新音轨…</small>}
    {!layout && <span className="review-error" role="status">{failed
      ? <>这组音轨排版失败，可减少音轨或 <button type="button" onClick={retry}>重试</button></>
      : '正在排版…'}</span>}
  </div></>;
});
