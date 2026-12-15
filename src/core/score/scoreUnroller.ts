import * as alphaTab from '@coderline/alphatab';

// 单处反复区段最大展开次数，防止损坏曲谱中的异常反复导致死循环或内存溢出
export const MAX_REPEAT_PASSES = 16;

export interface UnrolledBarDescriptor {
  unrolledIndex: number;
  sourceBarIndex: number;
  originalBarNumber: number;
  isPickup: boolean;
}

export interface UnrolledScoreResult {
  unrolledScore: alphaTab.model.Score;
  sequence: UnrolledBarDescriptor[];
}

function isRepeatBarLine(style: alphaTab.model.BarLineStyle): boolean {
  return (
    style === alphaTab.model.BarLineStyle.LightHeavy ||
    style === alphaTab.model.BarLineStyle.HeavyLight ||
    style === alphaTab.model.BarLineStyle.HeavyHeavy
  );
}

/**
 * 限制每个反复闭口的最大次数并重建反复组，确保引擎自带播放路径计算安全收敛
 */
function sanitizeRepeatCounts(score: alphaTab.model.Score): void {
  for (const mb of score.masterBars) {
    if (mb.repeatCount > MAX_REPEAT_PASSES) {
      mb.repeatCount = MAX_REPEAT_PASSES;
    }
  }
  score.rebuildRepeatGroups();
}

/**
 * 借助 alphaTab MidiFileGenerator 提取真实演奏顺序（完整兼容反复记号、跳房子、D.C./D.S./Coda/Fine）
 */
function extractPlaybackOrder(
  score: alphaTab.model.Score,
  settings: alphaTab.Settings
): number[] {
  if (score.masterBars.length === 0) return [];

  const midiFile = new alphaTab.midi.MidiFile();
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midiFile);
  const generator = new alphaTab.midi.MidiFileGenerator(score, settings, handler);
  generator.generate();

  const lookups = generator.tickLookup.masterBars;
  if (!lookups || lookups.length === 0) {
    return score.masterBars.map((_, idx) => idx);
  }

  const maxTotalBars = Math.max(score.masterBars.length * MAX_REPEAT_PASSES, 2000);
  const indices: number[] = [];
  for (const item of lookups) {
    indices.push(item.masterBar.index);
    if (indices.length >= maxTotalBars) {
      break;
    }
  }
  return indices;
}

/**
 * 将含反复记号、跳房子与跳转记号的乐谱线性展开为单行长卷模型，
 * 同时保留每小节在原谱中的小节号，并关闭多小节合休以避免横向视口缩并
 */
export function unrollScore(
  sourceScore: alphaTab.model.Score,
  settings: alphaTab.Settings
): UnrolledScoreResult {
  sanitizeRepeatCounts(sourceScore);
  sourceScore.finish(settings);

  const playbackIndices = extractPlaybackOrder(sourceScore, settings);
  const serialized = alphaTab.model.JsonConverter.scoreToJsObject(sourceScore);

  // 统计每个原谱小节在展开序列中最多出现的次数，按需生成对应份数的独立模型克隆
  const barOccurrences = new Map<number, number>();
  let maxCopies = 1;
  for (const srcIdx of playbackIndices) {
    const count = (barOccurrences.get(srcIdx) ?? 0) + 1;
    barOccurrences.set(srcIdx, count);
    if (count > maxCopies) maxCopies = count;
  }

  const clones: alphaTab.model.Score[] = [];
  for (let i = 0; i < maxCopies; i++) {
    const clone = alphaTab.model.JsonConverter.jsObjectToScore(serialized, settings);
    // 必须先对每个克隆体执行 finish()，使 alphaTab 按原 ID 解析完 _noteIdBag 内的连线指针并清空临时表，
    // 后续再重分配全局唯一 ID，避免破坏击勾弦/滑音/延音线对象引用
    clone.finish(settings);
    clones.push(clone);
  }

  // 以第 0 份克隆为宿主骨架，清空其小节集合后按真实演奏顺序重新挂载
  const unrolledScore = alphaTab.model.JsonConverter.jsObjectToScore(serialized, settings);
  unrolledScore.masterBars = [];
  for (const track of unrolledScore.tracks) {
    for (const staff of track.staves) {
      staff.bars = [];
    }
  }

  const usedPassPerBar = new Map<number, number>();
  const sequence: UnrolledBarDescriptor[] = [];
  let lastActiveTempo: number | null = null;

  for (let uIdx = 0; uIdx < playbackIndices.length; uIdx++) {
    const srcIdx = playbackIndices[uIdx];
    const passIdx = usedPassPerBar.get(srcIdx) ?? 0;
    usedPassPerBar.set(srcIdx, passIdx + 1);

    const donorScore = clones[Math.min(passIdx, clones.length - 1)];
    const sourceMasterBar = sourceScore.masterBars[srcIdx];
    const clonedMasterBar = donorScore.masterBars[srcIdx];

    // 清除反复、跳房子与跳转指令，防止渲染阶段出现重复的反复竖线
    clonedMasterBar.isRepeatStart = false;
    clonedMasterBar.repeatCount = 0;
    clonedMasterBar.alternateEndings = 0;
    clonedMasterBar.directions = null;
    clonedMasterBar.syncPoints = undefined;

    // 避免反复小节在展开后重复显示相同的 ♩ = XXX 速度标签（保留数据本身供速度提取）
    for (const auto of clonedMasterBar.tempoAutomations) {
      if (auto.type === alphaTab.model.AutomationType.Tempo && auto.value > 0) {
        if (lastActiveTempo !== null && Math.abs(auto.value - lastActiveTempo) < 1e-4) {
          auto.isVisible = false;
        }
        lastActiveTempo = auto.value;
      }
    }

    const isPickup = sourceMasterBar.isAnacrusis;
    const origNum = isPickup
      ? 0
      : Number.isFinite(sourceMasterBar.barNumber)
        ? sourceMasterBar.barNumber
        : srcIdx + 1;

    clonedMasterBar.customBarNumberText = isPickup ? '' : String(origNum);
    unrolledScore.addMasterBar(clonedMasterBar);

    for (let t = 0; t < unrolledScore.tracks.length; t++) {
      const targetTrack = unrolledScore.tracks[t];
      const donorTrack = donorScore.tracks[t];
      for (let s = 0; s < targetTrack.staves.length; s++) {
        const clonedBar = donorTrack.staves[s].bars[srcIdx];
        if (!clonedBar) continue;
        if (isRepeatBarLine(clonedBar.barLineLeft)) {
          clonedBar.barLineLeft = alphaTab.model.BarLineStyle.Automatic;
        }
        if (isRepeatBarLine(clonedBar.barLineRight) && uIdx < playbackIndices.length - 1) {
          clonedBar.barLineRight = alphaTab.model.BarLineStyle.Automatic;
        }
        targetTrack.staves[s].addBar(clonedBar);
      }
    }

    sequence.push({
      unrolledIndex: uIdx,
      sourceBarIndex: srcIdx,
      originalBarNumber: origNum,
      isPickup
    });
  }

  // 为展开后的所有 Bar / Voice / Beat / Note 重新分配全局唯一 ID，并清理跨越缺失小节的悬挂指针
  reassignUniqueIdsAndCleanPointers(unrolledScore);

  // 强制显示每小节原谱编号并关闭多小节合休，保障横滚动谱小节与时间轴严格 1:1 对齐
  unrolledScore.stylesheet.barNumberDisplay = alphaTab.model.BarNumberDisplay.AllBars;
  unrolledScore.stylesheet.multiTrackMultiBarRest = false;
  unrolledScore.stylesheet.perTrackMultiBarRest = null;

  unrolledScore.rebuildRepeatGroups();
  unrolledScore.finish(settings);

  return {
    unrolledScore,
    sequence
  };
}

