import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { HOLD_EPS, type ScoreHold } from '../tempo/scoreHolds';
import type { AlignmentResults } from './guide';
import { analysisScope, type AnalysisRange, type RecordingPlacement } from './scope';

// 工程零点前可以有录音和预备拍，但谱面只能从零点或之后开始走。
// 起始停留保存的是总时长，重复应用不叠加，其他停留及用户原有的等待拍数保持不变。
function atStart(holds: ScoreHold[] | undefined, seconds: number) {
  const first = holds?.[0];
  const existing = first && first.beat < HOLD_EPS ? first : undefined;
  if ((existing?.durationSec ?? 0) === seconds) return holds;
  const rest = existing ? holds!.slice(1) : holds ?? [];
  if (seconds === 0) return rest.length ? rest : undefined;
  return [{ ...existing, beat: 0, durationSec: seconds }, ...rest];
}

export function placeRecording(base: EditableProjectSnapshot, range: AnalysisRange, results: AlignmentResults,
  holds: ScoreHold[] | undefined, placement: RecordingPlacement) {
  const audio = base.externalAudio!;
  const { fixedStart, canMoveRecording } = analysisScope(range, base.measures.length);
  const first = results.rows[0];
  const opening = results.protection?.opening;
  if (first.missing || (fixedStart && opening === undefined)) return { audio, holds };

  if (canMoveRecording && placement === 'zero') {
    const offsetSec = Math.round(-first.start * 1000) / 1000;
    const shift = offsetSec - audio.offsetSec;
    // 两条裁剪线随录音整体平移，文件内的截取范围不变。
    return { holds: atStart(holds, 0), audio: !shift ? audio : { ...audio, offsetSec,
      clipStartSec: audio.clipStartSec + shift, clipEndSec: audio.clipEndSec + shift } };
  }

  const time = opening ?? first.start + audio.offsetSec;
  if (time < -.0005) {
    const action = canMoveRecording ? '请选择「首拍对齐 0 秒」或重新锁定首拍。' :
      '请重新锁定首拍，或只演所选范围后选择「首拍对齐 0 秒」。';
    throw new Error('首拍在工程 0 秒前 ' + (-time).toFixed(3) + ' 秒，录音不动时无法放置。' + action);
  }
  if (!Number.isFinite(time) || time > 86400) throw new Error('首拍超过开头停留的时长上限，请核对录音起点。');
  // 停留的最小单位为 1 毫秒。保留其他位置的原始精度，避免一段内累积舍入误差。
  return { audio, holds: atStart(holds, time < .0005 ? 0 : Math.max(.001, time)) };
}
