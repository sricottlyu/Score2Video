import {
  S2V_PROJECT_FORMAT, S2V_PROJECT_VERSION, parseS2vProject, serializeS2vProject,
  type EditableProjectSnapshot, type ExternalAudioSnapshot, type S2vProjectDocument
} from '@core/project/s2vProjectFile';
import { loadAndPrepareAlphaTex, loadAndPrepareScore, type LoadedScoreBundle } from '@core/score/scoreLoader';
import { roundToMs } from '@core/timeline/magneticSnap';
import { decodeAudioFileBytes, type DecodedExternalAudio } from '@renderer/audio/externalAudioPlayer';
import { DEMO_ROCK_SCORE_TEX } from '@renderer/sample/demoRockScore';
import type { ProjectAccess, ProjectStoreState } from './projectStore';

export interface LoadedProject {
  scoreBundle: LoadedScoreBundle;
  fileName: string;
  scoreFilePath: string | null;
  isDemoScore: boolean;
  snapshot: EditableProjectSnapshot;
  audioAsset: DecodedExternalAudio | null;
  statusNotice: string | null;
}

function restoreTracks(bundle: LoadedScoreBundle, snapshot: EditableProjectSnapshot) {
  // 用户可以改拍号和拍长，但时间轴与原谱展开后的小节仍须一一对应。
  if (snapshot.measures.length !== bundle.measures.length ||
      snapshot.measures.some((m, i) => m.originalBarNumber !== bundle.measures[i].originalBarNumber)) {
    throw new Error('关联曲谱的小节或反复顺序已变化，请检查原曲谱文件。');
  }
  const tracks = bundle.tracks.map(t => t.index);
  const visible = snapshot.visibleTrackIndices.filter(i => tracks.includes(i));
  return { ...snapshot, visibleTrackIndices: visible.length ? visible : tracks };
}

type FileActions = Pick<ProjectStoreState, 'loadScoreBytes' | 'loadDemoScore' | 'openProjectFromDisk' |
  'pickMedia' | 'saveProjectToDisk' | 'importExternalAudioBytes' | 'importDroppedFile'>;

const AUDIO_EXTENSIONS = ['wav', 'mp3', 'flac', 'ogg', 'aac', 'm4a'];

// 浏览器调试环境和桌面选择框返回同一种数据。取消选择不修改工程。
async function selectMedia(kind: 'score' | 'audio') {
  const api = window.score2videoApi;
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
  return { bytes: new Uint8Array(await file.arrayBuffer()), fileName: file.name, filePath: null };
}

