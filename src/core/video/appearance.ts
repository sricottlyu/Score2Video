import { clampAnchorRatio, DEFAULT_ANCHOR_RATIO } from '../spatial/playheadChoreography';
import type { ScrollMappingMode } from '../spatial/spatialMap';
import { canvasSettings, type CanvasSettings } from './settings';

export const THEME_PRESETS = {
  lightPaper: {
    backgroundColor: '#f4f4f2', backdropCardColor: '#ffffff', staffLineColor: '#9095a0',
    noteAndTabColor: '#16181d', cursorColor: '#2563eb', highlightColor: '#facc153d'
  },
  darkStudio: {
    backgroundColor: '#12151c', backdropCardColor: '#181c26', staffLineColor: '#5c6475',
    noteAndTabColor: '#f1f5f9', cursorColor: '#38bdf8', highlightColor: '#38bdf82e'
  }
};

export type VideoMode = 'fullscreen' | 'overlayStrip';
export type ThemePreset = keyof typeof THEME_PRESETS | 'custom';
export interface VisualAppearanceState extends Record<keyof typeof THEME_PRESETS.lightPaper, string> {
  videoMode: VideoMode;
  canvas: CanvasSettings;
  scrollMappingMode: ScrollMappingMode;
  anchorRatio: number;
  showMeasureHighlight: boolean;
  showPinnedTrackBadges: boolean;
  overlayBackdropOpacity: number;
  themePreset: ThemePreset;
}

export function withOpacity(rgb: string, opacity: number) {
  return rgb.slice(0, 7) + Math.round(Math.min(1, Math.max(0, opacity)) * 255).toString(16).padStart(2, '0');
}

function highlight(value: unknown, fallback: string) {
  if (typeof value !== 'string') return fallback;
  if (/^#[\da-f]{8}$/i.test(value)) return value;
  // 第五版预设使用 rgba。读入时统一为带透明度的十六进制颜色。
  const rgba = /^rgba\(\s*(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3}),\s*([\d.]+)\s*\)$/.exec(value);
  if (!rgba || !Number.isFinite(Number(rgba[4]))) return fallback;
  const rgb = rgba.slice(1, 4).map(c => Math.min(255, Number(c)).toString(16).padStart(2, '0')).join('');
  return withOpacity('#' + rgb, Number(rgba[4]));
}

export function appearance(v: Record<string, unknown> = {}): VisualAppearanceState {
  const themePreset = v.themePreset === 'darkStudio' || v.themePreset === 'custom' ? v.themePreset : 'lightPaper';
  const base = THEME_PRESETS[themePreset === 'custom' ? 'lightPaper' : themePreset];
  const color = (key: keyof typeof base) => {
    const value = v[key];
    return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : base[key];
  };
  const opacity = v.overlayBackdropOpacity;
  return {
    canvas: canvasSettings(v.canvas),
    videoMode: v.videoMode === 'overlayStrip' ? 'overlayStrip' : 'fullscreen',
    scrollMappingMode: v.scrollMappingMode === 'noteAligned' ? 'noteAligned' : 'measureUniform',
    anchorRatio: clampAnchorRatio(typeof v.anchorRatio === 'number' ? v.anchorRatio : DEFAULT_ANCHOR_RATIO),
    showMeasureHighlight: v.showMeasureHighlight !== false,
    showPinnedTrackBadges: v.showPinnedTrackBadges !== false,
    overlayBackdropOpacity: typeof opacity === 'number' && Number.isFinite(opacity)
      ? Math.min(1, Math.max(0, opacity)) : .7,
    themePreset, backgroundColor: color('backgroundColor'), backdropCardColor: color('backdropCardColor'),
    staffLineColor: color('staffLineColor'), noteAndTabColor: color('noteAndTabColor'),
    cursorColor: color('cursorColor'), highlightColor: highlight(v.highlightColor, base.highlightColor)
  };
}
