import { TempoMap } from '../tempo/tempoMap';
import { formatTimeMs } from '../timeline/timecode';
import { playedBar } from './barLabels';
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
  let previous: { name: string; time: number } | undefined;
  for (let i = from; i <= to; i++) {
    const beat = tempo.getBarStartBeat(i);
    const edge = i === to;
    const locked = edge ? i < tempo.measureCount || protect : (i === from && from > 0) || (protect && tempo.hasKeyframeAt(beat));
    if (!locked && (edge || anchors[i] === undefined)) continue;
    const time = locked ? tempo.beatToTimeSec(beat, edge ? 'start' : 'resume') - audio.offsetSec : anchors[i];
    const name = edge ? playedBar(to - 1) + '结束' : playedBar(i) + '起点';
    if (!Number.isFinite(time)) throw new Error(name + '时间无效，请重新点选录音位置。');
    if (time < startSec - .001 || time > endSec + .001) {
      const advice = !locked ? '请在波形内重新选点。' :
        (edge ? i < tempo.measureCount : i === from && from > 0)
          ? '这是局部范围的边界，请调整选段或录音偏移。'
          : '可取消「保留已有关键帧时刻与录音偏移」后重新分析，确认前工程不变。';
      throw new Error(`${name}对应录音 ${formatTimeMs(time)}，超出可用范围 ${formatTimeMs(startSec)} 至 ${formatTimeMs(endSec)}。${advice}`);
    }
    if (previous && time <= previous.time) {
      throw new Error(`${name}（${formatTimeMs(time)}）必须晚于${previous.name}（${formatTimeMs(previous.time)}）。请重新选点或解除手动锁定。`);
    }
    pins[i - from] = time;
    previous = { name, time };
  }
  if (pins[0] !== undefined) startSec = Math.max(startSec, pins[0] - .1);
  if (pins[to - from] !== undefined) endSec = Math.min(endSec, pins[to - from] + .1);
  return { bars: scoreGuide(score, tempo).slice(from, to), pins, startSec, endSec };
}