export function createProjectFiles(
  { get, set }: ProjectAccess,
  install: (project: LoadedProject) => void,
  replaceAudio: (audio: ExternalAudioSnapshot, asset: DecodedExternalAudio) => void
) {
  // 在读取文件前领取序号。较早的成功或失败都不能覆盖新请求。
  let documentRequest = 0;
  let audioRequest = 0;
  const invalidateAudio = () => { audioRequest++; };

  function load(bundle: LoadedScoreBundle, fileName: string, scoreFilePath: string | null, isDemoScore: boolean) {
    const first = bundle.measures[0];
    install({
      scoreBundle: bundle, fileName, scoreFilePath, isDemoScore, audioAsset: null, statusNotice: null,
      snapshot: {
        visibleTrackIndices: bundle.tracks.map(t => t.index),
        trackStaffModes: Object.fromEntries(bundle.tracks.map(t => [t.index, t.defaultStaffMode])),
        initialBpm: bundle.initialBpm,
        openingNumerator: first?.numerator ?? 4,
        openingDenominator: first?.denominator ?? 4,
        measures: bundle.measures,
        keyframes: bundle.initialKeyframes,
        countInEnabled: true,
        countInBars: 1,
        externalAudio: null,
        visual: get().snapshot.visual
      }
    });
    invalidateAudio();
  }

  async function importAudio(
    bytes: Uint8Array | Promise<ArrayBuffer>, fileName: string, filePath: string | null, offset: number
  ) {
    if (!get().scoreBundle) return;
    const request = ++audioRequest;
    if (get().isPlaying) get().togglePlay();
    set({ isDecodingAudio: true, loadError: null, statusNotice: null });
    try {
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(await bytes);
      if (request !== audioRequest) return;
      const asset = await decodeAudioFileBytes(data);
      if (request !== audioRequest) return;
      const durationSec = roundToMs(asset.peaks.durationSec);
      const safeOffset = roundToMs(Number.isFinite(offset) ? offset : 0);
      replaceAudio({
        filePath, fileName, durationSec, sampleRate: asset.peaks.sampleRate,
        enabled: true, offsetSec: safeOffset, gainDb: 0, keepPreZeroAudio: false,
        clipStartSec: safeOffset, clipEndSec: roundToMs(safeOffset + durationSec)
      }, asset);
    } catch (err) {
      if (request === audioRequest) set({
        isDecodingAudio: false,
        loadError: err instanceof Error ? `音频解码失败：${err.message}` : '音频解码失败，请确认文件格式未损坏。'
      });
    }
  }

  const actions: FileActions = {
    loadScoreBytes: (bytes, fileName, filePath = null) => {
      documentRequest++;
      try {
        load(loadAndPrepareScore(bytes), fileName, filePath, false);
      } catch (err) {
        set({ loadError: err instanceof Error ? err.message : '曲谱解析失败，请检查文件是否损坏。' });
      }
    },

    loadDemoScore: () => {
      documentRequest++;
      try {
        load(loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX), 'Midnight Riff (内置摇滚示例)', null, true);
      } catch (err) {
        set({ loadError: err instanceof Error ? err.message : '内置示例加载失败。' });
      }
    },

    importExternalAudioBytes: (bytes, name, path = null, offset = 0) => importAudio(bytes, name, path, offset),

    pickMedia: async kind => {
      const audio = kind === 'audio';
      if (audio && (!get().scoreBundle || get().isDecodingAudio)) return;
      const request = audio ? ++audioRequest : ++documentRequest;
      const current = () => request === (audio ? audioRequest : documentRequest);
      try {
        const payload = await selectMedia(kind);
        if (!payload || !current()) return;
        const { bytes, fileName, filePath } = payload;
        if (audio) await importAudio(bytes, fileName, filePath, 0);
        else actions.loadScoreBytes(bytes, fileName, filePath);
      } catch (err) {
        if (current()) set({ loadError: err instanceof Error ? err.message : '无法读取所选文件。' });
      }
    },

    importDroppedFile: async (file, offset = 0) => {
      const path = window.score2videoApi?.getPathForFile(file) || null;
      if (AUDIO_EXTENSIONS.includes(file.name.split('.').pop()?.toLowerCase() ?? '')) {
        if (get().scoreBundle) await importAudio(file.arrayBuffer(), file.name, path, offset);
        return;
      }
      const request = ++documentRequest;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (request === documentRequest) actions.loadScoreBytes(bytes, file.name, path);
      } catch {
        if (request === documentRequest) set({ loadError: '无法读取曲谱文件。' });
      }
    },

    saveProjectToDisk: async () => {
      const state = get();
      if (!state.scoreBundle) return;
      if (!window.score2videoApi) {
        set({ loadError: '当前环境未挂载桌面文件 API，无法保存 .s2v 工程。' });
        return;
      }

      const baseName = (state.fileName ?? 'Score2Video工程').replace(/\.[^.]+$/, '');
      const doc: S2vProjectDocument = {
        format: S2V_PROJECT_FORMAT,
        version: S2V_PROJECT_VERSION,
        savedAtIso: new Date().toISOString(),
        scoreSource: {
          kind: state.isDemoScore ? 'demo' : 'file',
          fileName: state.fileName ?? '未命名曲谱',
          filePath: state.scoreFilePath
        },
        snapshot: state.snapshot
      };

      try {
        const saved = await window.score2videoApi.saveProjectDialog({
          contentJson: serializeS2vProject(doc),
          defaultFileName: `${baseName}.s2v`
        });
        if (saved && state.scoreBundle === get().scoreBundle) {
          set({ loadError: null, statusNotice: `工程已保存：${saved.fileName}` });
        }
      } catch (err) {
        if (state.scoreBundle !== get().scoreBundle) return;
        set({
          loadError: err instanceof Error ? `保存工程失败：${err.message}` : '保存工程失败。'
        });
      }
    },

    openProjectFromDisk: async () => {
      const api = window.score2videoApi;
      if (!api) return set({ loadError: '当前环境未挂载桌面文件 API，无法打开 .s2v 工程。' });
      const request = ++documentRequest;
      try {
        const loaded = await api.openProjectDialog();
        if (!loaded || request !== documentRequest) return;
        const doc = parseS2vProject(loaded.contentJson);
        const { kind, filePath, fileName } = doc.scoreSource;
        let bundle: LoadedScoreBundle;
        if (kind === 'demo') {
          bundle = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX);
        } else {
          if (!filePath) throw new Error('该工程记录的曲谱缺少本地路径，请重新导入曲谱。');
          const score = await api.readFileBytes(filePath);
          if (request !== documentRequest) return;
          bundle = loadAndPrepareScore(score.bytes);
        }
        const snapshot = restoreTracks(bundle, doc.snapshot);
        let statusNotice = `已打开工程：${loaded.fileName}`;
        let audioAsset: DecodedExternalAudio | null = null;
        if (snapshot.externalAudio?.filePath) {
          try {
            const payload = await api.readAudioBytes(snapshot.externalAudio.filePath);
            if (request !== documentRequest) return;
            audioAsset = await decodeAudioFileBytes(payload.bytes);
          } catch {
            statusNotice += '（无法读取关联的外部音频文件，请重新选择音频）';
          }
        } else if (snapshot.externalAudio) {
          statusNotice += '（原音频未记录磁盘路径，如需播放波形请重新导入）';
        }
        if (request !== documentRequest) return;
        install({ scoreBundle: bundle, fileName, scoreFilePath: filePath, isDemoScore: kind === 'demo',
          snapshot, audioAsset, statusNotice });
        invalidateAudio();
      } catch (err) {
        if (request === documentRequest) set({
          loadError: err instanceof Error ? err.message : '打开工程失败，请检查文件是否完整。'
        });
      }
    }
  };
  return { actions, invalidateAudio };
}
