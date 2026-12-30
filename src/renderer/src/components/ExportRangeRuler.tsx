import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent, type RefObject } from 'react';
import type { ProjectTiming } from '@core/project/projectTiming';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import { snapTimelineTime, timeToTimelineX } from '@core/timeline/magneticSnap';
import { formatTimeMs } from '@core/timeline/timecode';
import { moveRangeEdge, rangeBounds, switchRange, type ExportSelection } from '@core/video/exportRange';
import { useProjectStore } from '@renderer/store/projectStore';
import { centeredTimelineStart } from '@renderer/store/timelineView';
import type { CachedTimelineLayout } from './timelineCanvas';
import '../styles/exportRange.css';

type Edge = 'start' | 'end';
type HandleEvent = PointerEvent<HTMLButtonElement>;
interface Drag {
  id: number;
  edge: Edge;
  x: number;
  seconds: number;
  base: EditableProjectSnapshot;
  preview: ExportSelection;
}

const modes = [
  ['all', '全曲', '跟随工程首尾，包括预备拍、保留的录音和余韵'],
  ['time', '时间', '按工程时间拖动入点和出点，含入点，不含出点'],
  ['bars', '小节', '按展开后的演奏顺序选择，包含两端小节']
] as const;
const edges = ['start', 'end'] as const;

function locate(seconds: number) {
  const state = useProjectStore.getState();
  state.setTimelineViewport(centeredTimelineStart(state, seconds), state.timelinePxPerSec);
}

// 极短选段也要能分别拾取两端。只移动把手的点击区域，色带仍按原始秒数绘制。
function handleCenters(start: number, end: number, width: number) {
  const clamp = (x: number) => Math.max(10, Math.min(width - 10, x));
  if (start < 0 || end > width || clamp(end) - clamp(start) >= 22) {
    return { start: clamp(start), end: clamp(end) };
  }
  const center = Math.max(21, Math.min(width - 21, (start + end) / 2));
  return { start: center - 11, end: center + 11 };
}

