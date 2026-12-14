// 计算视频导出起止边界与外部音频有效保留窗口

export const DEFAULT_SYNTH_TAIL_SEC = 1.5;

export interface ExternalAudioBoundsInput {
  enabled: boolean;
  offsetSec: number;
  durationSec: number;
  keepPreZeroAudio: boolean;
  clipStartSec: number;
  clipEndSec: number;
}

export interface RenderTimeBoundsInput {
  countInEnabled: boolean;
  countInDurationSec: number;
  scoreEndTimeSec: number;
  synthEnabled: boolean;
  synthTailSec?: number;
  externalAudio?: ExternalAudioBoundsInput;
}

export interface RenderTimeBoundsResult {
  renderStartSec: number;
  renderEndSec: number;
  effectiveAudioWindow: { startSec: number; endSec: number } | null;
}

/**
 * 按设计规格计算最终渲染起点、终点与外部音频实际发声窗口：
 * 1. 未开启“保留 0 秒前音频”时，0s 之前的外部音频全部丢弃，绝对不混入预备拍
 * 2. 开启“保留 0 秒前音频”时，渲染起点取起始裁剪线与预备拍起点的较小值 min(clipStart, preStart)
 * 3. 启用外部音频时，渲染终点取曲谱末尾与结束裁剪线的较大值 max(scoreEnd, clipEnd)
 */
export function computeRenderTimeBounds(input: RenderTimeBoundsInput): RenderTimeBoundsResult {
  const preStartSec = input.countInEnabled ? -Math.max(0, input.countInDurationSec) : 0;
  const synthTail = input.synthTailSec ?? DEFAULT_SYNTH_TAIL_SEC;

  const audio = input.externalAudio;
  if (!audio || !audio.enabled) {
    const renderEndSec = input.synthEnabled
      ? input.scoreEndTimeSec + synthTail
      : input.scoreEndTimeSec;
    return {
      renderStartSec: preStartSec,
      renderEndSec,
      effectiveAudioWindow: null
    };
  }

  const audioNaturalStart = audio.offsetSec;
  const audioNaturalEnd = audio.offsetSec + Math.max(0, audio.durationSec);

  const clampedEnd = Math.min(audioNaturalEnd, Math.max(audioNaturalStart, audio.clipEndSec));
  const clampedStart = audio.keepPreZeroAudio
    ? Math.max(audioNaturalStart, Math.min(clampedEnd, audio.clipStartSec))
    : Math.max(0, Math.min(clampedEnd, audioNaturalStart));

  const effectiveStart = audio.keepPreZeroAudio ? clampedStart : Math.max(0, clampedStart);

  const renderStartSec = audio.keepPreZeroAudio
    ? Math.min(effectiveStart, preStartSec)
    : preStartSec;

  const renderEndSec = Math.max(input.scoreEndTimeSec, clampedEnd);

  return {
    renderStartSec,
    renderEndSec,
    effectiveAudioWindow: {
      startSec: effectiveStart,
      endSec: clampedEnd
    }
  };
}
