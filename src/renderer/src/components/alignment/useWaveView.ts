import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Match } from '@core/alignment/guide';
import { waveView, zoomAt, type WaveView } from './reviewTimeline';
import type { ReviewAudio } from './useReviewAudio';

interface TrialFocus { key: string; start?: number; end?: number }
interface SavedView { row: Match; view: WaveView; follow: boolean; key?: string }

export function useWaveView(duration: number, preferred: RefObject<number>, row: Match,
  start: number, progress: ReviewAudio['progress'], pick: (time: number) => void, trial?: TrialFocus) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState(() => waveView(duration, preferred.current, start));
  const [follow, setFollow] = useState(true);
  // 同一帧可能收到多次触控板事件，以最近一次手势结果为基准。
  const latest = useRef(view);
  const target = useRef(row);
  const saved = useRef<SavedView>(undefined);
  const show = useCallback((next: WaveView) => {
    const current = latest.current;
    if (next.start === current.start && next.span === current.span) return;
    latest.current = next;
    if (!saved.current) preferred.current = next.span;
    setView(next);
  }, [preferred]);

  // 试算只是临时查看。第一次可见时缩放一次，输入 BPM 或改橙线时尊重用户手动平移。
  const key = trial?.key, a = trial?.start, b = trial?.end;
  useLayoutEffect(() => {
    const changed = target.current !== row;
    if (key) {
      saved.current ??= { row: target.current, view: latest.current, follow };
      if (saved.current.key !== key && a !== undefined && b !== undefined) {
        const left = Math.max(0, a), right = Math.min(duration, b);
        if (right > left) {
          setFollow(false);
          show(waveView(duration, Math.max((right - left) * 1.15, 2), (left + right) / 2));
          saved.current.key = key;
        }
      } else if (changed && (start < latest.current.start || start > latest.current.start + latest.current.span)) {
        show(waveView(duration, latest.current.span, start));
      }
    } else if (saved.current) {
      const before = saved.current;
      saved.current = undefined;
      setFollow(before.follow);
      show(before.row === row ? before.view : waveView(duration, before.view.span, start));
    } else if (changed) {
      show(waveView(duration, latest.current.span, start));
    }
    target.current = row;
  }, [duration, row, start, key, a, b, follow, show]);

  useLayoutEffect(() => {
    if (!follow) return;
    return progress.subscribe(frame => {
      const t = frame?.seconds;
      if (t === undefined) return;
      const v = latest.current;
      if (t < v.start || t > v.start + v.span * .88) show(waveView(duration, v.span, t, .18));
    });
  }, [duration, follow, progress, show]);

  useLayoutEffect(() => {
    const el = canvas.current!;
    const pointers = new Map<number, number>();
    let downX = 0, downY = 0;
    const nearStart = (e: PointerEvent) => Math.hypot(e.clientX - downX, e.clientY - downY) < 4;
    let moved = false;
    const fraction = (x: number) => Math.min(1, Math.max(0, (x - el.getBoundingClientRect().left) / el.clientWidth));
    function wheel(e: WheelEvent) {
      e.preventDefault();
      const v = latest.current;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1;
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(Math.max(-2, Math.min(2, e.deltaY * unit * .006)));
        show(zoomAt(v, duration, v.span * factor, fraction(e.clientX)));
      } else {
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (v.span >= duration || !delta) return;
        setFollow(false);
        show(waveView(duration, v.span, v.start + delta * unit / el.clientWidth * v.span, 0));
      }
    }
    function begin(e: PointerEvent) {
      if (e.button !== 0 || pointers.size >= 2) return;
      if (pointers.size === 0) {
        moved = false;
        downX = e.clientX;
        downY = e.clientY;
      } else moved = true;
      pointers.set(e.pointerId, e.clientX);
      if (e.isTrusted) el.setPointerCapture(e.pointerId);
    }
    function move(e: PointerEvent) {
      const before = pointers.get(e.pointerId);
      if (before === undefined || (!moved && nearStart(e))) return;
      moved = true;
      const v = latest.current;
      pointers.set(e.pointerId, e.clientX);
      const other = Array.from(pointers.entries()).find(([id]) => id !== e.pointerId)?.[1];
      const newSpan = other === undefined ? v.span :
        v.span * Math.max(8, Math.abs(before - other)) / Math.max(8, Math.abs(e.clientX - other));
      const anchor = other ?? before;
      const time = v.start + v.span * fraction(anchor);
      setFollow(false);
      show(waveView(duration, newSpan, time, fraction(other ?? e.clientX)));
    }
    function finish(e: PointerEvent) {
      if (!pointers.delete(e.pointerId)) return;
      if (e.type === 'pointerup' && !moved && nearStart(e)) {
        const v = latest.current;
        pick(v.start + fraction(e.clientX) * v.span);
      }
    }
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerdown', begin);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', finish);
    el.addEventListener('lostpointercapture', finish);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('pointerdown', begin);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', finish);
      el.removeEventListener('pointercancel', finish);
      el.removeEventListener('lostpointercapture', finish);
    };
  }, [duration, show, pick]);

  function pan(time: number) {
    setFollow(false);
    show(waveView(duration, view.span >= duration ? Math.min(10, duration / 3) : view.span, time));
  }

  function zoom(span: number, cursor: number) {
    const head = progress.read()?.seconds;
    const focus = follow && head !== undefined ? head : cursor;
    const fraction = (focus - view.start) / view.span;
    show(zoomAt(view, duration, span, fraction >= 0 && fraction <= 1 ? fraction : .5));
  }

  return { canvas, view, follow, setFollow, pan, zoom };
}
