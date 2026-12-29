export const MIN_AUDIO_GAIN_DB = -24;
export const MAX_AUDIO_GAIN_DB = 12;
export const GAIN_SLIDER_STEP_DB = 0.5;

export function clampAudioGainDb(db: number): number {
  if (!Number.isFinite(db)) return 0;
  const clamped = Math.min(MAX_AUDIO_GAIN_DB, Math.max(MIN_AUDIO_GAIN_DB, db));
  return Math.round(clamped * 10) / 10;
}

export function dbToLinearGain(db: number): number {
  return Math.pow(10, clampAudioGainDb(db) / 20);
}
