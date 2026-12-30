import { showsMeter } from '../audio/meterDisplay';
import type { EditableProjectSnapshot } from '../project/s2vProjectFile';
import { MAX_SIDE, MIN_SIDE } from './settings';
import type { ScoreGeometry } from './sheet';

export type VideoLayout = ReturnType<typeof videoLayout>;
type LayoutSettings = Pick<EditableProjectSnapshot, 'visual' | 'sound' | 'countInEnabled'>;

// 所有几何量都相对于成片，播放器窗口的缩放只在显示时做最后一次换算。
export function videoLayout(score: ScoreGeometry, { visual, sound, countInEnabled }: LayoutSettings) {
  const settings = visual.canvas;
  const { width, height: targetHeight, compact, stripHeight: fixedHeight } = settings;
  const strip = visual.videoMode === 'overlayStrip';
  const tight = strip && compact;
  const unit = tight ? width / 1920 : Math.min(width, targetHeight) / 1080;
  const desired = unit * settings.scale / 100;
  const rawHeight = Math.max(1, score.height);

  // 预备和曲中共用一个固定的拍灯区，熄灯时谱面不跳动。横条外始终保持透明。
  const light = showsMeter(sound.songMode) || (countInEnabled && showsMeter(sound.countMode));
  const meter = light ? 48 * unit * settings.meterSize / 100 : 0;
  const natural = Math.max(MIN_SIDE, Math.ceil((rawHeight * desired + meter) / 2) * 2);
  const height = tight ? Math.min(MAX_SIDE, fixedHeight || natural) : targetHeight;
  const stripHeight = strip ? Math.min(height, fixedHeight || natural) : height;
  const stripTop = (height - stripHeight) * settings.stripPosition / 100;
  const meterHeight = Math.min(meter, stripHeight / 4);
  const atTop = settings.meterPosition === 'top';
  const meterTop = stripTop + (atTop ? 0 : stripHeight - meterHeight);
  const inset = Math.min(width * .2, settings.margin * unit);
  const padding = strip ? 0 : Math.min(height * .2, inset);
  const above = Math.max(padding, atTop ? meterHeight : 0);
  const below = Math.max(padding, atTop ? 0 : meterHeight);
  const available = stripHeight - above - below;
  const scale = Math.min(desired, available / rawHeight);
  const reduced = scale + 1e-7 < desired;
  const y = stripTop + above + (available - rawHeight * scale) * (strip ? .5 : settings.position / 100);
  const top = y + Math.max(0, (score.band?.top ?? 0) - 8) * scale;
  const bottom = y + Math.min(rawHeight, (score.band?.bottom ?? rawHeight) + 8) * scale;
  return { width, height, stripTop, stripHeight, meterTop, meterHeight, inset, scale, y, unit, top, bottom, reduced };
}
