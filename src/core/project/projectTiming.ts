import { countInQuarters } from '../audio/mixSettings';
import { computeRenderTimeBounds } from '../tempo/renderBounds';
import { TempoMap } from '../tempo/tempoMap';
import type { EditableProjectSnapshot } from './s2vProjectFile';

type TimingInput = Pick<EditableProjectSnapshot, 'measures' | 'keyframes' | 'holds'>;

// 已发布的快照按引用共享不变分支。改音量、录音裁剪或预览选项不影响拍位和秒数的换算。
export function tempoFor(input: TimingInput, base: { snapshot: TimingInput; tempoEngine: TempoMap }) {
  const prior = base.snapshot;
  return input.measures === prior.measures && input.keyframes === prior.keyframes && input.holds === prior.holds
    ? base.tempoEngine : new TempoMap(input);
}

// 主工程和临时试听使用同一套边界。已知速度图时直接沿用，避免重建整份曲谱的时间映射。
export function projectTiming(snapshot: EditableProjectSnapshot, tempoEngine = new TempoMap(snapshot)) {
  const scoreEndTimeSec = tempoEngine.getScoreEndTimeSec();
  const bounds = computeRenderTimeBounds({
    countInEnabled: snapshot.countInEnabled,
    countInDurationSec: -tempoEngine.beatToTimeSec(-countInQuarters(snapshot)),
    scoreEndTimeSec,
    synthEnabled: snapshot.sound.enabled && snapshot.measures.length > 0,
    externalAudio: snapshot.externalAudio ?? undefined
  });
  return { tempoEngine, scoreEndTimeSec, ...bounds };
}

export type ProjectTiming = ReturnType<typeof projectTiming>;
