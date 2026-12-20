import { usePreviewSync } from './previewSync';

// 输出时间戳描述设备正在播放的采样。将它从采集时刻外推到本帧，不能再减一次设备延迟。
export function outputPosition(ctx: AudioContext): number {
  const { trimMs } = usePreviewSync.getState();
  const render = ctx.currentTime;
  const stamp = ctx.getOutputTimestamp?.();
  const elapsed = stamp?.performanceTime ? (performance.now() - stamp.performanceTime) / 1000 : Infinity;
  const sample = stamp?.contextTime;
  // 设备刚启动、休眠或切换时可能只返回零或过期的时间戳。
  const valid = sample !== undefined && sample > 0 && sample <= render && elapsed >= 0 && elapsed < 0.25;
  const fallback = ctx.outputLatency || ctx.baseLatency;
  const output = valid ? sample + elapsed : render - (Number.isFinite(fallback) && fallback > 0 ? fallback : 0);
  // 允许抵消系统高估的延迟，但不预报还没生成的音频，否则预览会提前截断末尾。
  return Math.min(render, output - trimMs / 1000);
}
