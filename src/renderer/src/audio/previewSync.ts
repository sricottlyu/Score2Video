import { create } from 'zustand';

// 与工程、撤销历史和导出完全独立。正值表示声音偏晚，画面需多等待相应毫秒数。
const key = 'score2video.previewSyncMs';
export const TRIM_LIMIT_MS = 1000;

function normalize(ms: number) {
  return Number.isFinite(ms) ? Math.max(-TRIM_LIMIT_MS, Math.min(TRIM_LIMIT_MS, Math.round(ms))) : 0;
}

function readTrim() {
  try {
    return normalize(Number(localStorage.getItem(key)));
  } catch {
    return 0;
  }
}

export const usePreviewSync = create<{ trimMs: number; setTrimMs: (ms: number) => void }>(set => ({
  trimMs: readTrim(),
  setTrimMs(ms) {
    const trimMs = normalize(ms);
    set({ trimMs });
    try {
      localStorage.setItem(key, String(trimMs));
    } catch {
      // 配置目录只读时仍允许在本次会话中校准。
    }
  }
}));
