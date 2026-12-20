// 先舍入到整毫秒再拆分，避免在分钟边界显示 00:60.000。
export function formatTimeMs(seconds: number) {
  const ms = Math.round(Math.abs(seconds) * 1000);
  const minutes = String(Math.floor(ms / 60000)).padStart(2, '0');
  const remainder = ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
  return (seconds < 0 && ms ? '-' : '') + minutes + ':' + remainder;
}
