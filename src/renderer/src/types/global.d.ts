import type { Score2VideoDesktopApi } from '@shared/ipcTypes';

declare global {
  interface Window {
    score2videoApi?: Score2VideoDesktopApi;
  }
}

export {};
