import {
  BUILTIN, trackMix, type BankInfo, type BankRef, type Binding, type Preset, type SoundSettings
} from '@core/audio/mixSettings';
import type { Instrument } from '@core/score/instrumentSource';

// 工程快照只存引用，不把音色表、缓存和加载错误写进撤销栈。
export function bankRef(bank: BankRef): BankRef {
  return bank.id === BUILTIN.id ? BUILTIN : { id: bank.id, name: bank.name, path: bank.path };
}

// 临时导入但未绑定的音源参与目录检查，只有实际绑定的音源需要保留采样。
export function projectBanks(sound: SoundSettings) {
  const used = new Set([sound.font.id]);
  const refs = new Map<string, BankRef>();
  for (const ref of [sound.font, ...sound.temporary]) refs.set(ref.id, ref);
  for (const { binding } of Object.values(sound.tracks)) {
    if (binding.mode !== 'manual') continue;
    refs.set(binding.font.id, binding.font);
    used.add(binding.font.id);
  }
  refs.delete(BUILTIN.id);
  return { refs: [...refs.values()], used };
}

export function withBinding(sound: SoundSettings, index: number, binding: Binding) {
  return { tracks: { ...sound.tracks, [index]: { ...trackMix(sound, index), binding } } };
}

// 重连或入库一次提交，同一音源在各轨道和工程默认设置中使用一致的路径。
export function replaceRefs(sound: SoundSettings, refs: BankRef[], action: 'promote' | 'locate' | 'temporary') {
  const matches = new Map(refs.map(ref => [ref.id, ref]));
  const temporary = new Map(sound.temporary.map(ref => [ref.id, ref]));
  for (const ref of refs) {
    if (action === 'promote') temporary.delete(ref.id);
    else if (ref.id !== BUILTIN.id && (action === 'temporary' || temporary.has(ref.id))) temporary.set(ref.id, ref);
  }
  const tracks = { ...sound.tracks };
  for (const [index, track] of Object.entries(tracks)) {
    const { binding } = track;
    if (binding.mode !== 'manual') continue;
    const font = matches.get(binding.font.id);
    if (font) tracks[Number(index)] = { ...track, binding: { ...binding, font } };
  }
  return { font: matches.get(sound.font.id) ?? sound.font, tracks, temporary: [...temporary.values()] };
}

export function describeVoice(
  binding: Binding, track: Instrument | undefined, bank?: BankInfo
): { preset?: Preset; reason?: string } {
  if (binding.mode === 'none') return { reason: '已解除绑定' };
  const target = binding.mode === 'manual' ? binding.preset : track;
  if (target?.program == null) return { reason: track?.reason || '原谱未指定音色' };
  if (!bank || bank.error) return { reason: bank?.error || '音源不可用' };
  const preset = bank.presets.find(p => p.bank === target.bank && p.program === target.program);
  return preset ? { preset } : { reason: `音源不含音色 ${target.bank}/${target.program}` };
}
