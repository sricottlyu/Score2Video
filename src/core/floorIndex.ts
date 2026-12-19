// 在有序数组中取不大于目标的最后一项，左侧越界时取首项。
export function floorIndex<T>(array: readonly T[], value: number, key: (item: T) => number) {
  let lo = 0;
  let hi = array.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (key(array[mid]) <= value) lo = mid;
    else hi = mid;
  }
  return lo;
}
