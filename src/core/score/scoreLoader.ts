import * as alphaTab from '@coderline/alphatab';
import { BEZIER_PRESETS } from '@core/tempo/cubicBezier';
import {
  clampBpm,
  type MeasureTimingInfo,
  type TempoKeyframe
} from '@core/tempo/tempoMap';
import { unrollScore, type UnrolledBarDescriptor } from './scoreUnroller';

const TICKS_PER_QUARTER = 960;

export type StaffDisplayMode = 'both' | 'tab' | 'standard';

export interface ScoreTrackMetadata {
  index: number;
  name: string;
  shortName: string;
  isPercussion: boolean;
  hasTablature: boolean;
  hasStandardNotation: boolean;
  defaultStaffMode: StaffDisplayMode;
}

export interface LoadedScoreBundle {
  title: string;
  artist: string;
  unrolledScore: alphaTab.model.Score;
  sequence: UnrolledBarDescriptor[];
  tracks: ScoreTrackMetadata[];
  measures: MeasureTimingInfo[];
  initialKeyframes: TempoKeyframe[];
  initialBpmDetected: boolean;
  initialBpm: number | null;
}

/**
 * 解析 Guitar Pro / MusicXML / AlphaTex 字节流并执行线性反复展开，
 * 提取轨道元数据、小节拍长信息以及曲谱自带的初始与中途变速节点
 */
export function loadAndPrepareScore(bytes: Uint8Array): LoadedScoreBundle {
  const settings = new alphaTab.Settings();
  const rawScore = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  const explicitTempo = detectExplicitTempoInSource(bytes, rawScore);
  return prepareLoadedScore(rawScore, settings, explicitTempo);
}

/**
 * 直接从内存 AlphaTex 文本构建示例或测试曲谱（供内置摇滚示例一键预览）
 */
export function loadAndPrepareAlphaTex(tex: string): LoadedScoreBundle {
  const settings = new alphaTab.Settings();
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, settings);
  const rawScore = importer.readScore();
  const explicitTempo = /\\tempo\b/i.test(tex) || rawScore.tempo !== 120;
  return prepareLoadedScore(rawScore, settings, explicitTempo);
}

/**
 * 判断原始曲谱字节是否真正定义了速度（alphaTab 对无速度标签的 MusicXML/AlphaTex 会默认填充不可见的 120 BPM）
 */
function detectExplicitTempoInSource(bytes: Uint8Array, rawScore: alphaTab.model.Score): boolean {
  const tempoAutos = rawScore.masterBars.flatMap((mb) =>
    mb.tempoAutomations.filter((a) => a.type === alphaTab.model.AutomationType.Tempo && a.value > 0)
  );
  if (tempoAutos.some((a) => a.isVisible || a.value !== 120 || a.text.trim().length > 0)) {
    return true;
  }

  // 检查是否属于纯文本 MusicXML 或 AlphaTex
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 4096));
  if (/<score-(partwise|timewise)\b/i.test(head) || head.trimStart().startsWith('<?xml')) {
    const fullXml = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return /<sound[^>]*\btempo\s*=|<metronome\b/i.test(fullXml);
  }
  if (!head.startsWith('PK') && !head.includes('FICHIER GUITAR PRO') && !head.startsWith('BCFZ')) {
    const fullText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    if (/\\tempo\b/i.test(fullText)) {
      return true;
    }
    return tempoAutos.some((a) => a.isVisible);
  }

  // Guitar Pro 二进制或 .mxl 压缩文件：若存在有效速度标记或非空速度值则视为已识别
  return tempoAutos.length > 0 && rawScore.tempo > 0;
}

