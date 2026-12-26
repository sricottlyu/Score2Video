import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { edgeReference, type Edge } from '@core/alignment/edgeFill';
import type { Match } from '@core/alignment/guide';
import { middleGap, middlePlan, type Marks } from '@core/alignment/middleFill';
import type { Editor } from './useAlignment';

type Trial = { side: Edge; speed: string } | { side: 'middle'; left: Match };
export type FillPreview = ReturnType<typeof useFillPreview>;

export function useFillPreview(editor: Editor, stop: () => void) {
  const { snapshot, range, results, waits, selected, marks, setMarks } = editor;
  const rows = results!.rows;
  const row = rows[selected - range.from];
  const refs = useMemo(() => (['start', 'end'] as const)
    .map(side => edgeReference(snapshot, range, rows, side, waits)).filter(r => r !== undefined),
    [snapshot, range, rows, waits]);
  const gap = useMemo(() => middleGap(results!, range.from, selected), [results, range.from, selected]);
  const left = gap && rows[gap.left - range.from];
  const right = gap && rows[gap.right - range.from];

  // 试算基于选定的缺口。切换首尾、离开中段或撤回后，旧试算不会自行出现。
  const [trial, setTrial] = useState<Trial>();
  const ref = refs.find(r => r.side === trial?.side);
  const speed = trial && trial.side !== 'middle' ? trial.speed : '';
  const middle = trial?.side === 'middle' && trial.left === left;
  useLayoutEffect(() => {
    if (trial && !ref && !middle) setTrial(undefined);
  }, [trial, ref, middle]);
  const edge = useMemo(() => ref?.plan(Number(speed)), [ref, speed]);
  const insertion = useMemo(() => {
    if (!middle || !gap) return;
    const points: Marks = {};
    for (let i = gap.left + 1; i < gap.right; i++) {
      const text = marks.get(rows[i - range.from]);
      if (text !== undefined) points[i] = text;
    }
    try { return { plan: middlePlan(snapshot, range, results!, selected, points, waits) }; }
    catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  }, [middle, gap, marks, rows, range, snapshot, results, selected, waits]);

  const [raw, setRaw] = useState('');
  useLayoutEffect(() => setRaw(row.missing ? '' : row.start.toFixed(3)), [row]);
  const sec = row.missing ? marks.get(row) ?? '' : raw;
  const setSec = useCallback((value: string) => {
    if (!row.missing) return setRaw(value);
    setMarks(prev => {
      const next = new Map(prev);
      if (value) next.set(row, value);
      else next.delete(row);
      return next;
    });
  }, [row, setMarks]);

  const cursor = sec === '' ? NaN : Number(sec);
  const estimate = gap ? left!.start + (right!.start - left!.start) * (selected - gap.left) / (gap.right - gap.left) : row.start;
  const guideTime = row.missing && Number.isFinite(cursor) ? cursor : estimate;
  const focus = middle && gap ? { key: 'middle-' + gap.left, start: left!.start, end: right!.start } :
    ref ? { key: ref.side, start: edge?.filled[0]?.start, end: edge?.filled.at(-1)?.end } : undefined;
  const plan = edge ?? insertion?.plan;

  function choose(next: typeof ref) {
    if (!next || next === ref) return setTrial(undefined);
    const bpm = next.bpm;
    setTrial({ side: next.side, speed: Number.isFinite(bpm) && bpm > 0 ? String(Number(bpm.toFixed(6))) : '' });
  }
  function setSpeed(value: string) {
    if (ref) setTrial({ side: ref.side, speed: value });
  }
  function toggleMiddle() {
    setTrial(!middle && left ? { side: 'middle', left } : undefined);
  }
  function adopt() {
    if (!plan) return;
    stop();
    editor.fill(plan);
    setTrial(undefined);
  }
  function undo() {
    stop();
    editor.undoFill();
    setTrial(undefined);
  }
  return { refs, ref, speed, setSpeed, choose, edge, gap, insertion, toggleMiddle, plan, adopt, undo,
    sec, setSec, cursor, guideTime, focus };
}
