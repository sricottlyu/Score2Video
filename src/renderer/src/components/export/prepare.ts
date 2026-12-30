import { prepareMix, type PreparedMix } from '@core/audio/mixPlan';
import { trackMix, type BankInfo } from '@core/audio/mixSettings';
import type { ProjectTiming } from '@core/project/projectTiming';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import type { LoadedScoreBundle } from '@core/score/scoreLoader';
import { exportProfile, type ExportProfile } from '@core/video/exportProfile';
import type { VideoSheet } from '@core/video/frame';
import { describeVoice } from '@renderer/banks/bindings';

interface Review {
  profile?: ExportProfile;
  mix?: PreparedMix;
  error?: string;
}

export function message(error: unknown) {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : String(error);
}

// 只预检会在此选段发声的素材。录音缺失不应影响无声横条或纯合成伴奏。
export function reviewExport(
  snapshot: EditableProjectSnapshot, score: LoadedScoreBundle, timing: ProjectTiming, sheet: VideoSheet | null,
  recordingReady: boolean, banks: BankInfo[], scanning: boolean
): Review {
  let profile: ExportProfile | undefined;
  try {
    profile = exportProfile(snapshot, sheet, timing);
    const mix = prepareMix(snapshot, score, timing, profile.audio, profile);
    if (mix.recording && (!recordingReady || !mix.recording.filePath || !mix.recording.fingerprint)) {
      throw new Error('请在工程中重新关联录音，或选择其他声源。');
    }
    for (const route of mix.plan.routes) {
      const bank = banks.find(b => b.id === route.font.id);
      const track = score.tracks[route.track];
      if (!bank && scanning) throw new Error('正在检查音源库…');
      const { binding } = trackMix(snapshot.sound, route.track);
      const { reason } = describeVoice(binding, track, bank);
      if (reason) throw new Error(track.name + ' · ' + reason + '，请在「声音」中重新关联音源或指定音色。');
    }
    return { profile, mix };
  } catch (error) {
    return { profile, error: message(error) };
  }
}

export function fileSize(bytes: number) {
  const mb = bytes / 1e6;
  return mb >= 1000 ? (mb / 1000).toFixed(2) + ' GB' : mb >= 1 ? mb.toFixed(1) + ' MB' : Math.ceil(bytes / 1000) + ' KB';
}
