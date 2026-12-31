import type { ProjectTiming } from '../project/projectTiming';
import type { EditableProjectSnapshot, ExternalAudioSnapshot } from '../project/s2vProjectFile';
import type { LoadedScoreBundle } from '../score/scoreLoader';
import { hasAudibleClick } from './clickSamples';
import { MIX_RATE, requireSource, type AudioOptions } from './mixSettings';
import type { SynthPlan } from './synthEngine';
import { clickGains, clickPlan, performanceEvents } from './performancePlan';
import { mixedVoiceRoutes, soundingRoutes } from './voiceRoutes';

export interface PreparedMix {
  plan: SynthPlan;
  recording: (ExternalAudioSnapshot & { startSec: number; endSec: number }) | null;
  warnings: string[];
}

export function prepareMix(
  snapshot: EditableProjectSnapshot, score: LoadedScoreBundle, timing: ProjectTiming, options: AudioOptions,
  range = { start: timing.renderStartSec, end: timing.renderEndSec }
): PreparedMix {
  const { sound, externalAudio } = snapshot;
  const { tempoEngine, effectiveAudioWindow: window } = timing;
  const { source } = options;
  requireSource(snapshot, source);

  // 声源选择只影响发声，不重算起止秒数、预备段或谱尾。
  const recording = (source === 'mix' || source === 'recording') && externalAudio?.enabled &&
    window && Math.max(window.startSec, range.start) < Math.min(window.endSec, range.end) ? { ...externalAudio, ...window } : null;
  const clicks = source === 'silent' ? [] : clickPlan(snapshot, tempoEngine, options);
  const voices = source === 'mix' || source === 'synth'
    ? mixedVoiceRoutes(score.tracks, sound).filter(route => route.gain > 0) : [];
  const performance = voices.length ? performanceEvents(score, tempoEngine) : [];
  const routes = soundingRoutes(voices, performance, range.end);
  const tracks = new Set(routes.map(route => route.track));
  const events = performance.filter(event => tracks.has(event.track));
  const plan = { routes, events, clicks, end: timing.renderEndSec, ...clickGains(sound) };
  const warnings: string[] = [];
  if (source !== 'silent' && !routes.length && !recording && !hasAudibleClick(clicks, plan, range.start, range.end, MIX_RATE)) {
    warnings.push('没有可发声的音轨或节拍，导出音频将为静音。');
  }
  return { plan, recording, warnings };
}
