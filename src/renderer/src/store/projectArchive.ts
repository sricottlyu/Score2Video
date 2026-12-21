import { playbackScore } from '@core/score/playOrder';
import { defaultSound } from '@core/audio/mixSettings';
import { decodeScore, encodeScore } from '@core/project/embeddedScore';
import {
  S2V_PROJECT_FORMAT, S2V_PROJECT_VERSION, parseS2vProject, serializeS2vProject,
  type EditableProjectSnapshot
} from '@core/project/s2vProjectFile';
import { loadAndPrepareAlphaTex, loadAndPrepareScore } from '@core/score/scoreLoader';
import { DEMO_ROCK_SCORE_TEX } from '@renderer/sample/demoRockScore';
import type { RecoveryCopy, SavedProjectInfo } from '@shared/ipcTypes';
import { desktop, readRecording, type Media } from './projectMedia';
import type { ProjectStoreState } from './projectStore';

export type LoadedProject = Pick<ProjectStoreState,
  'scoreBundle' | 'fileName' | 'scoreFilePath' | 'isDemoScore' | 'embeddedScore' | 'savedProject' |
  'recoveryOrigin' | 'snapshot' | 'audioAsset' | 'statusNotice'>;

export function emptyProject(snapshot: EditableProjectSnapshot): LoadedProject {
  return {
    scoreBundle: null, fileName: null, scoreFilePath: null, isDemoScore: false,
    embeddedScore: '', snapshot, audioAsset: null, statusNotice: null, savedProject: null, recoveryOrigin: null
  };
}

export function demoMedia(): Media {
  return { bytes: new TextEncoder().encode(DEMO_ROCK_SCORE_TEX),
    fileName: 'Midnight Riff (内置摇滚示例)', filePath: null };
}

function parseScore(bytes: Uint8Array, demo: boolean) {
  return demo ? loadAndPrepareAlphaTex(new TextDecoder().decode(bytes)) : loadAndPrepareScore(bytes);
}

export function startProject(
  { bytes, fileName, filePath }: Media, empty: EditableProjectSnapshot, isDemoScore = false
): LoadedProject {
  const embeddedScore = encodeScore(bytes);
  const bundle = parseScore(bytes, isDemoScore);
  const first = bundle.measures[0];
  return {
    ...emptyProject(empty),
    scoreBundle: bundle, fileName, scoreFilePath: filePath, isDemoScore, embeddedScore,
    snapshot: {
      ...empty, sound: defaultSound(),
      visibleTrackIndices: bundle.tracks.map(t => t.index),
      trackStaffModes: Object.fromEntries(bundle.tracks.map(t => [t.index, t.defaultStaffMode])),
      initialBpm: bundle.initialBpm,
      openingNumerator: first?.numerator ?? 4,
      openingDenominator: first?.denominator ?? 4,
      measures: bundle.measures, keyframes: bundle.initialKeyframes
    }
  };
}

export function archive(state: LoadedProject, snapshot: EditableProjectSnapshot) {
  return serializeS2vProject({
    format: S2V_PROJECT_FORMAT, version: S2V_PROJECT_VERSION, savedAtIso: new Date().toISOString(),
    scoreSource: {
      kind: state.isDemoScore ? 'demo' : 'file', fileName: state.fileName ?? '未命名曲谱',
      filePath: state.scoreFilePath, embedded: state.embeddedScore
    },
    snapshot
  });
}

export async function restoreProject(
  content: string, savedProject: SavedProjectInfo | null, recoveryOrigin: RecoveryCopy | null,
  current: () => boolean
): Promise<LoadedProject | null> {
  const api = desktop()!;
  const { scoreSource, snapshot } = parseS2vProject(content);
  const isDemoScore = scoreSource.kind === 'demo';
  let { fileName, filePath, embedded } = scoreSource;
  let statusNotice = recoveryOrigin ? '已恢复副本，首次保存时请选择位置。' : '已打开工程：' + savedProject?.fileName;
  let bytes: Uint8Array;
  if (embedded !== undefined) {
    bytes = decodeScore(embedded);
  } else {
    // 旧版仅有路径。原谱丢失允许用户重新指定，不能用当前窗口的谱替代。
    if (isDemoScore) {
      bytes = demoMedia().bytes;
    } else {
      const original = filePath ? await api.readFileBytes(filePath).catch(() => null) : null;
      if (!current()) return null;
      const media = original ?? await api.openScoreDialog();
      if (!media) throw new Error('旧工程缺少原曲谱，已取消重新关联。');
      ({ bytes, filePath, fileName } = media);
    }
    embedded = encodeScore(bytes);
    statusNotice += '（旧版工程，下次保存时将内嵌曲谱并保留旧版文件）';
  }
  if (!current()) return null;
  const bundle = playbackScore(parseScore(bytes, isDemoScore), snapshot.playOrder);
  if (snapshot.measures.length !== bundle.measures.length ||
      snapshot.measures.some((m, i) => m.originalBarNumber !== bundle.measures[i].originalBarNumber)) {
    throw new Error('关联曲谱的小节或反复顺序已变化，请检查原曲谱文件。');
  }
  const tracks = bundle.tracks.map(t => t.index);
  const visible = snapshot.visibleTrackIndices.filter(i => tracks.includes(i));
  snapshot.visibleTrackIndices = visible.length ? visible : tracks;
  let audioAsset = null;
  if (snapshot.externalAudio) {
    try {
      const { asset, audio } = await readRecording(snapshot.externalAudio);
      audioAsset = asset;
      snapshot.externalAudio = audio;
    } catch {
      statusNotice += '（录音丢失、内容变化或无法解码，请重新关联）';
    }
  }
  return { scoreBundle: bundle, fileName, scoreFilePath: filePath, isDemoScore,
    embeddedScore: embedded, savedProject, recoveryOrigin, snapshot, audioAsset, statusNotice };
}
