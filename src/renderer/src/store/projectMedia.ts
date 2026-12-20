import type { ExternalAudioSnapshot } from '@core/project/s2vProjectFile';
import { roundToMs } from '@core/timeline/magneticSnap';
import { decodeAudioFileBytes } from '@renderer/audio/externalAudioPlayer';
import type { BinaryFilePayload } from '@shared/ipcTypes';
import type { ProjectAccess } from './projectStore';
import type { ProjectEdits } from './projectEdits';

export const AUDIO_EXTENSIONS = ['wav', 'mp3', 'flac', 'ogg', 'aac', 'm4a'];
export type Media = Omit<BinaryFilePayload, 'filePath'> & { filePath: string | null };
export const desktop = () => globalThis.window?.score2videoApi;

export async function selectMedia(kind: 'score' | 'audio'): Promise<Media | null> {
  const api = desktop();
  if (api) return kind === 'audio' ? api.openAudioDialog() : api.openScoreDialog();
  const file = await new Promise<File | null>(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = kind === 'audio' ? AUDIO_EXTENSIONS.map(ext => '.' + ext).join(',') :
      '.gp,.gpx,.gp5,.gp4,.gp3,.musicxml,.xml,.mxl';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  if (!file) return null;
  return droppedMedia(file, null);
}

export async function droppedMedia(file: File, filePath: string | null): Promise<Media> {
  return { fileName: file.name, filePath, bytes: new Uint8Array(await file.arrayBuffer()) };
}

async function fingerprint(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
}

export async function readRecording(recording: ExternalAudioSnapshot) {
  const api = desktop();
  if (!api || !recording.filePath) throw new Error('录音没有本地路径。');
  const { bytes } = await api.readAudioBytes(recording.filePath);
  const hash = await fingerprint(bytes);
  if (recording.fingerprint && recording.fingerprint !== hash) throw new Error('原路径的录音内容已变化。');
  return { asset: await decodeAudioFileBytes(bytes), audio: { ...recording, fingerprint: hash } };
}

// 保留替换前的偏移、增益和裁剪。没有做过右端裁剪时随新录音延长或缩短。
function recordingSettings(
  media: Media, hash: string, durationSec: number, sampleRate: number,
  previous: ExternalAudioSnapshot | null, offset?: number
): ExternalAudioSnapshot {
  const offsetSec = roundToMs(offset !== undefined && Number.isFinite(offset) ? offset : previous?.offsetSec ?? 0);
  const clipEnd = previous && previous.clipEndSec < previous.offsetSec + previous.durationSec - 0.0005
    ? Math.min(durationSec, previous.clipEndSec - previous.offsetSec) : durationSec;
  const clipStart = previous ? Math.min(previous.clipStartSec - previous.offsetSec, Math.max(0, clipEnd - 0.01)) : 0;
  return {
    filePath: media.filePath, fileName: media.fileName, fingerprint: hash, durationSec, sampleRate,
    enabled: previous?.enabled ?? true, keepPreZeroAudio: previous?.keepPreZeroAudio ?? false,
    gainDb: previous?.gainDb ?? 0, offsetSec,
    clipStartSec: roundToMs(offsetSec + clipStart), clipEndSec: roundToMs(offsetSec + clipEnd)
  };
}

export function createAudioImports({ get, set }: ProjectAccess, edits: ProjectEdits) {
  let sequence = 0;
  const invalidateAudio = () => { sequence++; };

  async function importAudio(
    source: () => Media | Promise<Media | null>, offset?: number, relink = false
  ) {
    if (!get().scoreBundle) return;
    const request = ++sequence;
    const before = edits.committed();
    const current = () => request === sequence && edits.committed() === before && !edits.isDragging();
    try {
      const pending = source();
      const media = pending instanceof Promise ? await pending : pending;
      if (!current() || !media) return;
      if (get().isPlaying) get().togglePlay();
      set({ isDecodingAudio: true, loadError: null, statusNotice: null });
      const [asset, hash] = await Promise.all([decodeAudioFileBytes(media.bytes), fingerprint(media.bytes)]);
      if (!current()) return;
      const audio = before.externalAudio;
      if (relink && audio?.fingerprint && hash !== audio.fingerprint) {
        throw new Error('录音内容不匹配。若要使用不同录音，请选择“替换”。');
      }
      const externalAudio = recordingSettings(media, hash, roundToMs(asset.peaks.durationSec),
        asset.peaks.sampleRate, audio, offset);
      if (get().isPlaying) get().togglePlay();
      const sound = before.recordingImported ? before.sound : { ...before.sound, enabled: false };
      edits.apply({ ...before, externalAudio, recordingImported: true, sound }, {
        audioAsset: asset, patch: { isDecodingAudio: false,
          statusNotice: (relink ? '已重新关联录音：' : '已导入外部音频：') + media.fileName }
      });
    } catch (error) {
      if (current()) set({ loadError: error instanceof Error ? error.message : '录音读取失败。' });
    } finally {
      if (request === sequence && get().isDecodingAudio) set({ isDecodingAudio: false });
    }
  }

  function reconnectRecording(folder = false) {
    const hash = get().snapshot.externalAudio?.fingerprint;
    return importAudio(async () => {
      const api = desktop();
      if (!folder || !api || !hash) return selectMedia('audio');
      const media = await api.findRecording(hash);
      if (!media) throw new Error('未选目录或未找到内容相同的录音。');
      return media;
    }, undefined, true);
  }

  return { importAudio, reconnectRecording, invalidateAudio };
}