/**
 * 重新分配唯一 Bar/Voice/Beat/Note ID（防止 alphaTab 内部按 id 建表时反复小节互相覆盖导致偏移），
 * 同时清理指向当前展开序列外部的跨小节悬挂对象引用
 */
function reassignUniqueIdsAndCleanPointers(score: alphaTab.model.Score): void {
  const includedBeats = new Set<alphaTab.model.Beat>();
  const includedNotes = new Set<alphaTab.model.Note>();

  for (const track of score.tracks) {
    for (const staff of track.staves) {
      for (const bar of staff.bars) {
        for (const voice of bar.voices) {
          for (const beat of voice.beats) {
            includedBeats.add(beat);
            for (const note of beat.notes) {
              includedNotes.add(note);
            }
          }
        }
      }
    }
  }

  let nextBarId = 1;
  let nextVoiceId = 1;
  let nextBeatId = 1;
  let nextNoteId = 1;

  for (const track of score.tracks) {
    for (const staff of track.staves) {
      for (const bar of staff.bars) {
        bar.id = nextBarId++;
        for (const voice of bar.voices) {
          voice.id = nextVoiceId++;
          for (const beat of voice.beats) {
            beat.id = nextBeatId++;
            if (beat.effectSlurOrigin && !includedBeats.has(beat.effectSlurOrigin)) {
              beat.effectSlurOrigin = null;
            }
            if (beat.effectSlurDestination && !includedBeats.has(beat.effectSlurDestination)) {
              beat.effectSlurDestination = null;
            }

            for (const note of beat.notes) {
              note.id = nextNoteId++;
              if (note.tieDestination && !includedNotes.has(note.tieDestination)) {
                note.tieDestination = null;
              }
              if (note.tieOrigin && !includedNotes.has(note.tieOrigin)) {
                note.tieOrigin = null;
              }
              if (note.hammerPullDestination && !includedNotes.has(note.hammerPullDestination)) {
                note.hammerPullDestination = null;
              }
              if (note.hammerPullOrigin && !includedNotes.has(note.hammerPullOrigin)) {
                note.hammerPullOrigin = null;
              }
              if (note.slurDestination && !includedNotes.has(note.slurDestination)) {
                note.slurDestination = null;
              }
              if (note.slurOrigin && !includedNotes.has(note.slurOrigin)) {
                note.slurOrigin = null;
              }
              if (note.slideTarget && !includedNotes.has(note.slideTarget)) {
                note.slideTarget = null;
              }
              if (note.slideOrigin && !includedNotes.has(note.slideOrigin)) {
                note.slideOrigin = null;
              }
              if (note.effectSlurOrigin && !includedNotes.has(note.effectSlurOrigin)) {
                note.effectSlurOrigin = null;
              }
              if (note.effectSlurDestination && !includedNotes.has(note.effectSlurDestination)) {
                note.effectSlurDestination = null;
              }
            }
          }
        }
      }
    }
  }
}
