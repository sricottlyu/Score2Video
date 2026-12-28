import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { edgeReference, type Edge } from '@core/alignment/edgeFill';
import type { Match } from '@core/alignment/guide';
import { middlePlan, type Marks } from '@core/alignment/middleFill';
import type { Editor } from './useAlignment';

type Trial = { rows: Match[] } & ({ side: Edge; speed: string } | { side: 'middle'; left: Match });
export type FillPreview = ReturnType<typeof useFillPreview>;

export function useFillPreview(editor: Editor, stop: () => void) {
  const { snapshot, range, results, waits, selected, marks, setMarks, barName, missing } = editor;
  const rows = results!.rows;
  const row = rows[selected - range.from];
  const refs = useMemo(() => (['start', 'end'] as const)
    .map(side => edgeReference(snapshot, range, rows, side, waits)).filter(r => r !== undefined),
    [snapshot, range, rows, waits]);
  const gap = missing?.middle;
  const left = gap && rows[gap.left - range.from];
  const right = gap && rows[gap.right - range.from];

  // 试算基于选定的缺口。切换首尾、离开中段或撤回后，旧试算不会自行出现。
  const [pending, setTrial] = useState<Trial>();
  const trial = pending?.rows === rows ? pending : undefined;
  const ref = refs.find(r => r.side === trial?.side);
  const speed = trial && trial.side !== 'middle' ? trial.speed : '';
  const middle = trial?.side === 'middle' && trial.left === left;
  useLayoutEffect(() => {
    if (pending && !ref && !middle) setTrial(undefined);
  }, [pending, ref, middle]);
  const edge = useMemo(() => ref?.plan(Number(speed)), [ref, speed]);
  const insertion = useMemo(() => {
    if (!middle || !gap) return;
    const points: Marks = {};
    for (let i = gap.left + 1; i < gap.right; i++) {
      const text = marks.get(rows[i - range.from]);
      if (text !== undefined) points[i] = text;
    }
    try { return { plan: middlePlan(snapshot, range, results!, selected, points, waits, barName) }; }
    catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  }, [middle, gap, marks, rows, range, snapshot, results, selected, waits, barName]);

  // 橙线按匹配行保存在草稿里，停止重算和撤回顺序调整时可还原。锁定时刻由分析结果单独管理。
  const original = row.missing ? '' : row.start.toFixed(3);
  const sec = marks.get(row) ?? original;
  const setSec = useCallback((value: string) => {
    setMarks(prev => {
      const next = new Map(prev);
      if (value === original) next.delete(row);
      else next.set(row, value);
      return next;
    });
  }, [row, original, setMarks]);

  const cursor = sec === '' ? NaN : Number(sec);
  const estimate = gap ? left!.start + (right!.start - left!.start) * (selected - gap.left) / (gap.right - gap.left) : row.start;
  const guideTime = Number.isFinite(cursor) ? cursor : estimate;
  const focus = middle && gap ? { key: 'middle-' + gap.left, start: left!.start, end: right!.start } :
    ref ? { key: ref.side, start: edge?.filled[0]?.start, end: edge?.filled.at(-1)?.end } : undefined;
  const plan = edge ?? insertion?.plan;

  function choose(next: typeof ref) {
    if (!next || next === ref) return setTrial(undefined);
    const bpm = next.bpm;
    setTrial({ rows, side: next.side, speed: Number.isFinite(bpm) && bpm > 0 ? String(Number(bpm.toFixed(6))) : '' });
  }
  function setSpeed(value: string) {
    if (ref) setTrial({ rows, side: ref.side, speed: value });
  }
  function toggleMiddle() {
    setTrial(!middle && left ? { rows, side: 'middle', left } : undefined);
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
  return { refs, ref, speed, setSpeed, choose, edge, missing, gap, insertion, toggleMiddle, plan, adopt, undo,
    sec, original, setSec, cursor, guideTime, focus };
}
