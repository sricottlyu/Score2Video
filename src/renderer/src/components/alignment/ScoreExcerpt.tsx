import { NotationElement } from '@coderline/alphatab';
import { useLayoutEffect, useRef, useState } from 'react';
import { createScoreApi } from '../scoreLayout';
import type { Editor } from './useAlignment';

interface Layout {
  width: number;
  height: number;
  top: number;
  bars: { index: number; x: number; w: number }[];
}

// 只排当前附近三个小节。直接读取草稿的展开谱，不改主视口的显示轨道、谱号或游标。
export function ScoreExcerpt({ editor, track }: { editor: Editor; track: number }) {
  const { selected, score, labels, range, select } = editor;
  const first = Math.max(0, Math.min(selected - 1, score.sequence.length - 3));
  const host = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [layout, setLayout] = useState<Layout>();
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    const el = viewport.current!;
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const api = createScoreApi(host.current!);
    let active = true;
    setLayout(undefined);
    setFailed(false);
    api.settings.notation.elements.set(NotationElement.BarNumber, false);
    Object.assign(api.settings.display, { startBar: first + 1, barCount: 3, padding: [10, 10, 10, 10] });
    api.error.on(() => { if (active) setFailed(true); });
    api.postRenderFinished.on(() => {
      if (!active) return;
      const line = api.boundsLookup?.staffSystems[0];
      if (!line?.bars.length) return setFailed(true);
      const bars = line.bars.map(({ index, realBounds: { x, w } }) => ({ index, x, w }));
      const last = bars[bars.length - 1];
      const top = Math.min(line.realBounds.y, line.visualBounds.y) - 6;
      const bottom = Math.max(...[line.realBounds, line.visualBounds].map(b => b.y + b.h));
      setLayout({ bars, width: last.x + last.w + 10, top, height: bottom - top + 6 });
    });
    try {
      api.updateSettings();
      api.renderScore(score.unrolledScore, [track]);
    } catch { setFailed(true); }
    return () => { active = false; api.destroy(); };
  }, [first, score, track]);

  // 密集谱面保留可读字号，横向不足时优先将当前小节置中。
  const scale = layout ? Math.max(.48, Math.min(1.35, (size.width - 1) / layout.width,
    (size.height - 25) / layout.height)) : 1;
  const left = layout ? Math.max(0, (size.width - layout.width * scale) / 2) : 0;
  useLayoutEffect(() => {
    const bar = layout?.bars.find(b => b.index === selected);
    const element = viewport.current!;
    if (bar) element.scrollLeft = (bar.x + bar.w / 2) * scale - element.clientWidth / 2;
  }, [selected, layout, scale, size.width]);

  return <div className="alignment-sheet" ref={viewport} aria-label="曲谱片段">
    <div className="excerpt-page" style={{ width: layout && layout.width * scale + left,
      height: layout && layout.height * scale + 24 }}>
      <div className="excerpt-layer" style={{ left, top: 24 - (layout?.top ?? 0) * scale,
        visibility: layout && !failed ? 'visible' : 'hidden', transform: 'scale(' + scale + ')' }}>
        <div ref={host}/>
      </div>
      {!failed && layout?.bars.map(({ index, x, w }) => <button key={index}
        type="button" aria-pressed={selected === index} title={labels[index].title}
        disabled={index < range.from || index >= range.to} onClick={() => select(index)}
        style={{ left: left + x * scale, width: w * scale }}>
        <span>{w * scale > 72 ? '第 ' + (index + 1) + ' 小节' : index + 1}</span>
      </button>)}
    </div>
    {failed && <span className="excerpt-error">这条谱暂时无法显示，请切换乐器。</span>}
  </div>;
}
