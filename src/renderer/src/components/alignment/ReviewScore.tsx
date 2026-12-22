import { NotationElement } from '@coderline/alphatab';
import { useLayoutEffect, useRef, useState } from 'react';
import { createScoreApi, readScoreLayout } from '../scoreLayout';
import type { Editor } from './useAlignment';
import type { ReviewAudio } from './useReviewAudio';

type Layout = NonNullable<ReturnType<typeof readScoreLayout>> & {
  bars: { index: number; x: number; w: number }[];
};

export function ReviewScore({ editor, tracks, progress, select, fit }: {
  editor: Editor; tracks: number[]; progress: ReviewAudio['progress']; select: (index: number) => void; fit: boolean;
}) {
  const { selected, score, snapshot, labels, range } = editor;
  const host = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [layout, setLayout] = useState<Layout>();
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    const el = viewport.current!;
    // 固定预留横向滚动条的位置，避免临界宽度下滚动条显隐反复改变排版比例。
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.offsetHeight - 12 }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // 只在谱或轨道变化时排版。沿用主预览的拍位映射，由 alphaTab 按可见范围加载横向分片。
  useLayoutEffect(() => {
    const element = host.current!;
    const api = createScoreApi(element);
    let active = true;
    setLayout(undefined);
    setFailed(false);
    api.settings.core.enableLazyLoading = true;
    api.settings.notation.elements.set(NotationElement.BarNumber, false);
    api.settings.display.padding = [10, 10, 10, 10];
    api.error.on(() => { if (active) setFailed(true); });
    api.postRenderFinished.on(() => {
      if (!active) return;
      const line = api.boundsLookup?.staffSystems[0];
      const info = readScoreLayout(api, element, score, snapshot);
      if (!line?.bars.length || !info?.band) return setFailed(true);
      const bars = line.bars.map(({ index, realBounds: { x, w } }) => ({ index, x, w }));
      setLayout({ ...info, bars });
    });
    try {
      api.updateSettings();
      api.renderScore(score.unrolledScore, tracks);
    } catch { setFailed(true); }
    return () => { active = false; api.destroy(); };
  }, [score, snapshot, tracks]);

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
    const target = layout.bars[selected];
    const buttons = el.querySelectorAll('.review-page button');
    let active: Element | undefined;
    const unsubscribe = progress.subscribe(frame => {
      const location = frame?.location;
      const current = location && buttons[location.index];
      if (current !== active) {
        active?.removeAttribute('aria-current');
        current?.setAttribute('aria-current', 'step');
        active = current;
      }
      head.hidden = !location;
      if (location) {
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

  return <div className="alignment-sheet" ref={viewport} aria-label="滚动核对曲谱">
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
    {failed && <span className="review-error">这段谱暂时无法显示，请切换音轨。</span>}
  </div>;
}
