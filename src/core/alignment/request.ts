import type { TempoMap } from '../tempo/tempoMap';
import { formatTimeMs } from '../timeline/timecode';
import { playedBar } from './barLabels';
import { TimeProtection } from './protection';
import type { ExternalAudioSnapshot } from '../project/s2vProjectFile';
import type { LoadedScoreBundle } from '../score/scoreLoader';
import { recordingBounds, scoreGuide, type GuideBar, type MatchRequest } from './guide';
import { analysisScope, validAnalysisRange, type AnalysisRange } from './scope';

// 每份草稿只持有当前谱面和速度图的参考。先校验锚点，第一次有效分析才读取演奏事件。
export function createRequestBuilder(score: LoadedScoreBundle, tempo: TempoMap) {
  let guide: GuideBar[] | undefined;
  return (audio: ExternalAudioSnapshot | null, range: AnalysisRange, anchors: Record<number, number>,
    barName = playedBar, saved?: TimeProtection): MatchRequest => {
    if (!audio || !validAnalysisRange(range, tempo.measureCount)) throw new Error('请检查分析的起止小节。');
    const interval = recordingInterval(audio, tempo, range, anchors, barName, saved);
    guide ??= scoreGuide(score, tempo);
    return { bars: guide.slice(range.from, range.to), ...interval };
  };
}

// 用户锚点和匹配结果使用录音文件秒数，编辑器的关键帧仍使用工程秒数。
function recordingInterval(audio: ExternalAudioSnapshot, tempo: TempoMap, range: AnalysisRange,
  anchors: Record<number, number>, barName: typeof playedBar, saved?: TimeProtection) {
  const { from, to } = range;
  const { fixedStart } = analysisScope(range, tempo.measureCount);
  const protection = saved ?? TimeProtection.capture(tempo, range);
  const pins: Record<number, number> = {};
  let { start: startSec, end: endSec } = recordingBounds(audio);
  let previous: { name: string; time: number } | undefined;
  for (let i = from; i <= to; i++) {
    const beat = tempo.getBarStartBeat(i);
    const edge = i === to;
    const fixed = edge ? protection.end : i === from && fixedStart
      ? protection.startTime(tempo, beat) : protection.at(beat);
    if (fixed === undefined && (edge || anchors[i] === undefined)) continue;
    const time = fixed !== undefined ? fixed - audio.offsetSec : anchors[i];
    const name = edge ? barName(to - 1) + '结束' : barName(i) + '起点';
    if (!Number.isFinite(time)) throw new Error(name + '时间无效，请重新点选录音位置。');
    if (time < startSec - .001 || time > endSec + .001) {
      const advice = fixed === undefined ? '请在波形内重新选点。' :
        (edge ? i < tempo.measureCount : i === from && from > 0)
          ? '此处连接选段外的谱面，请扩大选区，或选择「只演所选」。'
          : '可取消「锁定已有关键帧时刻」后重新分析，确认前工程不变。';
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
  return { pins, startSec, endSec };
}
