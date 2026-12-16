// 多分辨率音频波形峰值金字塔生成与视口逐列极值采样，保证大范围缩放下零卡顿绘制

export const PEAK_BUCKET_FINE = 256;
export const PEAK_BUCKET_COARSE = 4096;

export interface WaveformPeakLevel {
  samplesPerBucket: number;
  // 按 [min0, max0, min1, max1, ...] 交错存放各采样桶包络极值
  minMax: Float32Array;
}

export interface WaveformPeakData {
  sampleRate: number;
  totalSamples: number;
  durationSec: number;
  levels: WaveformPeakLevel[];
}

function buildDirectLevel(channels: Float32Array[], totalSamples: number, bucketSize: number): WaveformPeakLevel {
  const bucketCount = Math.ceil(totalSamples / bucketSize);
  const minMax = new Float32Array(bucketCount * 2);

  for (let b = 0; b < bucketCount; b++) {
    const start = b * bucketSize;
    const end = Math.min(totalSamples, start + bucketSize);
    let minVal = 1;
    let maxVal = -1;
    let hasSample = false;

    for (const ch of channels) {
      const chEnd = Math.min(ch.length, end);
      for (let i = start; i < chEnd; i++) {
        const v = ch[i];
        if (v < minVal) minVal = v;
        if (v > maxVal) maxVal = v;
        hasSample = true;
      }
    }

    minMax[b * 2] = hasSample ? minVal : 0;
    minMax[b * 2 + 1] = hasSample ? maxVal : 0;
  }

  return { samplesPerBucket: bucketSize, minMax };
}

function downsampleLevel(fine: WaveformPeakLevel, targetBucketSize: number): WaveformPeakLevel {
  const factor = Math.max(1, Math.round(targetBucketSize / fine.samplesPerBucket));
  const fineBuckets = fine.minMax.length / 2;
  const coarseBuckets = Math.ceil(fineBuckets / factor);
  const minMax = new Float32Array(coarseBuckets * 2);

  for (let c = 0; c < coarseBuckets; c++) {
    const start = c * factor;
    const end = Math.min(fineBuckets, start + factor);
    let minVal = 1;
    let maxVal = -1;
    let valid = false;

    for (let i = start; i < end; i++) {
      const lo = fine.minMax[i * 2];
      const hi = fine.minMax[i * 2 + 1];
      if (lo < minVal) minVal = lo;
      if (hi > maxVal) maxVal = hi;
      valid = true;
    }

    minMax[c * 2] = valid ? minVal : 0;
    minMax[c * 2 + 1] = valid ? maxVal : 0;
  }

  return { samplesPerBucket: targetBucketSize, minMax };
}

/**
 * 从解码后的多声道浮点 PCM 构建精细（256 样本）与宏观（4096 样本）两级波形包络金字塔
 */
export function buildWaveformPeakPyramid(channels: Float32Array[], sampleRate: number): WaveformPeakData {
  const safeRate = Math.max(1, sampleRate);
  let totalSamples = 0;
  for (const ch of channels) {
    if (ch.length > totalSamples) totalSamples = ch.length;
  }

  if (totalSamples === 0) {
    return { sampleRate: safeRate, totalSamples: 0, durationSec: 0, levels: [] };
  }

  const fine = buildDirectLevel(channels, totalSamples, PEAK_BUCKET_FINE);
  const coarse = downsampleLevel(fine, PEAK_BUCKET_COARSE);
  return {
    sampleRate: safeRate,
    totalSamples,
    durationSec: totalSamples / safeRate,
    levels: [fine, coarse]
  };
}

/**
 * 根据当前时间轴视野与缩放比，精确提取屏幕逐像素列的波形 [min, max] 包络
 */
export function sampleWaveformColumns(
  peaks: WaveformPeakData,
  params: {
    audioOffsetSec: number;
    viewStartSec: number;
    pxPerSec: number;
    columnCount: number;
  }
): Float32Array {
  const { audioOffsetSec, viewStartSec, pxPerSec, columnCount } = params;
  const safeCols = Math.max(0, Math.floor(columnCount));
  const out = new Float32Array(safeCols * 2);

  if (safeCols === 0 || peaks.totalSamples === 0 || peaks.levels.length === 0) {
    return out;
  }

  const safePx = Math.max(1e-3, pxPerSec);
  const samplesPerPx = peaks.sampleRate / safePx;
  // 自适应挑选最匹配的层级：缩小到每像素跨越数千样本时直接查宏观金字塔
  const level =
    peaks.levels.length > 1 && samplesPerPx >= PEAK_BUCKET_COARSE ? peaks.levels[1] : peaks.levels[0];
  const bucketCount = level.minMax.length / 2;

  for (let col = 0; col < safeCols; col++) {
    const t0 = viewStartSec + col / safePx - audioOffsetSec;
    const t1 = viewStartSec + (col + 1) / safePx - audioOffsetSec;
    const s0 = Math.max(0, Math.floor(t0 * peaks.sampleRate));
    const s1 = Math.min(peaks.totalSamples, Math.ceil(t1 * peaks.sampleRate));
    if (s1 <= s0) continue;

    const b0 = Math.max(0, Math.floor(s0 / level.samplesPerBucket));
    const b1 = Math.min(bucketCount - 1, Math.floor((s1 - 1) / level.samplesPerBucket));

    let minVal = 1;
    let maxVal = -1;
    let hit = false;
    for (let b = b0; b <= b1; b++) {
      const lo = level.minMax[b * 2];
      const hi = level.minMax[b * 2 + 1];
      if (lo < minVal) minVal = lo;
      if (hi > maxVal) maxVal = hi;
      hit = true;
    }

    if (hit) {
      out[col * 2] = minVal;
      out[col * 2 + 1] = maxVal;
    }
  }

  return out;
}
