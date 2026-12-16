import { describe, expect, it } from 'vitest';
import {
  PEAK_BUCKET_COARSE,
  PEAK_BUCKET_FINE,
  buildWaveformPeakPyramid,
  sampleWaveformColumns
} from '@core/audio/waveformPeaks';

describe('waveformPeaks 两级波形金字塔与列采样', () => {
  it('构建精细与宏观两级金字塔并在偏移外围保持静默零振幅', () => {
    const sampleRate = 48000;
    const totalSamples = 48000 * 2; // 2 秒
    const left = new Float32Array(totalSamples);
    const right = new Float32Array(totalSamples);

    // 前 1 秒静音，后 1 秒置入 -0.4 ~ +0.85 的不对称脉冲
    for (let i = 48000; i < totalSamples; i++) {
      left[i] = i % 2 === 0 ? 0.85 : -0.2;
      right[i] = i % 2 === 0 ? 0.3 : -0.4;
    }

    const pyramid = buildWaveformPeakPyramid([left, right], sampleRate);
    expect(pyramid.durationSec).toBe(2);
    expect(pyramid.levels).toHaveLength(2);
    expect(pyramid.levels[0].samplesPerBucket).toBe(PEAK_BUCKET_FINE);
    expect(pyramid.levels[1].samplesPerBucket).toBe(PEAK_BUCKET_COARSE);

    // 音频偏移 -1.0s 时，时间轴 [0s, 1s) 对应第 2 秒的脉冲段，而 [-1s, 0s) 静音，[1s, 2s) 越界归零
    const cols = sampleWaveformColumns(pyramid, {
      audioOffsetSec: -1.0,
      viewStartSec: -1.5,
      pxPerSec: 100, // 400 列覆盖 [-1.5s, 2.5s)
      columnCount: 400
    });

    // t = -1.2s (col=30) 在音频前，严格为 0
    expect(cols[30 * 2]).toBe(0);
    expect(cols[30 * 2 + 1]).toBe(0);

    // t = 0.5s (col=200) 命中脉冲区，min ≈ -0.4, max ≈ 0.85
    expect(cols[200 * 2]).toBeCloseTo(-0.4, 4);
    expect(cols[200 * 2 + 1]).toBeCloseTo(0.85, 4);

    // t = 1.5s (col=300) 超出音频结尾 (-1 + 2 = 1.0s)，严格归零
    expect(cols[300 * 2]).toBe(0);
    expect(cols[300 * 2 + 1]).toBe(0);
  });
});
