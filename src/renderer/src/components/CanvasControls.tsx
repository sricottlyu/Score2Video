import { MAX_SIDE, MIN_SIDE, type CanvasSettings } from '@core/video/settings';
import { useProjectStore } from '@renderer/store/projectStore';
import { EditInput } from './EditInput';
import { NumberField } from './NumberField';

const sizes = [[1920, 1080], [2560, 1440], [3840, 2160], [1080, 1920]];

export function VideoModeButtons() {
  const mode = useProjectStore(s => s.snapshot.visual.videoMode);
  const update = useProjectStore(s => s.updateVisual);
  return <div className="segmented-control" aria-label="画面模式">
    <button type="button" className={mode === 'fullscreen' ? 'is-active' : ''}
      onClick={() => update({ videoMode: 'fullscreen' })}>全屏视频</button>
    <button type="button" className={mode === 'overlayStrip' ? 'is-active' : ''}
      onClick={() => update({ videoMode: 'overlayStrip' })}>透明叠加横条</button>
  </div>;
}

function useCanvas() {
  const { canvas, videoMode } = useProjectStore(s => s.snapshot.visual);
  const update = useProjectStore(s => s.updateVisual);
  const strip = videoMode === 'overlayStrip';
  const set = (patch: Partial<CanvasSettings>, commit = true) => update({ canvas: { ...canvas, ...patch } }, commit);
  return { canvas, strip, tight: strip && canvas.compact, set };
}

export function CanvasSize() {
  const { canvas: c, strip, tight, set } = useCanvas();
  const preset = sizes.findIndex(([w,h]) => w === c.width && h === c.height);
  const field = (key: 'width' | 'height' | 'stripHeight', label: string) =>
    <label className="field-label">{label}
      <NumberField name={key} min={MIN_SIDE} max={MAX_SIDE} step={2} value={c[key]}
        onValue={n => set({ [key]: n })} title="64 到 4320 像素，奇数会向上取整为偶数" />
    </label>;
  return <>
    {strip && <label className="checkbox-label">
      <input type="checkbox" name="compact" checked={c.compact} onChange={e => set({ compact: e.target.checked })} />
      只保留谱条高度
    </label>}
    {!tight && <select className="compact-select" aria-label="常用画幅" value={preset}
      onChange={e => {
        const [width, height] = sizes[Number(e.target.value)];
        set({ width, height });
      }}>
      <option value={-1} disabled>自定义画幅</option>
      {sizes.map(([w,h], i) => <option key={i} value={i}>{w} × {h}　{w > h ? '横屏' : '竖屏'}</option>)}
    </select>}
    <div className="canvas-sizes">
      {field('width', '宽度 · px')}
      {!tight && field('height', '高度 · px')}
      {strip && <label className="field-label">横条高度
        <select className="compact-select" name="heightMode" value={c.stripHeight ? 'fixed' : 'auto'}
          onChange={e => set({ stripHeight: e.target.value === 'auto' ? 0 : Math.min(c.height, 360) })}>
          <option value="auto">自动</option>
          <option value="fixed">指定</option>
        </select>
      </label>}
      {strip && !!c.stripHeight && field('stripHeight', '条高 · px')}
    </div>
  </>;
}

interface SliderProps {
  label: string;
  name: string;
  value: number;
  min?: number;
  max?: number;
  suffix?: string;
  onValue: (n: number, commit: boolean) => void;
}

export function Slider({ label, name, value, min = 0, max = 100, suffix = '%', onValue }: SliderProps) {
  return <label className="slider-field">
    <div className="slider-header"><span>{label}</span><strong>{value}{suffix}</strong></div>
    <EditInput type="range" name={name} min={min} max={max} step={1} value={value}
      onValue={(v, commit) => onValue(Number(v), commit)} />
  </label>;
}

export function CanvasPosition() {
  const { canvas: c, set, strip, tight } = useCanvas();
  return <>
    <Slider name="scale" label="谱面大小" value={c.scale} min={25} max={400}
      onValue={(scale, commit) => set({ scale }, commit)} />
    {!tight && (strip
      ? <Slider name="stripPosition" label="横条位置 · 从上到下" value={c.stripPosition}
          onValue={(stripPosition, commit) => set({ stripPosition }, commit)} />
      : <Slider name="position" label="谱面位置 · 从上到下" value={c.position}
          onValue={(position, commit) => set({ position }, commit)} />)}
    <Slider name="margin" label="首尾留白" value={c.margin} max={180} suffix=" px"
      onValue={(margin, commit) => set({ margin }, commit)} />
  </>;
}

export function IndicatorControls() {
  const { canvas: c, set } = useCanvas();
  const visual = useProjectStore(s => s.snapshot.visual);
  const update = useProjectStore(s => s.updateVisual);
  return <>
    <Slider name="anchorRatio" label="游标巡航驻留位置" value={Math.round(visual.anchorRatio * 100)}
      min={10} max={50} onValue={(v, commit) => update({ anchorRatio: v / 100 }, commit)} />
    <Slider name="cursorWidth" label="游标粗细" value={c.cursorWidth} min={1} max={16} suffix=" px"
      onValue={(cursorWidth, commit) => set({ cursorWidth }, commit)} />
    <div className="indicator-row">
      <Slider name="meterSize" label="拍灯大小" value={c.meterSize} min={50} max={200}
        onValue={(meterSize, commit) => set({ meterSize }, commit)} />
      <select className="compact-select" aria-label="拍灯位置" value={c.meterPosition}
        onChange={e => set({ meterPosition: e.target.value === 'top' ? 'top' : 'bottom' })}>
        <option value="top">顶部</option><option value="bottom">底部</option>
      </select>
    </div>
    <label className="checkbox-label">
      <input type="checkbox" checked={visual.showPinnedTrackBadges}
        onChange={e => update({ showPinnedTrackBadges: e.target.checked })} />
      显示轨道名角标
    </label>
    {visual.showPinnedTrackBadges && <div className="indicator-row">
      <Slider name="badgeSize" label="角标字号" value={c.badgeSize} min={10} max={40} suffix=" px"
        onValue={(badgeSize, commit) => set({ badgeSize }, commit)} />
      <select className="compact-select" aria-label="角标位置" value={c.badgeSide}
        onChange={e => set({ badgeSide: e.target.value === 'right' ? 'right' : 'left' })}>
        <option value="left">左侧</option><option value="right">右侧</option>
      </select>
    </div>}
  </>;
}
