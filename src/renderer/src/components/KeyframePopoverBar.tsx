import { SpeedInput } from './SpeedInput';
import { segmentBpmLabels } from './tempoLane';
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { Headphones, Lock, LockOpen, Pencil, RotateCcw, Trash2, X } from 'lucide-react';
import type { BezierControlPoints, BezierPresetName } from '@core/tempo/cubicBezier';
import { planRampEdit } from '@core/tempo/rampEdit';
import { pulseOffset } from '@core/tempo/measureTiming';
import { curvePoints, isUniform, type CurveLock, type DurationMode, type SpeedEdit, type SpeedSide } from '@core/tempo/tempoSegment';
import { useProjectStore } from '@renderer/store/projectStore';
import { alignmentAt, pointerSpeedEdit, segmentAtSide } from '@renderer/store/tempoSelection';

const PRESETS = {
  linear: '线性', easeBoth: '两端缓', easeMiddle: '中间缓', easeIn: '缓入', easeOut: '缓出', customBezier: '自定义曲线'
};
const SHAPES = Object.keys(PRESETS) as (keyof typeof PRESETS)[];
const LOCKS = { both: '固定两端速度', left: '固定起点速度', right: '固定终点速度' };
const HINTS = {
  both: '两端速度不变，拖动一个手柄时另一个自动补偿。',
  left: '固定本段起点速度，两个手柄独立调整，自动计算终点速度。',
  right: '固定本段终点速度，两个手柄独立调整，自动计算起点速度。'
};
const EDITS = { point: '点操作', span: '段操作', keep: '不变' };

function EditButtons({ value, uniform, allowKeep, onChange }: {
  value: SpeedEdit | 'keep';
  uniform: boolean;
  allowKeep?: boolean;
  onChange: (edit: SpeedEdit | 'keep') => void;
}) {
  return <div className="kf-mode-pills">
    {(['point', 'span', 'keep'] as const).map(edit =>
      (allowKeep || edit !== 'keep') && (
        <button key={edit} type="button" disabled={edit === 'span' && !uniform}
          className={value === edit ? 'is-active' : ''} aria-pressed={value === edit}
          title={edit === 'span' ? '仅限匀速段，同时调整本段两端速度' :
            edit === 'point' ? '只调整本侧速度' : '保持后段速度，后续整体平移'}
          onClick={() => onChange(edit)}>{EDITS[edit]}</button>
      ))}
  </div>;
}

export function AlignmentBar({ beat }: { beat?: number }) {
  const frames = useProjectStore(s => s.snapshot.keyframes);
  const engine = useProjectStore(s => s.tempoEngine);
  const preference = useProjectStore(s => s.alignment);
  const setOptions = useProjectStore(s => s.setAlignment);
  const selectedId = useProjectStore(s => s.selectedKeyframeId);
  const { target, at, leftUniform, rightUniform, hasRight, choices, options } =
    alignmentAt(frames, selectedId, preference, beat);
  return (
    <div className="keyframe-popover-bar alignment-bar">
      <div className="kf-section"><span className="kf-label-muted">左侧</span>
        <EditButtons value={options.left} uniform={leftUniform}
          onChange={left => left !== 'keep' && setOptions({ ...choices, left })} />
      </div>
      {hasRight && <div className="kf-section"><span className="kf-label-muted">右侧</span>
        <EditButtons value={options.right} uniform={rightUniform}
          allowKeep onChange={right => setOptions({ ...choices, right })} />
      </div>}
      <span className="kf-label-muted">
        {target !== undefined ? engine.beatToTimeSec(target).toFixed(3) + ' s　' : ''}
        {at?.leftBpm !== undefined && '左 ' + Number(at.leftBpm.toFixed(2)) + '　'}
        {at?.rightBpm !== undefined && '右 ' + Number(at.rightBpm.toFixed(2))}
        {target === 0 ? ' BPM · 首线固定' : at ? ' BPM' : '单击加点 · 拖动对轨 · 右键输入时间'}
      </span>
    </div>
  );
}

