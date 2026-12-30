import { midi } from '@coderline/alphatab';
import { floorIndex } from '../floorIndex';
import { dbToLinearGain } from './gain';
import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import type { LoadedScoreBundle, ScoreTrackMetadata } from '../score/scoreLoader';
import { mapWrittenOffset, pulseCount, pulseLength } from '../tempo/measureTiming';
import type { TempoMap } from '../tempo/tempoMap';
import { countInQuarters, groupSize, trackMix, type BankRef, type ClickMode, type SoundSettings } from './mixSettings';

export type PerformanceEvent = { time: number; track: number; channel: number } & (
  | { type: 'note'; key: number; velocity: number; end: number }
  | { type: 'off'; key: number }
  | { type: 'bend'; value: number; key?: number }
  | { type: 'cc'; controller: number; value: number }
  | { type: 'program'; program: number }
);

export interface VoiceRoute {
  track: number;
  font: BankRef;
  bank: number;
  program: number;
  manual: boolean;
  gain: number;
}

export interface Click {
  time: number;
  strong: boolean;
  countIn: boolean;
}

export function voiceRoutes(tracks: ScoreTrackMetadata[], sound: SoundSettings): VoiceRoute[] {
  if (!sound.enabled) return [];
  const routes: VoiceRoute[] = [];
  for (const { index, program, bank } of tracks) {
    const mix = trackMix(sound, index);
    const gain = mix.mute ? 0 : dbToLinearGain(mix.gainDb);
    const binding = mix.binding;
    if (binding.mode === 'manual') {
      routes.push({ track: index, font: binding.font, bank: binding.preset.bank,
        program: binding.preset.program, manual: true, gain });
    } else if (binding.mode === 'auto' && program !== null) {
      routes.push({ track: index, font: sound.font, bank, program, manual: false, gain });
    }
  }
  // 解除音色绑定后仍保留用户的独奏偏好，只有已绑定的轨道参与独奏判断。
  if (routes.some(route => trackMix(sound, route.track).solo)) {
    for (const route of routes) if (!trackMix(sound, route.track).solo) route.gain = 0;
  }
  return routes;
}

// 编辑器单独显示分轨电平。只有实际发声时才乘合成总增益。
export function mixedVoiceRoutes(tracks: ScoreTrackMetadata[], sound: SoundSettings) {
  const routes = voiceRoutes(tracks, sound);
  const master = dbToLinearGain(sound.gainDb);
  for (const route of routes) route.gain *= master;
  return routes;
}

export function clickGains(sound: SoundSettings, songGain = dbToLinearGain(sound.songGainDb)) {
  return { countGain: dbToLinearGain(sound.countGainDb), songGain };
}

export function clickPlan(
  s: Pick<EditableProjectSnapshot, 'measures' | 'countInEnabled' | 'countInBars' | 'sound'>,
  tempo: TempoMap,
  selection?: { countClick: boolean; songClick: boolean }
): Click[] {
  const clicks: Click[] = [];
  const audible = (mode: ClickMode) => mode === 'both' || mode === 'audio';
  const first = s.measures[0];
  if (first && s.countInEnabled && (selection?.countClick ?? audible(s.sound.countMode))) {
    const unit = pulseLength(first.denominator);
    const length = countInQuarters(s);
    const step = groupSize(first.numerator, first.denominator, s.sound.grouped);
    // 例如预备 8 个八分音符，6/8 分组时从第 1、4、7 个细拍起敲。
    for (let i = 0; i * unit < length; i += step) {
      clicks.push({ time: tempo.beatToTimeSec(i * unit - length), strong: i % first.numerator === 0, countIn: true });
    }
  }
  if (selection?.songClick ?? audible(s.sound.songMode)) {
    for (let bar = 0; bar < tempo.measureCount; bar++) {
      const m = tempo.measureAt(bar)!;
      const unit = pulseLength(m.denominator);
      const step = groupSize(m.numerator, m.denominator, s.sound.grouped);
      for (let i = 0; i < pulseCount(m); i += step) {
        clicks.push({ time: tempo.beatToTimeSec(m.startBeat + i * unit), strong: i === 0, countIn: false });
      }
    }
    for (const h of tempo.holds.windows) {
      if (!h.pulses) continue;
      const n = tempo.measureAt(tempo.measureIndexAt(h.beat))!.numerator;
      for (let i = 0; i < h.pulses; i++) {
        clicks.push({ time: h.start + i * h.durationSec / h.pulses, strong: i % n === 0, countIn: false });
      }
    }
    if (tempo.holds.duration) clicks.sort((a, b) => a.time - b.time);
  }
  return clicks;
}

