import { clampAudioGainDb } from '../audio/gain';
import { BUILTIN, defaultSound, type BankRef, type Binding, type ClickMode, type SoundSettings } from '../audio/mixSettings';

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('工程声音设置损坏。');
  return value as Record<string, unknown>;
}

function ref(raw: unknown): BankRef {
  const { id, name, path } = record(raw);
  if (id === BUILTIN.id) return BUILTIN;
  if (typeof id !== 'string' || !id || typeof name !== 'string') throw new Error('工程音源引用损坏。');
  return { id, name, ...(typeof path === 'string' && path ? { path } : {}) };
}

function binding(raw: unknown): Binding {
  const entry = record(raw);
  if (entry.mode === 'auto' || entry.mode === 'none') return { mode: entry.mode };
  const { bank, program, name } = record(entry.preset);
  if (entry.mode !== 'manual' || typeof bank !== 'number' || !Number.isInteger(bank) || bank < 0 || bank > 65535 ||
      typeof program !== 'number' || !Number.isInteger(program) || program < 0 || program > 127 ||
      typeof name !== 'string') throw new Error('工程音色绑定损坏。');
  return { mode: 'manual', font: ref(entry.font), preset: { bank, program, name } };
}

function mode(value: unknown): ClickMode {
  if (value === 'audio' || value === 'visual' || value === 'both' || value === 'off') return value;
  throw new Error('工程节拍器模式无效。');
}

export function readSound(value: unknown, legacy: boolean): SoundSettings {
  // 旧工程当时只能播放外部录音，升级后不得凭空多出合成及敲击声。
  if (legacy) return { ...defaultSound(), enabled: false, countMode: 'visual' };
  const s = record(value);
  const gain = (db: unknown) => clampAudioGainDb(typeof db === 'number' ? db : 0);
  const tracks: SoundSettings['tracks'] = {};
  for (const [index, raw] of Object.entries(record(s.tracks))) {
    if (!/^\d+$/.test(index) || !Number.isSafeInteger(Number(index))) throw new Error('工程混音轨道编号无效。');
    const mix = record(raw);
    tracks[Number(index)] = {
      gainDb: gain(mix.gainDb), mute: mix.mute === true, solo: mix.solo === true, binding: binding(mix.binding)
    };
  }
  return {
    enabled: s.enabled === true, gainDb: gain(s.gainDb), font: ref(s.font), tracks,
    temporary: Array.isArray(s.temporary) ? s.temporary.map(ref) : [],
    countMode: mode(s.countMode), songMode: mode(s.songMode),
    countGainDb: gain(s.countGainDb), songGainDb: gain(s.songGainDb),
    countPulses: typeof s.countPulses === 'number' ? Math.max(1, Math.min(128, Math.round(s.countPulses))) : null,
    grouped: s.grouped === true
  };
}
