import { TempoMap } from '../tempo/tempoMap';
import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import type { LoadedScoreBundle } from '../score/scoreLoader';
import { scoreGuide, type MatchRequest } from './guide';
import type { AnalysisRange } from './proposal';

// 用户锚点和匹配结果使用录音文件秒数，编辑器的关键帧仍使用工程秒数。
export function buildRequest(score: LoadedScoreBundle, snapshot: EditableProjectSnapshot, range: AnalysisRange,
  anchors: Record<number, number>): MatchRequest {
  const { from, to, protect } = range;
  const audio = snapshot.externalAudio;
  if (!audio || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 ||
      to <= from || to > snapshot.measures.length) throw new Error('请检查分析的起止小节。');
  const tempo = new TempoMap(snapshot);
  const pins: Record<number, number> = {};
  let startSec = Math.max(0, audio.clipStartSec - audio.offsetSec);
  let endSec = Math.min(audio.durationSec, audio.clipEndSec - audio.offsetSec);
  for (let i = from; i <= to; i++) {
    const beat = tempo.getBarStartBeat(i);
    const edge = i === to;
    const locked = edge ? i < tempo.measureCount || protect : (i === from && from > 0) || (protect && tempo.hasKeyframeAt(beat));
    const time = tempo.beatToTimeSec(beat, edge ? 'start' : 'resume') - audio.offsetSec;
    if (locked) pins[i - from] = time;
    else if (!edge && anchors[i] !== undefined) pins[i - from] = anchors[i];
  }
  let prev = -Infinity;
  for (const time of Object.values(pins)) {
    if (!Number.isFinite(time) || time < startSec - .001 || time > endSec + .001 || time <= prev) {
      throw new Error('锚点越过裁剪线或顺序冲突，请检查录音偏移、分析范围和时刻。');
    }
    prev = time;
  }
  if (pins[0] !== undefined) startSec = Math.max(startSec, pins[0] - .1);
  if (pins[to - from] !== undefined) endSec = Math.min(endSec, pins[to - from] + .1);
  return { bars: scoreGuide(score, tempo).slice(from, to), pins, startSec, endSec };
}
