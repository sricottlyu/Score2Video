import type { model } from '@coderline/alphatab';
import { SaxesParser } from 'saxes';
import { soundFontBank } from '../audio/mixSettings';
import { readScoreText } from './scoreContainer';

type Declaration = number | 'declared' | undefined;
export interface Instrument { program: number | null; bank: number; reason?: string }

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
    if (track && declarations.get(track) === undefined) {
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

function declarations(source: Uint8Array | string, tracks: model.Track[]): Declaration[] {
  if (typeof source !== 'string') {
    // GP3–5 的每条轨道由固定的通道表指定音色，不使用文本名称猜测。
    if (new TextDecoder().decode(source.subarray(1, 23)).startsWith('FICHIER GUITAR PRO')) {
      return tracks.map(t => t.playbackInfo.program);
    }
  }
  const text = typeof source === 'string' ? source : readScoreText(source);
  if (!text) return [];
  if (text.trimStart().startsWith('<')) return xmlPrograms(text);
  const parts = text.split(/\\track\b/i);
  if (parts.length > 1) parts.shift();
  return parts.map(part => /\\instrument\b/i.test(part) ? 'declared' : undefined);
}

export function readInstruments(source: Uint8Array | string, tracks: model.Track[]): Instrument[] {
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
    const declaration = written[i];
    const program = declaration === 'declared' ? info.program : declaration;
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
