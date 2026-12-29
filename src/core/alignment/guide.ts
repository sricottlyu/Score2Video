import type { ExternalAudioSnapshot } from '../project/s2vProjectFile';
import { performanceEvents } from '../audio/performancePlan';
import type { LoadedScoreBundle } from '../score/scoreLoader';
import type { TempoMap } from '../tempo/tempoMap';
import type { TimeProtection } from './protection';

// 全部以录音文件秒数表示。工程偏移只在试听、读取拟合结果时换算一次。
export function recordingBounds(audio: ExternalAudioSnapshot) {
  return { start: Math.max(0, audio.clipStartSec - audio.offsetSec),
    end: Math.min(audio.durationSec, audio.clipEndSec - audio.offsetSec) };
}

export interface GuideHit {
  at: number;
  pitch: number[];
  weight: number;
}

export interface GuideBar {
  duration: number;
  hits: GuideHit[];
  hold: number;
}

export interface Match {
  start: number;
  end: number;
  quality: number;
  missing: boolean;
  gap: number;
  repeatFrom?: number;
  // 仅用于核对草稿，不能把补齐推算当作音频识别结果。
  inferred?: 'start' | 'end' | 'middle';
  reference?: true; // 中段试算中固定的橙线或受保护起点，不等于新建用户锁定。
}

// 行按选区排列，锁定、停留和用户输入始终以整首曲子的演奏小节索引为键。
export type BarTimes = Record<number, number>;
export interface AlignmentResults { rows: Match[]; pins: BarTimes; protection?: TimeProtection }

// 行号相对分析范围，小节号相对整首演奏。所有接口使用左闭右开的演奏区间。
export function missingRun(rows: Match[], offset: number, selected: number) {
  let start = selected - offset, end = start + 1;
  if (!rows[start]?.missing) return;
  while (rows[start - 1]?.missing) start--;
  while (rows[end]?.missing) end++;
  const from = offset + start, to = offset + end;
  const middle = start > 0 && end < rows.length ? { left: from - 1, right: to } : undefined;
  return { from, to, middle };
}

export function onlyMissing(results: AlignmentResults | undefined, offset: number, from: number, to: number) {
  if (!results || from >= to) return false;
  for (let i = from; i < to; i++) {
    if (!results.rows[i - offset]?.missing) return false;
  }
  return true;
}

// 录音位置只对应原来那一遍。重复不复制锁定，跳过删除段内的锁定，其余随演奏编号移动。
export function remapBars<T>(entries: Record<number, T>, from: number, to: number, mode: 'skip' | 'repeat') {
  const moved: Record<number, T> = {};
  const delta = mode === 'skip' ? from - to : to - from;
  for (const [key, value] of Object.entries(entries)) {
    const i = Number(key);
    if (mode === 'skip' && i >= from && i < to) continue;
    moved[i < to ? i : i + delta] = value;
  }
  return moved;
}

export interface MatchRequest {
  bars: GuideBar[];
  pins: Record<number, number>;
  startSec: number;
  endSec: number;
}

// 从曲谱事件构造参考，独立于音色绑定、独奏和预览延迟。保留按拍转换后的起音。
export function scoreGuide(score: LoadedScoreBundle, tempo: TempoMap): GuideBar[] {
  const starts: number[] = [];
  const bars: GuideBar[] = Array.from({ length: tempo.measureCount }, (_, i) => {
    const beat = tempo.getBarStartBeat(i);
    const start = tempo.beatToTimeSec(beat);
    starts.push(start);
    const end = tempo.beatToTimeSec(tempo.getBarStartBeat(i + 1), 'start');
    return { duration: end - start, hits: [], hold: tempo.holds.atBeat(beat)?.durationSec ?? 0 };
  });
  let i = 0;
  for (const e of performanceEvents(score, tempo)) {
    if (e.type !== 'note' || !e.velocity) continue;
    while (i + 1 < bars.length && e.time >= starts[i + 1] - .001) i++;
    const at = Math.max(0, e.time - starts[i]);
    if (at >= bars[i].duration) continue;
    const hits = bars[i].hits;
    let hit = hits.at(-1);
    if (!hit || at - hit.at > .032) {
      hit = { at, pitch: [], weight: 0 };
      hits.push(hit);
    }
    if (score.tracks[e.track]?.isPercussion) hit.weight += e.key === 35 || e.key === 36 || e.key === 38 ? 2 : .65;
    else {
      if (!hit.pitch.includes(e.key % 12)) hit.pitch.push(e.key % 12);
      hit.weight += .8;
    }
    hit.weight = Math.min(4, hit.weight);
  }
  for (const bar of bars) {
    for (const h of bar.hits) h.at /= bar.duration;
    if (bar.hits.length > 10) {
      // 分布取样，避免密集装饰音使某一小节支配整曲。
      const hits = bar.hits;
      bar.hits = Array.from({ length: 10 }, (_, j) => hits[Math.floor(j * hits.length / 10)]);
    }
  }
  return bars;
}
