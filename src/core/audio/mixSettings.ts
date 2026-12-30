import { pulseLength } from '../tempo/measureTiming';
import type { EditableProjectSnapshot } from '../project/s2vProjectFile';

export const MIX_RATE = 48000;

export interface AudioOptions {
  source: 'mix' | 'recording' | 'synth' | 'silent';
  countClick: boolean;
  songClick: boolean;
}

export function requireSource(s: EditableProjectSnapshot, source: AudioOptions['source']) {
  if (source === 'synth' && !s.sound.enabled) throw new Error('请先在「声音」中开启合成音轨。');
  if (source === 'recording' && !s.externalAudio?.enabled) throw new Error('请先在工程中导入并开启录音。');
}

// 工程只引用音源；音色目录、采样、解码状态属于运行时。
export interface BankRef { id: string; name: string; path?: string }
export interface Preset { bank: number; program: number; name: string }

// SoundFont 的低字节保存 MIDI 高位库号和鼓组标记，高字节保存低位库号。
export function soundFontBank(msb: number, lsb: number, drums = false) {
  return msb + (drums ? 128 : 0) + lsb * 256;
}

export interface BankInfo extends BankRef {
  presets: Preset[];
  size: number;
  error?: string;
  author?: string;
  version?: string;
  source: 'builtin' | 'library' | 'temporary';
}
export type Binding = { mode: 'auto' | 'none' } | { mode: 'manual'; font: BankRef; preset: Preset };
export interface TrackMix { gainDb: number; mute: boolean; solo: boolean; binding: Binding }
export type ClickMode = 'visual' | 'audio' | 'both' | 'off';

export interface SoundSettings {
  enabled: boolean;
  gainDb: number;
  font: BankRef;
  tracks: Record<number, TrackMix>;
  temporary: BankRef[];
  countMode: ClickMode;
  songMode: ClickMode;
  countGainDb: number;
  songGainDb: number;
  countPulses: number | null;
  grouped: boolean;
}

export const BUILTIN: BankRef = { id: 'builtin', name: '内置音源' };
export function defaultSound(): SoundSettings {
  return {
    enabled: true, gainDb: 0, font: BUILTIN, tracks: {}, temporary: [],
    countMode: 'both', songMode: 'visual', countGainDb: 0, songGainDb: 0,
    countPulses: null, grouped: false
  };
}

const initialTrack: TrackMix = { gainDb: 0, mute: false, solo: false, binding: { mode: 'auto' } };
export function trackMix(sound: SoundSettings, index: number): TrackMix {
  return sound.tracks[index] ?? initialTrack;
}

// 自定义拍数按拍号分母指定的单位输入。大拍只改变提示频率，不改变预备时长。
export function countInQuarters(s: Pick<EditableProjectSnapshot, 'countInBars' | 'measures' | 'sound'>): number {
  const first = s.measures[0];
  return (s.sound.countPulses ?? s.countInBars * (first?.numerator ?? 4)) * pulseLength(first?.denominator ?? 4);
}

export function groupSize(numerator: number, denominator: number, grouped: boolean): number {
  return grouped && numerator >= 6 && numerator % 3 === 0 && denominator >= 8 ? 3 : 1;
}
