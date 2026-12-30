import type { ScoreTrackMetadata } from '../score/scoreLoader';
import { dbToLinearGain } from './gain';
import { trackMix, type BankRef, type SoundSettings } from './mixSettings';
import type { PerformanceEvent } from './performancePlan';

export interface VoiceRoute {
  track: number;
  font: BankRef;
  bank: number;
  program: number;
  manual: boolean;
  gain: number;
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

// 只检查出点前真实触键的轨道。入点前已松键的音符仍可能有余韵。
export function soundingRoutes(routes: VoiceRoute[], events: PerformanceEvent[], end: number) {
  const notes = new Set<number>();
  for (const event of events) {
    if (event.time >= end) break;
    if (event.type === 'note' && event.velocity) notes.add(event.track);
  }
  return routes.filter(route => notes.has(route.track));
}
