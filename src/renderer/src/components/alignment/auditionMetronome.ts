import { createStore } from 'zustand';
import { dbToLinearGain } from '@core/project/s2vProjectFile';
import type { Click } from '@core/audio/performancePlan';
import { floorIndex } from '@core/floorIndex';

type Light = 'strong' | 'weak' | null;

// 只在本次对轨窗口里共享。重算可以卸载核对区，开关和音量不随草稿或工程保存。
export function createReviewMetronome(db: number) {
  const settings = createStore<{ enabled: boolean; db: number; light: Light }>(() => ({ enabled: false, db, light: null }));
  const gain = () => {
    const value = settings.getState();
    return value.enabled ? dbToLinearGain(value.db) : 0;
  };
  function light(next: Light) {
    if (settings.getState().light !== next) settings.setState({ light: next });
  }
  // 拍灯读取设备正在输出的拍点，界面只在亮灭时更新，不用定时器重新计拍。
  function display(clicks: readonly Click[], time: number, start: number) {
    if (!settings.getState().enabled) return;
    const beat = clicks[floorIndex(clicks, time, c => c.time)];
    if (!beat || beat.time < start || time <= start || time < beat.time || time - beat.time >= .105) light(null);
    else light(beat.strong ? 'strong' : 'weak');
  }
  return { settings, gain, display, clear: () => light(null) };
}

export type ReviewMetronomeState = ReturnType<typeof createReviewMetronome>;
