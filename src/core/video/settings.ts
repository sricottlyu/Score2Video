import { readRange } from './exportRange';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function numberIn(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
}

function oneOf<const T extends readonly string[]>(value: unknown, allowed: T): T[number] {
  return typeof value === 'string' && allowed.includes(value) ? value : allowed[0];
}

const even = (v: number) => Math.ceil(v / 2) * 2;
export const MIN_SIDE = 64;
export const MAX_SIDE = 4320;

// 所有像素设置除输出宽高、手动横条高度外均按 1080p 标尺保存。保存和编辑沿用相同的取值范围。
export function canvasSettings(value?: unknown) {
  const v = record(value);
  const side = (input: unknown, fallback: number) => even(numberIn(input, fallback, MIN_SIDE, MAX_SIDE));
  return {
    width: side(v.width, 1920),
    height: side(v.height, 1080),
    compact: v.compact !== false,
    stripHeight: v.stripHeight ? side(v.stripHeight, 360) : 0,
    scale: numberIn(v.scale, 145, 25, 400),
    position: numberIn(v.position, 50, 0, 100),
    stripPosition: numberIn(v.stripPosition, 100, 0, 100),
    margin: numberIn(v.margin, 24, 0, 180),
    cursorWidth: numberIn(v.cursorWidth, 3, 1, 16),
    badgeSize: numberIn(v.badgeSize, 18, 10, 40),
    badgeSide: oneOf(v.badgeSide, ['left', 'right']),
    meterSize: numberIn(v.meterSize, 100, 50, 200),
    meterPosition: oneOf(v.meterPosition, ['top', 'bottom'])
  };
}

export type CanvasSettings = ReturnType<typeof canvasSettings>;

// 工程保存选项 ID，成片后缀取 format。已有工程的 mov 仍指向 ProRes 4444。
export const STRIP_FORMATS = [
  { id: 'webm', format: 'webm', videoCodec: 'libvpx-vp9', label: 'WebM · VP9 Alpha' },
  { id: 'mov-png', format: 'mov', videoCodec: 'png', label: 'MOV · PNG' },
  { id: 'mov', format: 'mov', videoCodec: 'prores_ks', label: 'MOV · ProRes 4444' }
] as const;

export function stripPreset(id: unknown) {
  return STRIP_FORMATS.find(preset => preset.id === id) ?? STRIP_FORMATS[0];
}

export function outputSettings(value?: unknown) {
  const v = record(value);
  const click = (value: unknown) => typeof value === 'boolean' ? value : null;
  return {
    kind: oneOf(v.kind, ['video', 'wav']),
    fps: v.fps === 30 ? 30 as const : 60 as const,
    fullFormat: oneOf(v.fullFormat, ['mp4', 'mkv', 'mov']),
    stripFormat: stripPreset(v.stripFormat).id,
    movAudio: oneOf(v.movAudio, ['pcm', 'aac']),
    quality: oneOf(v.quality, ['high', 'standard', 'best']),
    fullSource: oneOf(v.fullSource, ['mix', 'recording', 'synth', 'silent']),
    stripSource: oneOf(v.stripSource, ['silent', 'mix', 'recording', 'synth']),
    wavSource: oneOf(v.wavSource, ['mix', 'recording', 'synth']),
    countClick: click(v.countClick),
    songClick: click(v.songClick),
    range: readRange(v.range)
  };
}

export type OutputSettings = ReturnType<typeof outputSettings>;