// 操作区复用底部滚动条一行。仅在选段时，才在原时间刻度上方展开标尺。
export function useExportRangeRuler(
  snapshot: EditableProjectSnapshot, timing: ProjectTiming, layout: RefObject<CachedTimelineLayout | null>
) {
  const width = useProjectStore(s => s.timelineWidthPx);
  const start = useProjectStore(s => s.timelineViewStartSec);
  const scale = useProjectStore(s => s.timelinePxPerSec);
  const updateOutput = useProjectStore(s => s.updateOutput);
  const [drag, setDrag] = useState<Drag | null>(null);
  // 拖动只更新局部预览。松手前保存工程、打开导出窗口均只会读到已提交的值。
  const saved = snapshot.output.range;
  const active = drag?.base === snapshot ? drag : null;
  const range = active?.preview ?? saved;
  const bounds = rangeBounds(range, timing);
  const selected = range.kind !== 'all' && bounds;
  const dragging = !!active;
  const stale = !!drag && !active;

  useEffect(() => {
    const cancel = () => setDrag(null);
    if (stale) return cancel();
    if (!dragging) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z')) {
        e.preventDefault();
        cancel();
      }
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', cancel);
    };
  }, [dragging, stale]);

  function begin(e: HandleEvent, edge: Edge) {
    if (e.button !== 0 || drag || !bounds || saved.kind === 'all') return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id: e.pointerId, edge, x: e.clientX, seconds: bounds[edge], base: snapshot, preview: saved });
  }

  function move(e: HandleEvent, finish: boolean) {
    if (!active || e.pointerId !== active.id || saved.kind === 'all') return;
    const { edge, seconds, x } = active;
    const dx = e.clientX - x;
    const rawTimeSec = seconds + dx / scale;
    const grid = layout.current?.grid;
    const target = saved.kind === 'time' && grid ? snapTimelineTime({
      rawTimeSec, pxPerSec: scale, snapEnabled: useProjectStore.getState().snapEnabled,
      altPressed: e.altKey, barlines: grid.barlines, beatTicks: grid.beatTicks
    }).timeSec : rawTimeSec;
    const preview = dx === 0 ? saved : moveRangeEdge(saved, edge, target, timing);
    if (finish) {
      setDrag(null);
      if (preview !== saved) updateOutput({ range: preview });
    } else {
      setDrag({ ...active, preview });
    }
  }

  function cancel(e: HandleEvent) {
    if (e.pointerId === active?.id) setDrag(null);
  }

  function nudge(e: ReactKeyboardEvent, edge: Edge) {
    if (drag || range.kind === 'all' || !bounds || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const step = e.key === 'ArrowLeft' ? -1 : 1;
    if (range.kind === 'time') {
      const seconds = bounds[edge] + step * (e.shiftKey ? .1 : .001);
      updateOutput({ range: moveRangeEdge(range, edge, seconds, timing) });
    } else {
      const side = edge === 'start' ? 'from' : 'to';
      const next = { ...range, [side]: range[side] + step };
      if (rangeBounds(next, timing)) updateOutput({ range: next });
    }
  }

  const pixels = (seconds: number) => timeToTimelineX(seconds, start, scale);
  const x = { start: selected ? pixels(selected.start) : 0, end: selected ? pixels(selected.end) : 0 };
  const centers = handleCenters(x.start, x.end, width);
  const points = !selected ? [] : edges.map(edge => {
    const input = edge === 'start';
    const bar = range.kind === 'bars' ? (input ? range.from : range.to) : null;
    const seconds = selected[edge];
    const label = bar === null ? formatTimeMs(seconds)
      : '第 ' + bar + ' 节 · 原谱 M' + timing.tempoEngine.measureAt(bar - 1)!.originalBarNumber;
    return { edge, name: input ? '入' : '出', seconds, label, value: bar ?? seconds,
      visible: x[edge] >= 0 && x[edge] <= width };
  });

  const controls = <div className="export-range-controls" role="group" aria-label="导出范围">
    导出范围
    <div className="export-range-modes">
      {modes.map(([kind, name, title]) =>
        <button type="button" key={kind} data-kind={kind} title={title} aria-pressed={kind === range.kind}
          onClick={() => updateOutput({ range: switchRange(saved, kind, timing) })}>{name}</button>)}
    </div>
    {!bounds && <span role="alert">范围已失效，请重新选择</span>}
    {points.map(({ edge, name, seconds, label, visible }) =>
      <button type="button" className="export-range-point" data-visible={visible} key={edge}
        title={'在时间轴定位导出' + name + '点 · ' + formatTimeMs(seconds)}
        onClick={() => locate(seconds)}>{name} {label}</button>)}
  </div>;
  const ruler = selected && <div className="export-range-ruler">
    <div className="export-range-span" style={{ left: Math.max(0, x.start), right: Math.max(0, width - x.end) }} />
    {points.map(({ edge, name, label, value, visible }) =>
      <button key={edge} type="button" role="slider" data-edge={edge} style={{ left: centers[edge] }}
        aria-label={'导出' + name + '点'} aria-valuenow={value} aria-valuetext={label}
        aria-valuemin={range.kind === 'bars' ? 1 : timing.renderStartSec}
        aria-valuemax={range.kind === 'bars' ? timing.tempoEngine.measureCount : timing.renderEndSec}
        aria-hidden={!visible} tabIndex={visible ? 0 : -1}
        title={range.kind === 'bars' ? '拖动或按左右键选择小节' : '拖动或按左右键微调，按住 Alt 暂停磁吸'}
        onPointerDown={e => begin(e, edge)} onPointerMove={e => move(e, false)}
        onPointerUp={e => move(e, true)} onPointerCancel={cancel} onLostPointerCapture={cancel}
        onKeyDown={e => nudge(e, edge)}>{name}</button>)}
  </div>;
  return { controls, ruler, dragging };
}
