// 三段式游标与谱面摄像机状态机：消除传统整屏翻页刷新的视奏断层

export const MIN_ANCHOR_RATIO = 0.10;
export const MAX_ANCHOR_RATIO = 0.50;
export const DEFAULT_ANCHOR_RATIO = 0.25;

export type PlayheadPhase =
  | 'preRoll'
  | 'shortScore'
  | 'launch'
  | 'cruise'
  | 'landing'
  | 'postRoll';

export interface PlayheadChoreographyInput {
  scoreX: number;
  startScoreX: number;
  endScoreX: number;
  totalScoreWidth: number;
  viewportWidth: number;
  anchorRatio: number;
  musicTimeSec: number;
  scoreEndTimeSec: number;
}

export interface PlayheadViewportState {
  scrollX: number;
  cursorX: number;
  phase: PlayheadPhase;
}

/**
 * 限制游标巡航驻留比例在 [10%, 50%] 之间（默认 25%）
 */
export function clampAnchorRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_ANCHOR_RATIO;
  return Math.min(MAX_ANCHOR_RATIO, Math.max(MIN_ANCHOR_RATIO, ratio));
}

/**
 * 计算任意时刻的谱面水平滚动偏移量 scrollX 与游标屏幕坐标 cursorX：
 * 1. 超短曲谱 (totalScoreWidth <= viewportWidth)：谱面静止，游标全程向右移动
 * 2. 预备拍阶段 (t < 0)：谱面居左静止，游标停在第一拍就绪位置
 * 3. 起步阶段：谱面静止，游标向右走至驻留线 anchorX
 * 4. 巡航阶段：游标锁死在 anchorX，谱面平滑向左流过
 * 5. 收尾阶段：谱面右边缘贴齐视口停住，游标解锁继续走完最后几拍
 * 6. 尾奏阶段 (t > scoreEndTimeSec)：谱面停在最右端，游标停在曲谱末尾
 */
export function computePlayheadViewport(
  input: PlayheadChoreographyInput
): PlayheadViewportState {
  const safeRatio = clampAnchorRatio(input.anchorRatio);
  const anchorX = safeRatio * Math.max(1, input.viewportWidth);
  const maxScrollX = Math.max(0, input.totalScoreWidth - input.viewportWidth);

  if (input.totalScoreWidth <= input.viewportWidth) {
    if (input.musicTimeSec < 0) {
      return {
        scrollX: 0,
        cursorX: input.startScoreX,
        phase: 'preRoll'
      };
    }
    if (input.musicTimeSec > input.scoreEndTimeSec) {
      return {
        scrollX: 0,
        cursorX: input.endScoreX,
        phase: 'postRoll'
      };
    }
    return {
      scrollX: 0,
      cursorX: input.scoreX,
      phase: 'shortScore'
    };
  }

  if (input.musicTimeSec < 0) {
    return {
      scrollX: 0,
      cursorX: input.startScoreX,
      phase: 'preRoll'
    };
  }

  if (input.musicTimeSec > input.scoreEndTimeSec) {
    return {
      scrollX: maxScrollX,
      cursorX: input.endScoreX - maxScrollX,
      phase: 'postRoll'
    };
  }

  const cruiseStartScoreX = anchorX;
  const cruiseEndScoreX = maxScrollX + anchorX;

  if (input.scoreX <= cruiseStartScoreX) {
    return {
      scrollX: 0,
      cursorX: input.scoreX,
      phase: 'launch'
    };
  }

  if (input.scoreX < cruiseEndScoreX) {
    const scrollX = input.scoreX - anchorX;
    return {
      scrollX,
      cursorX: anchorX,
      phase: 'cruise'
    };
  }

  return {
    scrollX: maxScrollX,
    cursorX: input.scoreX - maxScrollX,
    phase: 'landing'
  };
}

export interface ScoreVerticalBandInput {
  rawScoreHeight: number;
  bandTopUnscaled: number;
  bandBottomUnscaled: number;
  viewportHeight: number;
  bandPaddingUnscaled?: number;
}

export interface ScoreVerticalBandLayout {
  fitScale: number;
  verticalOffset: number;
  stripTop: number;
  stripBottom: number;
  stripHeight: number;
}

/**
 * 根据 alphaTab 谱系真实纵向包围盒与视口高度，计算等比缩放系数及横条、游标与高亮框的精确上下边界
 */
export function computeScoreVerticalBandLayout(
  input: ScoreVerticalBandInput
): ScoreVerticalBandLayout {
  const safeViewportH = Math.max(1, input.viewportHeight);
  const safeRawH = Math.max(1, input.rawScoreHeight);
  const pad = input.bandPaddingUnscaled ?? 8;

  const availableH = Math.max(1, safeViewportH - 16);
  const fitScale = safeRawH > availableH ? Math.max(0.2, availableH / safeRawH) : 1;
  const verticalOffset = Math.max(0, (safeViewportH - safeRawH * fitScale) / 2);

  const hasValidBand =
    Number.isFinite(input.bandTopUnscaled) &&
    Number.isFinite(input.bandBottomUnscaled) &&
    input.bandBottomUnscaled > input.bandTopUnscaled;

  const unscaledTop = hasValidBand ? Math.max(0, input.bandTopUnscaled - pad) : 0;
  const unscaledBottom = hasValidBand
    ? Math.min(safeRawH, input.bandBottomUnscaled + pad)
    : safeRawH;

  const stripTop = Math.max(0, verticalOffset + unscaledTop * fitScale);
  const stripBottom = Math.min(safeViewportH, verticalOffset + unscaledBottom * fitScale);
  const stripHeight = Math.max(0, stripBottom - stripTop);

  return {
    fitScale,
    verticalOffset,
    stripTop,
    stripBottom,
    stripHeight
  };
}
