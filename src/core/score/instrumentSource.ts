import { importer, Logger, LogLevel, type model, type Settings } from '@coderline/alphatab';
import { SaxesParser } from 'saxes';
import { soundFontBank } from '../audio/mixSettings';
import { readScoreText } from './scoreContainer';

type Declaration = number | undefined;
type TexScore = importer.alphaTex.AlphaTexScoreNode;
export type InstrumentSource = Uint8Array | string | TexScore | { invalidChannels: Set<number> };
export interface Instrument { program: number | null; bank: number; reason?: string }

export function importScore(bytes: Uint8Array, settings: Settings) {
  const load = () => importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  if (!new TextDecoder().decode(bytes.subarray(1, 23)).startsWith('FICHIER GUITAR PRO ')) {
    return { rawScore: load(), source: bytes };
  }
  // GP3–5 在端口或通道损坏时会补入钢琴 0。仅同步读取期间捕获这个诊断，保留原日志行为。
  const invalidChannels = new Set<number>();
  const { log, logLevel } = Logger;
  const warnings = logLevel !== LogLevel.None && logLevel <= LogLevel.Warning;
  try {
    if (!warnings) Logger.logLevel = LogLevel.Warning;
    Logger.log = {
      info: log.info.bind(log), debug: log.debug.bind(log),
      error: (...args) => { if (logLevel !== LogLevel.None) log.error(...args); },
      warning(category, message, ...details) {
        const match = /^Track (\d+) has an invalid MIDI port /.exec(message);
        if (match) invalidChannels.add(Number(match[1]) - 1);
        if (warnings) log.warning(category, message, ...details);
      }
    };
    return { rawScore: load(), source: { invalidChannels } };
  } finally {
    Logger.log = log;
    Logger.logLevel = logLevel;
  }
}

// 解析器会把缺失的音色补成钢琴或吉他。只扫描谱头，按原文件而非补齐后的数字判断。
function xmlPrograms(xml: string): Declaration[] {
  const declarations = new Map<string, Declaration>();
  const order: string[] = [];
  let track: string | undefined, firstInstrument = '', active = false;
  let parent = '', content = '';
  const stack: string[] = [];
  const parser = new SaxesParser();
  parser.on('opentag', tag => {
    const name = tag.name.split(':').pop()!;
    parent = stack.at(-1) ?? '';
    stack.push(name);
    content = '';
    if (name === 'score-part' || (parent === 'Tracks' && name === 'Track')) {
      track = tag.attributes.id;
      declarations.set(track, undefined);
      firstInstrument = '';
    } else if (name === 'score-instrument') {
      firstInstrument ||= tag.attributes.id;
    } else if (name === 'midi-instrument') {
      active = tag.attributes.id === firstInstrument;
    }
  });
  function append(s: string) { content += s; }
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', () => {
    const name = stack.pop();
    const value = content.trim();
    if (name === 'Tracks' && stack.at(-1) === 'MasterTrack') order.push(...value.split(/\s+/));
    if (track && active && (name === 'midi-channel' || name === 'midi-bank')) {
      const limit = name === 'midi-channel' ? 16 : 16384;
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > limit) declarations.set(track, NaN);
    } else if (track && declarations.get(track) === undefined) {
      const music = name === 'midi-program' && active;
      const gp = name === 'Program' && ['GeneralMidi', 'MIDI', 'MidiConnection', 'MIDISettings'].includes(parent);
      if (music || gp) declarations.set(track, /^\d+$/.test(value) ? Number(value) - Number(music) : NaN);
    }
    if (name === 'score-part' || name === 'Track') track = undefined;
    if (name === 'midi-instrument') active = false;
  });
  const end = /<\/(?:\w+:)?part-list\s*>|<\/Tracks\s*>\s*<(?:MasterBars|Bars|Rhythms|MasterTrack)\b/.exec(xml);
  if (end) parser.write(xml.slice(0, xml.indexOf('>', end.index) + 1));
  else parser.write(xml).close();
  return order.length ? order.map(id => declarations.get(id)) : Array.from(declarations.values());
}

function texPrograms(score: TexScore, tracks: model.Track[]): Declaration[] {
  // 直接读语法树中的命令，忽略注释和引号里的同名文本。
  const programs: Declaration[] = [];
  let index = -1;
  for (const bar of score.bars) {
    for (const meta of bar.metaData) {
      const tag = meta.tag.tag.text.toLowerCase();
      if (tag === 'track') index++;
      if (tag !== 'instrument') continue;
      const i = Math.max(0, index);
      const arg = meta.arguments?.arguments[0];
      if (arg && 'value' in arg && typeof arg.value === 'number') {
        programs[i] = arg.value;
      } else if (arg && 'text' in arg && typeof arg.text === 'string') {
        const name = arg.text.toLowerCase().replaceAll(' ', '');
        const program = tracks[i]?.playbackInfo.program;
        // alphaTab 对未知名称也返回 0，只有实际的钢琴名和打击乐声明才可接受该值。
        programs[i] = program === 0 && name !== 'acousticgrandpiano' && name !== 'percussion' ? NaN : program;
      } else programs[i] = NaN;
    }
  }
  return programs;
}

function declarations(source: InstrumentSource, tracks: model.Track[]): Declaration[] {
  if (typeof source !== 'string' && !(source instanceof Uint8Array)) {
    if ('bars' in source) return texPrograms(source, tracks);
    return tracks.map((t, i) => source.invalidChannels.has(i) ? NaN : t.playbackInfo.program);
  }
  const text = typeof source === 'string' ? source : readScoreText(source);
  if (!text) return [];
  if (text.trimStart().startsWith('<')) return xmlPrograms(text);
  return texPrograms(new importer.alphaTex.AlphaTexParser(text).read(), tracks);
}

export function readInstruments(source: InstrumentSource, tracks: model.Track[]): Instrument[] {
  let written: Declaration[];
  try {
    written = declarations(source, tracks);
  } catch {
    // 元数据不可用不阻止正常看谱，也不能据此让整首曲子发出默认音色。
    return tracks.map(() => ({ program: null, bank: 0, reason: '无法读取原谱音色声明' }));
  }
  return tracks.map((track, i) => {
    const info = track.playbackInfo;
    const drum = track.staves.some(s => s.isPercussion);
    const program = written[i];
    if (program === undefined) {
      return { program: null, bank: 0, reason: track.name ? '原谱只有轨名，未指定音色' : '原谱缺少乐器信息' };
    }
    if (!Number.isInteger(program) || program < 0 || program > 127 ||
        (!drum && program !== info.program) || !Number.isInteger(info.bank) || info.bank < 0 || info.bank > 16383) {
      return { program: null, bank: 0, reason: '原谱音色编号无效或无法识别' };
    }
    return { program, bank: drum ? 128 : soundFontBank(info.bank >> 7, info.bank & 127) };
  });
}