function readTicks({ unrolledScore }: LoadedScoreBundle) {
  // 直接消费 alphaTab 的原始演奏事件。保留逐音推弦，跳过它为导出文件添加的装饰音整体平移。
  const events: PerformanceEvent[] = [];
  const byte = (value: number) => Math.max(0, Math.min(127, Math.round(value)));
  const wheel = (value: number) => Math.max(0, Math.min(16383, Math.round(value)));
  const handler: midi.IMidiFileHandler = {
    addNote(track, time, length, key, velocity, channel) {
      if (!(length > 0)) return;
      const end = time + length;
      events.push({ type: 'note', track, channel, time, key: byte(key), velocity: byte(velocity), end });
    },
    addNoteBend(track, time, channel, key, value) {
      events.push({ type: 'bend', track, channel, time, key: byte(key), value: wheel(value) });
    },
    addBend(track, time, channel, value) {
      events.push({ type: 'bend', track, channel, time, value: wheel(value) });
    },
    addControlChange(track, time, channel, controller, value) {
      // 首音色和初始音色库只读核实过的原谱声明，不能让解析器的兜底值绕过绑定。
      if (time === 0 && (controller === 0 || controller === 32)) return;
      events.push({ type: 'cc', track, channel, time, controller, value: byte(value) });
    },
    addProgramChange(track, time, channel, program) {
      if (time > 0 && program >= 0 && program <= 127) events.push({ type: 'program', track, channel, time, program });
    },
    addRest() {}, addMetronome() {}, addTempo() {}, addTimeSignature() {}, finishTrack() {}, addTickShift() {}
  };
  const generator = new midi.MidiFileGenerator(unrolledScore, null, handler);
  generator.generate();
  events.sort((a, b) => a.time - b.time);
  const bars = generator.tickLookup.masterBars.map(({ start, end }) => ({ start, end }));
  return { events, bars };
}

const scores = new WeakMap<LoadedScoreBundle, ReturnType<typeof readTicks>>();
const scheduled = new WeakMap<TempoMap, { score: LoadedScoreBundle; events: PerformanceEvent[] }>();

export function performanceEvents(score: LoadedScoreBundle, tempo: TempoMap): PerformanceEvent[] {
  const cached = scheduled.get(tempo);
  if (cached?.score === score) return cached.events;
  const written = scores.get(score) ?? readTicks(score);
  scores.set(score, written);
  const { bars } = written;
  function seconds(tick: number) {
    const i = floorIndex(bars, tick, bar => bar.start);
    const bar = bars[i];
    const m = tempo.measureAt(i)!;
    const offset = mapWrittenOffset(tick - bar.start, bar.end - bar.start, m);
    return tempo.beatToTimeSec(m.startBeat + offset);
  }
  const events: PerformanceEvent[] = [];
  for (const e of written.events) {
    const time = seconds(e.time);
    if (e.type !== 'note') {
      events.push({ ...e, time });
      continue;
    }
    // 进入等待时松键，恢复点的新音按正常顺序发声。跳转重建状态也用相同的截止时间。
    const end = tempo.holds.release(time, seconds(e.end));
    events.push({ ...e, time, end }, { type: 'off', track: e.track, channel: e.channel, key: e.key, time: end });
  }
  events.sort((a, b) => a.time - b.time);
  scheduled.set(tempo, { score, events });
  return events;
}