export function KeyframePopoverBar({ editPosition }: { editPosition: (id: string) => void }) {
  const keyframes = useProjectStore(s => s.snapshot.keyframes);
  const engine = useProjectStore(s => s.tempoEngine);
  const id = useProjectStore(s => s.selectedKeyframeId);
  const side = useProjectStore(s => s.selectedSide);
  const speedEdit = useProjectStore(s => s.speedEdit);
  const durationMode = useProjectStore(s => s.durationMode);
  const keepDuration = durationMode !== null;
  const setMeasureTimeSignature = useProjectStore(s => s.setMeasureTimeSignature);
  const { setSelectedKeyframeId, setCurveLock, updateKeyframeTransition, editSpeed, setSpeedEdit, makeSegmentUniform,
    setDurationMode, startSegmentAudition, deleteKeyframe } = useProjectStore.getState();
  const { index, selected: selectedKf, a, b } = segmentAtSide(keyframes, id, side);
  if (!selectedKf || !a || !b) return null;

  const uniform = isUniform(a, b);
  const edit = pointerSpeedEdit(uniform, { speedEdit, durationMode });
  const selectedBpm = side === 'left' ? b.leftBpm! : a.rightBpm!;
  const labels = segmentBpmLabels(a.rightBpm!, b.leftBpm!);
  const selectedLabel = labels[side === 'left' ? 1 : 0];
  const memory = a.curveToNext;
  const preset = memory?.preset ?? 'linear';
  const mode = memory?.custom ? 'customBezier' : preset;
  const legacy = !uniform && memory?.legacyBeat;
  const cp = curvePoints(a);
  const duration = engine.movingTimeAtBeat(b.beat) - engine.movingTimeAtBeat(a.beat);
  const lock = memory?.fixed ?? 'both';
  const hint = '调整曲线形状时保持时长。' + HINTS[lock] + ' 直接调速由 BPM 旁的等时开关控制。';
  const linkedEnd = side === 'right' ? '终点' : '起点';
  const shapeMode = durationMode === 'curve';
  const shapeLimit = uniform ? '匀速段需先用「补偿另一端速度」拉出渐变。'
    : legacy ? '旧版曲线需先转为按秒编辑。' : '';
  const durationHint = '输入 BPM 或上下拖动三角形时，保持两端时刻。' +
    (shapeMode ? '固定' + linkedEnd + '速度，自动微调曲线形状。' : '保留曲线形状，自动调整' + linkedEnd + '速度。') +
    shapeLimit + '切换区间后自动关闭。';
  const unavailable = lock === 'both' ? '此预设需要改变端点速度，可切换到单侧固定。' :
    '保持时长需要另一端超出可用速度范围（10–500 BPM）。';
  const available = (key: typeof mode) => !!planRampEdit(a, b, key);
  const canConvert = legacy && available('customBezier');
  const ownerMeasure = selectedKf.beat < engine.getTotalBeats() - 1e-8
    ? engine.measureAt(engine.measureIndexAt(selectedKf.beat)) : undefined;
  const offset = ownerMeasure ? pulseOffset(ownerMeasure, selectedKf.beat) : 0;
  const offsetLabel = offset <= 0 ? '开头' : offset < 0.005 ? '不足0.01拍' : '+' + Number(offset.toFixed(2)) + '拍';
  const timeLabel = ownerMeasure ? 'M' + ownerMeasure.originalBarNumber + ' ' + offsetLabel : '曲尾';

  function sideButton(which: SpeedSide, bpm?: number) {
    if (bpm === undefined) return null;
    const label = which === side ? selectedLabel : Number(bpm.toFixed(2));
    return <button type="button" className={which === side ? 'is-active' : ''}
      title={label + ' BPM'} aria-pressed={which === side} onClick={() => setSelectedKeyframeId(selectedKf.id, which)}>
      {which === 'left' ? '◀ 左' : '右 ▶'}<span className="kf-side-value"> {label}</span>
    </button>;
  }

  return (
    <div className={uniform ? "keyframe-popover-bar" : "keyframe-popover-bar ramp-bar"}>
      <div className="kf-section">
        {index > 0 && index < keyframes.length - 1 ? (
          <button type="button" className="kf-badge kf-position-button" title="按小节和拍偏移移动关键帧"
            onClick={() => editPosition(selectedKf.id)}>{timeLabel}<Pencil size={11} /></button>
        ) : <span className="kf-badge" title="曲首和曲尾的位置固定">{timeLabel}</span>}
        <div className="kf-mode-pills">
          {sideButton('left', selectedKf.leftBpm)}
          {sideButton('right', selectedKf.rightBpm)}
        </div>
        <label className="kf-inline-field">BPM
          <SpeedInput key={selectedKf.id + side} bpm={selectedBpm} label={selectedLabel}
            commit={value => editSpeed(selectedKf.id, side, edit, value)} />
        </label>
        <div className="kf-duration" title={durationHint}>
          <button type="button" className="kf-duration-toggle" aria-label="等时调速" aria-pressed={keepDuration}
            title={(keepDuration ? '关闭' : '开启') + '等时调速。' + durationHint}
            onClick={() => setDurationMode(keepDuration ? null : 'balanced')}>
            {keepDuration ? <Lock size={12} /> : <LockOpen size={12} />}<span>等时调速</span>
          </button>
          {durationMode && (
            <select className="kf-duration-mode" aria-label="等时调速补偿方式" value={durationMode}
              onChange={e => setDurationMode(e.target.value as DurationMode)}>
              <option value="balanced">补偿另一端速度</option>
              <option value="curve" disabled={!!shapeLimit}>补偿曲线形状{uniform ? '（需先变速）' : legacy ? '（需按秒编辑）' : ''}</option>
            </select>
          )}
        </div>
        {(uniform || legacy) && (edit === 'point' || edit === 'span') && (
          <EditButtons value={edit} uniform={uniform} onChange={v => v !== 'keep' && setSpeedEdit(v)} />
        )}
        {ownerMeasure && (
          <div className="kf-inline-field kf-meter" title="修改该小节起生效的拍号（保持与曲谱小节 1:1 对齐）">
            <span>拍号</span>
            <input
              type="number"
              className="kf-tiny-num"
              aria-label="拍号分子"
              min={1}
              max={32}
              value={ownerMeasure.numerator}
              onChange={(e) =>
                setMeasureTimeSignature(
                  ownerMeasure.measureIndex,
                  Number(e.target.value),
                  ownerMeasure.denominator
                )
              }
            />
            <span>/</span>
            <select
              aria-label="拍号分母"
              value={ownerMeasure.denominator}
              onChange={(e) =>
                setMeasureTimeSignature(
                  ownerMeasure.measureIndex,
                  ownerMeasure.numerator,
                  Number(e.target.value)
                )
              }
            >
              {[2, 4, 8, 16].map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <div className="kf-section kf-transition">
        <div className="kf-segment-summary">
          <span className="kf-label-muted kf-segment-tempos">
            <span>{side === 'left' ? '前段' : '后段'} {uniform ? '匀速' : labels[0]}</span>
            {!uniform && <span>→ {labels[1]}</span>}
          </span>
          {(!uniform || keepDuration) && <span className="kf-badge" title={legacy ? '沿用原工程的按拍计时' : keepDuration ? durationHint : hint}>
            {legacy ? '旧版按拍' : keepDuration ? '锁时长' : '时长'} {duration.toFixed(3)}s
          </span>}
        </div>
        {!uniform && !legacy && (
          <label className="kf-inline-field" title={hint}>
            <select className="kf-curve-lock" aria-label="曲线速度固定模式" value={lock}
              onChange={e => setCurveLock(a.id, e.target.value as CurveLock)}>
              {Object.entries(LOCKS).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select>
          </label>
        )}
        {!uniform && <div className="kf-mode-pills">
          <button type="button" disabled={shapeMode}
            title={shapeMode ? '匀速会改变固定端速度。请先切换到「补偿另一端速度」。' :
              keepDuration ? '按本段平均速度恢复匀速，保持两端时刻，保留曲线记忆。' :
              `将${side === 'left' ? '上一帧的右速度' : '下一帧的左速度'}改为本侧的 ${selectedLabel} BPM，保留曲线记忆。改为匀速会改变时长，可用 Ctrl+Z 撤销。`}
            onClick={() => makeSegmentUniform(selectedKf.id, side, keepDuration)}>匀速</button>
          {legacy ? (
            <button type="button" disabled={!canConvert}
              title={canConvert ? '改为按秒编辑，保留时长与两端速度，段内拍点可能改变。可撤销。' : '此段无法在保持时长与两端速度的条件下转换，仍沿用旧版曲线。'}
              onClick={() => updateKeyframeTransition(a.id, 'customBezier')}>转为按秒编辑</button>
          ) : SHAPES.map(key => {
            const enabled = available(key);
            if (!enabled && lock === 'both') return null;
            return <button type="button" key={key} aria-pressed={mode === key} disabled={!enabled}
              className={mode === key ? 'is-active' : ''} title={enabled ? hint : unavailable}
              onClick={() => updateKeyframeTransition(a.id, key)}>{PRESETS[key]}</button>;
          })}
        </div>}
      </div>
      {!uniform && !legacy && <CurveEditor key={a.id} id={a.id} cp={cp}
        descending={b.leftBpm! < a.rightBpm!} preset={preset} custom={!!memory?.custom}
        hint={hint} resetLimit={available(preset) ? null : unavailable} />}
      <div className="kf-section kf-actions-right">
        <button type="button" className="btn-secondary kf-audition-btn" onClick={() => startSegmentAudition(a.id)}
          title="带一小节助跑试听本段"><Headphones size={13} /> 试听</button>
        {index > 0 && index < keyframes.length - 1 &&
          <button className="btn-danger-ghost" title="删除关键帧 (Delete)" onClick={() => deleteKeyframe(selectedKf.id)}>
            <Trash2 size={13} /> 删除
          </button>}
        <button className="icon-btn-sm" title="收起编辑栏" onClick={() => setSelectedKeyframeId(null)}><X size={13} /></button>
      </div>
    </div>
  );
}

function CurveEditor({ id, cp, preset, custom, descending, hint, resetLimit }: {
  id: string; cp: BezierControlPoints; preset: BezierPresetName; custom: boolean; descending: boolean;
  hint: string; resetLimit: string | null
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ point: number; original: BezierControlPoints; x: number; y: number; size: number } | null>(null);
  const { beginInteractiveEdit, commitInteractiveEdit, cancelInteractiveEdit, updateKeyframeTransition } = useProjectStore.getState();
  // 切分交叉手柄时，缩小坐标框为伸出的控制点留出空间。
  const shape = drag.current?.original ?? cp;
  const extra = Math.max(0, shape.x1 - 1, shape.y1 - 1, -shape.x2, -shape.y2);
  const SIZE = 60 / (1 + 2 * extra);
  const PAD = (76 - SIZE) / 2;
  const yAt = (fraction: number) => PAD + (descending ? fraction : 1 - fraction) * SIZE;
  const p1x = PAD + cp.x1 * SIZE;
  const p1y = yAt(cp.y1);
  const p2x = PAD + cp.x2 * SIZE;
  const p2y = yAt(cp.y2);

  function startDrag(e: ReactPointerEvent, point: number) {
    drag.current = { point, original: cp, x: e.clientX, y: e.clientY, size: SIZE };
    const svg = svgRef.current;
    if (svg && e.isTrusted) svg.setPointerCapture(e.pointerId);
    beginInteractiveEdit();
  }
  function onSvgPointerMove(e: ReactPointerEvent<SVGSVGElement>) {
    if (!drag.current) return;
    const { point, original, x, y, size } = drag.current;
    const dx = (e.clientX - x) / size;
    const dy = (descending ? e.clientY - y : y - e.clientY) / size;
    updateKeyframeTransition(id, 'customBezier', point === 1 ?
      { ...original, x1: original.x1 + dx, y1: original.y1 + dy } :
      { ...original, x2: original.x2 + dx, y2: original.y2 + dy }, false);
  }
  function finishDrag() {
    if (!drag.current) return;
    drag.current = null;
    commitInteractiveEdit();
  }
  function cancelDrag() {
    if (!drag.current) return;
    drag.current = null;
    cancelInteractiveEdit();
  }
  useEffect(() => {
    const reset = (e: KeyboardEvent) => { if (e.key === 'Escape') cancelDrag(); };
    window.addEventListener('keydown', reset);
    return () => window.removeEventListener('keydown', reset);
  }, []);

  return <div className="kf-section kf-bezier-group" title={'横轴为时间，纵轴为 BPM。' + hint}>
    <svg
      ref={svgRef}
      width={76}
      height={76}
      className="bezier-pad-svg"
      onPointerMove={onSvgPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag}
    >
      <rect x={PAD} y={PAD} width={SIZE} height={SIZE} className="bezier-pad-grid" />
      <line
        x1={PAD}
        y1={yAt(0)}
        x2={PAD + SIZE}
        y2={yAt(1)}
        className="bezier-pad-diag"
      />
      <line x1={PAD} y1={yAt(0)} x2={p1x} y2={p1y} className="bezier-pad-arm" />
      <line x1={PAD + SIZE} y1={yAt(1)} x2={p2x} y2={p2y} className="bezier-pad-arm" />
      <path
        d={`M ${PAD} ${yAt(0)} C ${p1x} ${p1y}, ${p2x} ${p2y}, ${PAD + SIZE} ${yAt(1)}`}
        className="bezier-pad-curve"
      />
      <circle
        cx={p1x}
        cy={p1y}
        r={5}
        className="bezier-pad-handle is-p1"
        onPointerDown={(e) => {
          e.stopPropagation();
          startDrag(e, 1);
        }}
      />
      <circle
        cx={p2x}
        cy={p2y}
        r={5}
        className="bezier-pad-handle is-p2"
        onPointerDown={(e) => {
          e.stopPropagation();
          startDrag(e, 2);
        }}
      />
    </svg>

    <button className="icon-btn-sm" disabled={!custom || !!resetLimit}
      title={resetLimit ?? '恢复预设 · ' + PRESETS[preset]}
      onClick={() => updateKeyframeTransition(id, preset)}><RotateCcw size={13} /></button>
  </div>;
}
