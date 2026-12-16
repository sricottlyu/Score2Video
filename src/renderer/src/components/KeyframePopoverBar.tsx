import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Headphones, RotateCcw, Trash2, X } from 'lucide-react';
import { BEZIER_PRESETS, type BezierPresetName } from '@core/tempo/cubicBezier';
import { clampBpm, type TempoSegmentMode } from '@core/tempo/tempoMap';
import { useProjectStore } from '@renderer/store/projectStore';

const PRESET_LABELS: Record<BezierPresetName, string> = {
  linear: '线性',
  easeIn: '缓入',
  easeOut: '缓出'
};

/**
 * 选中速度关键帧时展开的紧凑属性与三次贝塞尔曲线微调条：
 * 严格遵循前置条件——仅在选中关键帧时出现，且末节点与阶跃段自动隐藏曲线手柄与助跑试听
 */
export function KeyframePopoverBar() {
  const scoreBundle = useProjectStore((s) => s.scoreBundle);
  const keyframes = useProjectStore((s) => s.snapshot.keyframes);
  const measures = useProjectStore((s) => s.snapshot.measures);
  const selectedKeyframeId = useProjectStore((s) => s.selectedKeyframeId);

  const setSelectedKeyframeId = useProjectStore((s) => s.setSelectedKeyframeId);
  const upsertKeyframeAtBeat = useProjectStore((s) => s.upsertKeyframeAtBeat);
  const deleteKeyframe = useProjectStore((s) => s.deleteKeyframe);
  const updateKeyframeTransition = useProjectStore((s) => s.updateKeyframeTransition);
  const resetKeyframePreset = useProjectStore((s) => s.resetKeyframePreset);
  const setMeasureTimeSignature = useProjectStore((s) => s.setMeasureTimeSignature);
  const startSegmentAudition = useProjectStore((s) => s.startSegmentAudition);
  const beginInteractiveEdit = useProjectStore((s) => s.beginInteractiveEdit);
  const commitInteractiveEdit = useProjectStore((s) => s.commitInteractiveEdit);

  const [lastPreset, setLastPreset] = useState<BezierPresetName>('linear');
  const [bpmDraft, setBpmDraft] = useState('');
  const dragHandleRef = useRef<'p1' | 'p2' | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const kfIndex = keyframes.findIndex((k) => k.id === selectedKeyframeId);
  const selectedKf = kfIndex >= 0 ? keyframes[kfIndex] : null;

  useEffect(() => {
    if (!selectedKf) return;
    setBpmDraft(String(Number(selectedKf.bpm.toFixed(1))));
    if (
      selectedKf.modeToNext === 'linear' ||
      selectedKf.modeToNext === 'easeIn' ||
      selectedKf.modeToNext === 'easeOut'
    ) {
      setLastPreset(selectedKf.modeToNext);
    }
  }, [selectedKf]);

  if (!scoreBundle || !selectedKf) {
    return null;
  }

  const nextKf = kfIndex < keyframes.length - 1 ? keyframes[kfIndex + 1] : null;
  const hasNextKeyframe = nextKf !== null;
  const showBezierControls = hasNextKeyframe && selectedKf.modeToNext !== 'step';
  const canDelete = selectedKf.beat > 1e-4 && keyframes.length > 1;

  const ownerMeasure =
    measures.find(
      (m) =>
        selectedKf.beat >= m.startBeat - 1e-5 &&
        selectedKf.beat < m.startBeat + m.durationBeats - 1e-5
    ) ?? measures[0];

  const beatOffsetInMeasure = ownerMeasure
    ? Math.max(0, selectedKf.beat - ownerMeasure.startBeat)
    : 0;

  const handleBpmCommit = (raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val) || val <= 0) {
      setBpmDraft(String(Number(selectedKf.bpm.toFixed(1))));
      return;
    }
    const clamped = clampBpm(val);
    upsertKeyframeAtBeat({ beat: selectedKf.beat, bpm: clamped, commit: true });
  };

  const handleModeSelect = (mode: TempoSegmentMode) => {
    if (!hasNextKeyframe) return;
    if (mode === 'linear' || mode === 'easeIn' || mode === 'easeOut') {
      setLastPreset(mode);
      updateKeyframeTransition(selectedKf.id, mode, { ...BEZIER_PRESETS[mode] }, true);
      return;
    }
    updateKeyframeTransition(selectedKf.id, mode, selectedKf.bezierToNext, true);
  };

  // 76x76 贝塞尔交互小画板拖拽逻辑（内框边距 8px，有效坐标区 60x60）
  const PAD = 8;
  const SIZE = 60;
  const cp = selectedKf.bezierToNext;
  const p1x = PAD + cp.x1 * SIZE;
  const p1y = PAD + (1 - cp.y1) * SIZE;
  const p2x = PAD + cp.x2 * SIZE;
  const p2y = PAD + (1 - cp.y2) * SIZE;

  const updateHandleFromPointer = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const handle = dragHandleRef.current;
    if (!svg || !handle) return;

    const rect = svg.getBoundingClientRect();
    const normX = Math.min(1, Math.max(0, (clientX - rect.left - PAD) / SIZE));
    const normY = Math.min(1, Math.max(0, 1 - (clientY - rect.top - PAD) / SIZE));

    const nextCp =
      handle === 'p1'
        ? { ...cp, x1: Number(normX.toFixed(3)), y1: Number(normY.toFixed(3)) }
        : { ...cp, x2: Number(normX.toFixed(3)), y2: Number(normY.toFixed(3)) };

    updateKeyframeTransition(selectedKf.id, 'customBezier', nextCp, false);
  };

  const onSvgPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!dragHandleRef.current) return;
    updateHandleFromPointer(e.clientX, e.clientY);
  };

  const onSvgPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!dragHandleRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragHandleRef.current = null;
    commitInteractiveEdit();
  };

  return (
    <div className="keyframe-popover-bar">
      <div className="kf-section">
        <span className="kf-badge">
          {ownerMeasure ? `M${ownerMeasure.originalBarNumber}` : 'M1'}
          {beatOffsetInMeasure > 0.01 ? ` +${beatOffsetInMeasure.toFixed(2)}拍` : ' 开头'}
        </span>

        <label className="kf-inline-field">
          <span>BPM</span>
          <input
            type="number"
            min={10}
            max={500}
            step={0.5}
            value={bpmDraft}
            onChange={(e) => setBpmDraft(e.target.value)}
            onBlur={() => handleBpmCommit(bpmDraft)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                handleBpmCommit(bpmDraft);
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
        </label>

        {ownerMeasure && (
          <div className="kf-inline-field" title="修改该小节起生效的拍号（保持与曲谱小节 1:1 对齐）">
            <span>拍号</span>
            <input
              type="number"
              className="kf-tiny-num"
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

      {hasNextKeyframe && (
        <div className="kf-section">
          <span className="kf-label-muted">
            向下一节点 ({selectedKf.bpm.toFixed(0)} → {nextKf.bpm.toFixed(0)})：
          </span>
          <div className="kf-mode-pills">
            <button
              type="button"
              className={selectedKf.modeToNext === 'step' ? 'is-active' : ''}
              onClick={() => handleModeSelect('step')}
            >
              阶跃保持
            </button>
            {(['linear', 'easeIn', 'easeOut'] as BezierPresetName[]).map((preset) => (
              <button
                key={preset}
                type="button"
                className={selectedKf.modeToNext === preset ? 'is-active' : ''}
                onClick={() => handleModeSelect(preset)}
              >
                {PRESET_LABELS[preset]}
              </button>
            ))}
            {selectedKf.modeToNext === 'customBezier' && (
              <span className="kf-custom-tag">自定义曲线</span>
            )}
          </div>
        </div>
      )}

      {showBezierControls && (
        <div className="kf-section kf-bezier-group">
          <svg
            ref={svgRef}
            width={76}
            height={76}
            className="bezier-pad-svg"
            onPointerMove={onSvgPointerMove}
            onPointerUp={onSvgPointerUp}
          >
            <rect x={PAD} y={PAD} width={SIZE} height={SIZE} className="bezier-pad-grid" />
            <line
              x1={PAD}
              y1={PAD + SIZE}
              x2={PAD + SIZE}
              y2={PAD}
              className="bezier-pad-diag"
            />
            <line x1={PAD} y1={PAD + SIZE} x2={p1x} y2={p1y} className="bezier-pad-arm" />
            <line x1={PAD + SIZE} y1={PAD} x2={p2x} y2={p2y} className="bezier-pad-arm" />
            <path
              d={`M ${PAD} ${PAD + SIZE} C ${p1x} ${p1y}, ${p2x} ${p2y}, ${PAD + SIZE} ${PAD}`}
              className="bezier-pad-curve"
            />
            <circle
              cx={p1x}
              cy={p1y}
              r={5}
              className="bezier-pad-handle is-p1"
              onPointerDown={(e) => {
                e.stopPropagation();
                dragHandleRef.current = 'p1';
                svgRef.current?.setPointerCapture(e.pointerId);
                beginInteractiveEdit();
              }}
            />
            <circle
              cx={p2x}
              cy={p2y}
              r={5}
              className="bezier-pad-handle is-p2"
              onPointerDown={(e) => {
                e.stopPropagation();
                dragHandleRef.current = 'p2';
                svgRef.current?.setPointerCapture(e.pointerId);
                beginInteractiveEdit();
              }}
            />
          </svg>

          <div className="kf-bezier-actions">
            <button
              type="button"
              className="btn-secondary"
              disabled={selectedKf.modeToNext !== 'customBezier'}
              onClick={() => resetKeyframePreset(selectedKf.id, lastPreset)}
              title={`恢复为最近预设：${PRESET_LABELS[lastPreset]}`}
            >
              <RotateCcw size={12} />
              <span>恢复预设</span>
            </button>
            <button
              type="button"
              className="btn-secondary kf-audition-btn"
              onClick={() => startSegmentAudition(selectedKf.id)}
              title="自动往前带 1 整小节助跑试听本段连续变速"
            >
              <Headphones size={12} />
              <span>局部试听</span>
            </button>
          </div>
        </div>
      )}

      <div className="kf-section kf-actions-right">
        {canDelete && (
          <button
            type="button"
            className="btn-danger-ghost"
            onClick={() => deleteKeyframe(selectedKf.id)}
            title="删除该中途速度关键帧 (Delete)"
          >
            <Trash2 size={13} />
            <span>删除</span>
          </button>
        )}
        <button
          type="button"
          className="icon-btn-sm"
          onClick={() => setSelectedKeyframeId(null)}
          title="收起关键帧属性条"
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
