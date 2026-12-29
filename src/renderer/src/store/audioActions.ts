import { clampAudioGainDb } from '@core/audio/gain';
import type { ExternalAudioSnapshot } from '@core/project/s2vProjectFile';
import { roundToMs } from '@core/timeline/magneticSnap';
import type { ProjectEdits } from './projectEdits';
import type { ProjectAccess, ProjectStoreState } from './projectStore';

type AudioActions = Pick<ProjectStoreState, 'setExternalAudioEnabled' | 'removeExternalAudio' |
  'setExternalAudioOffsetSec' | 'setExternalAudioGainDb' | 'setKeepPreZeroAudio' | 'setExternalAudioTrim'>;

export function createAudioActions(
  { get, set }: ProjectAccess, edits: ProjectEdits, invalidateAudio: () => void
): AudioActions {
  function change(commit: boolean, patch: (prev: ExternalAudioSnapshot) => Partial<ExternalAudioSnapshot>) {
    const snapshot = edits.baseFor(commit)?.snapshot;
    const prev = snapshot?.externalAudio;
    if (!snapshot || !prev) return;
    edits.apply({ ...snapshot, externalAudio: { ...prev, ...patch(prev) } }, { commit });
  }

  return {
    setExternalAudioEnabled: enabled => change(true, () => ({ enabled })),
    setExternalAudioGainDb: (value, commit = true) => change(commit, () => ({ gainDb: clampAudioGainDb(value) })),

    removeExternalAudio: () => {
      invalidateAudio();
      const { snapshot } = get();
      if (!snapshot.externalAudio) return set({ isDecodingAudio: false });
      edits.apply({ ...snapshot, externalAudio: null }, {
        audioAsset: null, patch: { isDecodingAudio: false, statusNotice: '已移除外部音频轨道。' }
      });
    },

    setExternalAudioOffsetSec: (offset, commit = true) => {
      if (!Number.isFinite(offset)) return;
      change(commit, prev => {
        const offsetSec = roundToMs(offset);
        const delta = roundToMs(offsetSec - prev.offsetSec);
        return { offsetSec, clipStartSec: roundToMs(prev.clipStartSec + delta),
          clipEndSec: roundToMs(prev.clipEndSec + delta) };
      });
    },

    setKeepPreZeroAudio: keep => change(true, prev => {
      const maxStart = Math.max(prev.offsetSec, prev.clipEndSec - 0.01);
      const next = keep ? Math.max(prev.offsetSec, Math.min(maxStart, prev.clipStartSec)) : prev.clipStartSec;
      return { keepPreZeroAudio: keep, clipStartSec: roundToMs(next) };
    }),

    setExternalAudioTrim: (clipStartSec, clipEndSec, commit = true) => change(commit, prev => {
      const naturalStart = prev.offsetSec;
      const naturalEnd = prev.offsetSec + prev.durationSec;
      const minGap = prev.durationSec >= 0.02 ? 0.01 : 0;

      let safeEnd = Number.isFinite(clipEndSec) ? clipEndSec : prev.clipEndSec;
      safeEnd = Math.min(naturalEnd, Math.max(naturalStart + minGap, safeEnd));

      let safeStart = Number.isFinite(clipStartSec) ? clipStartSec : prev.clipStartSec;
      if (!prev.keepPreZeroAudio) {
        safeStart = prev.clipStartSec;
      } else {
        safeStart = Math.max(naturalStart, Math.min(safeEnd - minGap, safeStart));
      }
      return { clipStartSec: roundToMs(safeStart), clipEndSec: roundToMs(safeEnd) };
    })
  };
}
