import { HOLD_EPS, validateHolds } from '@core/tempo/scoreHolds';
import { clampBpm, type TempoMapEngine } from '@core/tempo/tempoMap';
import { curvePoints, isUniform } from '@core/tempo/tempoSegment';
import { roundToMs } from '@core/timeline/magneticSnap';
import { emptySelection, selectTempoSide } from './tempoSelection';
import { revealTimelineTime } from './timelineView';
import type { ProjectEdits, PlayheadAnchor } from './projectEdits';
import type { ProjectAccess, ProjectStoreState } from './projectStore';

type TempoActions = Pick<ProjectStoreState, 'setInitialBpm' | 'setOpeningTimeSignature' | 'insertKeyframe' |
  'moveKeyframe' | 'editSpeed' | 'makeSegmentUniform' | 'deleteKeyframe' | 'setCurveLock' | 'updateKeyframeTransition' |
  'setMeasureTimeSignature' | 'setHold' | 'alignBarline'>;

export function createTempoActions({ get }: ProjectAccess, edits: ProjectEdits): TempoActions {
  // 拖动中的每次求解都读取按下时的快照，求解后的引擎直接供预览使用。
  function changeTempo(
    commit: boolean,
    change: (engine: TempoMapEngine) => Partial<ProjectStoreState> | false,
    { fixedFrameId, anchor }: { fixedFrameId?: string | null; anchor?: PlayheadAnchor } = {}
  ) {
    const state = get();
    const base = edits.baseFor(commit);
    if (!state.scoreBundle || !base) return;
    const engine = base.tempoEngine.forEditing();
    const patch = change(engine);
    if (!patch) return;
    const keyframes = engine.getKeyframes();
    const next = { ...base.snapshot, keyframes, initialBpm: keyframes[0]?.rightBpm ?? null };
    // 侧栏等入口也能把选段改回匀速。提交时与撤销共用同一套选段规则，拖动中不切模式。
    const selection = commit && state.durationMode && patch.selectedKeyframeId === undefined
      ? selectTempoSide(state, state.selectedKeyframeId, state.selectedSide, keyframes) : null;
    edits.apply(next, {
      commit, engine, fixedFrameId, patch: selection ? { ...selection, ...patch } : patch,
      anchor: anchor ?? (state.activeTool === 'barline' ? 'time' : 'beat')
    });
  }

  return {
    setInitialBpm: bpm => {
      if (!Number.isFinite(bpm)) return;
      const safeBpm = clampBpm(bpm);
      changeTempo(true, engine => {
        const [start, end] = engine.getKeyframes();
        if (!start || !end) return false;
        engine.editSpeed(start.id, 'right', isUniform(start, end) ? 'span' : 'point', safeBpm);
        return {};
      });
    },

    setOpeningTimeSignature: (numerator, denominator) => {
      get().setMeasureTimeSignature(0, numerator, denominator);
    },

    insertKeyframe: beat => {
      const state = get();
      if (state.snapshot.initialBpm === null || !state.scoreBundle) return;
      const clamped = Math.max(0, Math.min(beat, state.tempoEngine.getTotalBeats()));
      const existing = state.snapshot.keyframes.find(k => Math.abs(k.beat - clamped) < 1e-8);
      if (existing) return state.setSelectedKeyframeId(existing.id);
      changeTempo(true, engine => selectTempoSide(state, engine.insertKeyframe(clamped), 'right'));
    },

    moveKeyframe: (id, beat) => {
      changeTempo(true, engine => engine.moveKeyframe(id, beat) && {
        timelineViewStartSec: revealTimelineTime(get(), engine.beatToTimeSec(beat))
      });
    },

    editSpeed: (id, side, edit, bpm, commit = true) => {
      changeTempo(commit, engine => {
        const result = engine.editSpeed(id, side, edit, bpm);
        if (!result) return false;
        if (edit === 'curve') {
          const fixed = side === 'right' ? '终点' : '起点';
          return { statusNotice: result.limited ?
            '已到曲线补偿的可调边界。已保留' + fixed + '速度和两端时刻，若要继续可改用「补偿另一端速度」。' : null };
        }
        if (edit !== 'balanced') return {};
        return { statusNotice: result.limited ? '等时调速已到边界。两端速度均需在 10–500 BPM 内，已保留原时长。' : null };
      }, { fixedFrameId: id });
    },

    makeSegmentUniform: (id, side, keepDuration) => {
      changeTempo(true, engine => engine.makeSegmentUniform(id, side, keepDuration) && {}, { fixedFrameId: id });
    },

    deleteKeyframe: id => {
      changeTempo(true, engine => engine.deleteTempoKeyframe(id) && emptySelection);
    },

    setCurveLock: (id, lock) => {
      changeTempo(true, engine => engine.setCurveLock(id, lock) && {}, { anchor: 'time' });
    },

    updateKeyframeTransition: (id, mode, cp, commit = true) => {
      // 手柄拖回预设的原坐标，仍然是原预设。主动点击“自定义”则要保留用户的选择。
      const base = edits.baseFor(commit);
      if (!commit && base && cp && mode === 'customBezier') {
        const frame = base.snapshot.keyframes.find(k => k.id === id);
        if (!frame) return;
        const start = curvePoints(frame);
        if (cp.x1 === start.x1 && cp.x2 === start.x2 && cp.y1 === start.y1 && cp.y2 === start.y2) {
          return edits.restoreBase(base);
        }
      }
      changeTempo(commit, engine => engine.setCurve(id, mode, cp) && {}, { fixedFrameId: get().selectedKeyframeId });
    },

    setMeasureTimeSignature: (measureIndex, numerator, denominator) => {
      const { snapshot } = get();
      const num = Math.min(32, Math.max(1, Math.round(numerator)));
      const den = [1, 2, 4, 8, 16].includes(denominator) ? denominator : 4;
      const engine = get().tempoEngine.forEditing();
      engine.applyTimeSignatureOverride(measureIndex, num, den);
      edits.apply({
        ...snapshot,
        openingNumerator: measureIndex === 0 ? num : snapshot.openingNumerator,
        openingDenominator: measureIndex === 0 ? den : snapshot.openingDenominator,
        measures: engine.getMeasures(),
        ...(snapshot.holds ? { holds: engine.getHolds() } : {}),
        keyframes: snapshot.initialBpm === null ? [] : engine.getKeyframes()
      }, { engine });
    },

    setHold: (beat, durationSec, pulses) => {
      const { snapshot, isPlaying, tempoEngine } = get();
      if (isPlaying || edits.isDragging() || snapshot.initialBpm === null) return;
      const holds = tempoEngine.getHolds().filter(h => Math.abs(h.beat - beat) > HOLD_EPS);
      if (durationSec !== null) holds.push({ beat, durationSec, pulses });
      holds.sort((a, b) => a.beat - b.beat);
      const next = { ...snapshot };
      if (holds.length) next.holds = validateHolds(holds, tempoEngine.getTotalBeats());
      else delete next.holds;
      edits.apply(next, { anchor: 'time' });
    },

    alignBarline: (index, time, options, commit = true) => {
      const state = get();
      const base = edits.baseFor(commit);
      if (!base || base.snapshot.initialBpm === null || !Number.isFinite(time)) return;
      const original = base.tempoEngine.beatToTimeSec(base.tempoEngine.getBarStartBeat(index));
      // 右键输入框展示到毫秒，确认原值不能改变底层时刻。拖动全程使用原始时间加鼠标位移。
      const target = commit ? roundToMs(time) : time;
      if (target === (commit ? Number(original.toFixed(3)) : original)) {
        if (!commit && state.snapshot !== base.snapshot) edits.restoreBase(base);
        return;
      }
      changeTempo(commit, engine => {
        const result = engine.alignBarline(index, target, options);
        if (!result) return false;
        return {
          ...selectTempoSide(base, result.id, 'left'),
          statusNotice: result.limited ? '已达到当前速度范围的边界。' : null
        };
      }, { anchor: 'time' });
    },
  };
}
