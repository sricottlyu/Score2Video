import type { VideoMode } from '../project/s2vProjectFile';
import { MAX_SIDE, MIN_SIDE, type CanvasSettings } from './settings';
import type { ScoreGeometry } from './sheet';

export type VideoLayout = ReturnType<typeof videoLayout>;

// 所有几何量都相对于成片，播放器窗口的缩放只在显示时做最后一次换算。
export function videoLayout(score: ScoreGeometry, mode: VideoMode, settings: CanvasSettings) {
  const { width, height: targetHeight, compact, stripHeight: fixedHeight } = settings;
  const strip = mode === 'overlayStrip';
  const tight = strip && compact;
  const unit = tight ? width / 1920 : Math.min(width, targetHeight) / 1080;
  const desired = unit * settings.scale / 100;
  const rawHeight = Math.max(1, score.height);
  const natural = Math.max(MIN_SIDE, Math.ceil(rawHeight * desired / 2) * 2);
  const height = tight ? Math.min(MAX_SIDE, fixedHeight || natural) : targetHeight;
  const inset = Math.min(width * .2, settings.margin * unit);
  const available = strip ? Math.min(height, fixedHeight || natural) : height - Math.min(height * .4, 2 * inset);
  const scale = Math.min(desired, available / rawHeight);
  const reduced = scale + 1e-7 < desired;
  const stripTop = strip ? (height - available) * settings.stripPosition / 100 : 0;
  const y = strip ? stripTop + (available - rawHeight * scale) / 2
    : (height - available) / 2 + (available - rawHeight * scale) * settings.position / 100;
  const top = y + Math.max(0, (score.band?.top ?? 0) - 8) * scale;
  const bottom = y + Math.min(rawHeight, (score.band?.bottom ?? rawHeight) + 8) * scale;

  return { width, height, stripTop, stripHeight: strip ? available : height,
    inset, scale, y, unit, top, bottom, reduced };
}
