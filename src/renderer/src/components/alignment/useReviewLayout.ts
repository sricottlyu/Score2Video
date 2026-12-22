import { NotationElement } from '@coderline/alphatab';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createScoreApi, readScoreLayout } from '../scoreLayout';
import type { Editor } from './useAlignment';

type Layout = NonNullable<ReturnType<typeof readScoreLayout>> & {
  score: Editor['score'];
  tracks: number[];
  bars: { index: number; x: number; w: number }[];
};

// 一个谱面只保留一个后台排版器和一个待处理选择。连续勾选时，
// 即使上一次排版尚未完成，也无需重启线程或逐一处理所有中间状态。
export function useReviewLayout(host: RefObject<HTMLDivElement | null>, { score, snapshot }: Editor, tracks: number[]) {
  const request = useRef<(selection: number[]) => void>(null);
  const [layout, setLayout] = useState<Layout>();
  const [failed, setFailed] = useState(false);

  useLayoutEffect(() => {
    const element = host.current!;
    let api: ReturnType<typeof createScoreApi> | undefined;
    let pending: number[] | undefined;
    let queued: number[] | undefined;
    let timer: number | undefined;
    let timeout: number;
    const off: (() => void)[] = [];

    function dispose() {
      clearTimeout(timer);
      clearTimeout(timeout);
      pending = queued = undefined;
      for (const remove of off.splice(0)) remove();
      api?.destroy();
      api = undefined;
    }
    function fail() {
      dispose();
      setLayout(undefined);
      setFailed(true);
    }
    function finished() {
      if (!pending || !api) return;
      const selection = pending;
      pending = undefined;
      clearTimeout(timeout);
      if (queued) {
        // 若新请求已经过了合并窗口，等当前回调结束后再启动。
        if (timer === undefined) timer = window.setTimeout(render, 0);
        return;
      }
      try {
        const line = api.boundsLookup?.staffSystems[0];
        const info = readScoreLayout(api, element, score, snapshot);
        if (!line?.bars.length || !info?.band) return fail();
        const bars = line.bars.map(({ index, realBounds: { x, w } }) => ({ index, x, w }));
        setLayout({ ...info, bars, score, tracks: selection });
      } catch { fail(); }
    }
    function render() {
      timer = undefined;
      if (pending || !queued) return;
      pending = queued;
      queued = undefined;
      try {
        if (!api) {
          api = createScoreApi(element, { useWorkers: true, lazy: true });
          api.settings.notation.elements.set(NotationElement.BarNumber, false);
          api.settings.display.padding = [10, 10, 10, 10];
          off.push(api.error.on(fail), api.postRenderFinished.on(finished));
          api.updateSettings();
        }
        timeout = window.setTimeout(fail, 12000);
        api.renderScore(score.unrolledScore, pending);
      } catch { fail(); }
    }
    request.current = selection => {
      setLayout(undefined);
      setFailed(false);
      queued = selection;
      clearTimeout(timer);
      timer = window.setTimeout(render, 90);
    };
    return () => {
      request.current = null;
      dispose();
    };
  }, [host, score, snapshot]);

  useLayoutEffect(() => { request.current?.(tracks); }, [host, score, snapshot, tracks]);

  // React 会先用新编号渲染，再清理旧排版。切谱和换轨的这一帧也不能复用旧索引。
  const current = layout?.score === score && layout.tracks === tracks ? layout : undefined;
  return { layout: current, failed, retry: () => request.current?.(tracks) };
}
