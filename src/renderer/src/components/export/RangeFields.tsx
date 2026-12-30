import type { ProjectTiming } from '@core/project/projectTiming';
import { formatTimeMs } from '@core/timeline/timecode';
import { switchRange, type ExportRange } from '@core/video/exportRange';
import { useProjectStore } from '@renderer/store/projectStore';
import { NumberField } from '../NumberField';

export function RangeFields({ timing }: { timing: ProjectTiming }) {
  const range = useProjectStore(s => s.snapshot.output.range);
  const update = useProjectStore(s => s.updateOutput);
  const { renderStartSec: start, renderEndSec: end, tempoEngine: tempo } = timing;
  const set = (range: ExportRange) => update({ range });
  const original = (index: number) => tempo.measureAt(index - 1)?.originalBarNumber;
  const modes = { all: '全曲', time: '时间', bars: '小节' } as const;
  return <div className="export-range">
    <div className="export-line">
      <strong>导出范围</strong>
      <div className="segmented-control">
        {(Object.keys(modes) as ExportRange['kind'][]).map(kind =>
          <button key={kind} type="button" className={range.kind === kind ? 'is-active' : ''}
            onClick={() => set(switchRange(range, kind, timing))}>{modes[kind]}</button>)}
      </div>
    </div>
    {range.kind === 'all' && <p>按工程首尾导出，包含预备拍、保留的录音和尾音。</p>}
    {range.kind === 'time' && <>
      <div className="export-pair">
        <label className="field-label">入点 · 秒
          <NumberField name="start" value={Number(range.start.toFixed(6))} step={.001} min={start} max={end}
            onValue={value => set({ ...range, start: Math.max(start, value) })} />
        </label>
        <label className="field-label">出点 · 秒
          <NumberField name="end" value={Number(range.end.toFixed(6))} step={.001} min={start} max={end}
            onValue={value => set({ ...range, end: Math.min(end, value) })} />
        </label>
      </div>
      <p>工程首拍为 0 秒。含入点，不含出点。也可以在工作台时间轴拖动两端。</p>
    </>}
    {range.kind === 'bars' && <>
      <div className="export-pair">
        <label className="field-label">起始小节 · 原谱 {original(range.from) ?? '—'}
          <NumberField name="from" min={1} max={tempo.measureCount} value={range.from}
            onValue={from => set({ ...range, from: Math.round(from) })} />
        </label>
        <label className="field-label">结束小节 · 原谱 {original(range.to) ?? '—'}
          <NumberField name="to" min={1} max={tempo.measureCount} value={range.to}
            onValue={to => set({ ...range, to: Math.round(to) })} />
        </label>
      </div>
      <p>按演奏顺序编号，共 {tempo.measureCount} 小节。包含两端小节，以停留结束后的首拍为界。</p>
    </>}
    <small>工程起止　{formatTimeMs(start)}　—　{formatTimeMs(end)}</small>
  </div>;
}