function prepareLoadedScore(
  rawScore: alphaTab.model.Score,
  settings: alphaTab.Settings,
  explicitTempoDetected: boolean
): LoadedScoreBundle {
  const { unrolledScore, sequence } = unrollScore(rawScore, settings);

  const initialBpmDetected = explicitTempoDetected;
  const initialBpm = initialBpmDetected ? clampBpm(unrolledScore.tempo || rawScore.tempo) : null;

  const measures: MeasureTimingInfo[] = [];
  const extractedKeyframes: TempoKeyframe[] = [];
  let cursorBeat = 0;

  for (let i = 0; i < unrolledScore.masterBars.length; i++) {
    const mb = unrolledScore.masterBars[i];
    const seqMeta = sequence[i];
    const numerator = Math.max(1, mb.timeSignatureNumerator || 4);
    const denominator = Math.max(1, mb.timeSignatureDenominator || 4);
    const fullBarBeats = numerator * (4 / denominator);
    const actualBeats = mb.isAnacrusis
      ? Math.max(0.25, mb.calculateDuration(true) / TICKS_PER_QUARTER)
      : fullBarBeats;

    measures.push({
      measureIndex: i,
      originalBarNumber: seqMeta?.originalBarNumber ?? i + 1,
      startBeat: cursorBeat,
      durationBeats: actualBeats,
      numerator,
      denominator,
      isPickup: mb.isAnacrusis,
      actualBeats: mb.isAnacrusis ? actualBeats : undefined
    });

    const tempoAutos = mb.tempoAutomations
      .filter((a) => a.type === alphaTab.model.AutomationType.Tempo && a.value > 0)
      .sort((a, b) => a.ratioPosition - b.ratioPosition);

    for (let k = 0; k < tempoAutos.length; k++) {
      const auto = tempoAutos[k];
      // 若初始速度未识别，跳过第 0 小节起点的 alphaTab 隐式 120 兜底值，留空交由用户填写
      if (!initialBpmDetected && i === 0 && auto.ratioPosition === 0 && !auto.isVisible && auto.value === 120) {
        continue;
      }
      const offsetBeats = Math.min(actualBeats, Math.max(0, auto.ratioPosition * fullBarBeats));
      const beatPos = cursorBeat + offsetBeats;

      // 若曲谱标记了线性渐快/渐慢，则把前一段速度连线切换为线性过渡
      if (auto.isLinear && extractedKeyframes.length > 0) {
        extractedKeyframes[extractedKeyframes.length - 1].modeToNext = 'linear';
      }

      extractedKeyframes.push({
        id: `kf-score-${i}-${k}`,
        beat: beatPos,
        bpm: clampBpm(auto.value),
        modeToNext: 'step',
        bezierToNext: { ...BEZIER_PRESETS.linear }
      });
    }

    cursorBeat += actualBeats;
  }

  // 若曲谱仅在文件头写了速度但第 0 拍无 automation，则补齐起点关键帧
  if (initialBpm !== null && (extractedKeyframes.length === 0 || extractedKeyframes[0].beat > 1e-6)) {
    extractedKeyframes.unshift({
      id: 'kf-score-initial',
      beat: 0,
      bpm: initialBpm,
      modeToNext: 'step',
      bezierToNext: { ...BEZIER_PRESETS.linear }
    });
  }

  const tracks: ScoreTrackMetadata[] = unrolledScore.tracks.map((track, index) => {
    const isPercussion = track.staves.some((s) => s.isPercussion);
    const hasTablature = !isPercussion && track.staves.some((s) => s.showTablature || s.isStringed);
    const hasStandardNotation = track.staves.some((s) => s.showStandardNotation || s.isPercussion);

    let defaultStaffMode: StaffDisplayMode = 'standard';
    if (!isPercussion && hasTablature && hasStandardNotation) {
      defaultStaffMode = 'both';
    } else if (!isPercussion && hasTablature) {
      defaultStaffMode = 'tab';
    }

    return {
      index,
      name: track.name || `轨道 ${index + 1}`,
      shortName: track.shortName || track.name?.slice(0, 6) || `T${index + 1}`,
      isPercussion,
      hasTablature,
      hasStandardNotation,
      defaultStaffMode
    };
  });

  return {
    title: unrolledScore.title || '未命名曲谱',
    artist: unrolledScore.artist || '',
    unrolledScore,
    sequence,
    tracks,
    measures,
    initialKeyframes: extractedKeyframes,
    initialBpmDetected,
    initialBpm
  };
}
