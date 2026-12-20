import type { BankInfo, Preset } from '@core/audio/mixSettings';

const sources = { builtin: '内置', library: '长期库', temporary: '工程临时' };

export function fileLabel(bank: BankInfo) {
  const file = bank.path?.split(/[\\/]/).pop();
  return [sources[bank.source], file || '路径未知'].join(' · ');
}

export function bankLabel(bank: BankInfo) {
  return bank.name + ' · ' + (bank.source === 'builtin' ? sources.builtin : fileLabel(bank) + ' · ' + bank.id.slice(0, 8));
}

export function sizeLabel(size: number) {
  return size < 1024 * 1024 ? Math.ceil(size / 1024) + ' KiB' : (size / 1024 / 1024).toFixed(1) + ' MiB';
}

export function presetCode(preset: Preset) {
  return preset.bank + '/' + preset.program;
}

export function includesText(query: string, ...parts: (string | undefined)[]) {
  const text = parts.join(' ').toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every(word => text.includes(word));
}
