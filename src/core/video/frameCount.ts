// [起点, 终点) 中的帧数，也是到达指定时刻的第一帧编号，可为负。
// 秒数相减会给整帧边界带来舍入误差，沿用工程时间的 1 纳秒容差。
export function frameCount(duration: number, rate: number) {
  const count = Math.ceil((duration - 1e-9) * rate);
  return count === 0 ? 0 : count;
}
