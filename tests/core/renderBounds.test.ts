import { describe, expect, it } from 'vitest';
import { computeRenderTimeBounds } from '@core/tempo/renderBounds';

describe('computeRenderTimeBounds 负时间音频与首尾裁剪边界', () => {
  it('未导入外部音频时：起点为预备拍起点，终点为曲谱结尾加 1.5s 余韵', () => {
    const withCountIn = computeRenderTimeBounds({
      countInEnabled: true,
      countInDurationSec: 2.0,
      scoreEndTimeSec: 30.0,
      synthEnabled: true
    });
    expect(withCountIn.renderStartSec).toBe(-2.0);
    expect(withCountIn.renderEndSec).toBe(31.5);
    expect(withCountIn.effectiveAudioWindow).toBeNull();

    const withoutCountIn = computeRenderTimeBounds({
      countInEnabled: false,
      countInDurationSec: 2.0,
      scoreEndTimeSec: 30.0,
      synthEnabled: true
    });
    expect(withoutCountIn.renderStartSec).toBe(0);
    expect(withoutCountIn.renderEndSec).toBe(31.5);
  });

  it('开启外部音频且默认关闭“保留 0 秒前音频”时：丢弃 0 秒前音频，绝不混入预备拍', () => {
    const res = computeRenderTimeBounds({
      countInEnabled: true,
      countInDurationSec: 2.0,
      scoreEndTimeSec: 30.0,
      synthEnabled: false,
      externalAudio: {
        enabled: true,
        offsetSec: -4.5,
        durationSec: 40.0,
        keepPreZeroAudio: false,
        clipStartSec: -4.5,
        clipEndSec: 35.5
      }
    });

    expect(res.renderStartSec).toBe(-2.0);
    expect(res.renderEndSec).toBe(35.5);
    expect(res.effectiveAudioWindow).toEqual({ startSec: 0, endSec: 35.5 });
  });

  it('开启“保留 0 秒前音频”时：渲染起点取起始裁剪线与预备拍起点的较小值，终点取曲谱末尾与结束裁剪线的较大值', () => {
    // 场景 A：起始裁剪线 (-3.2s) 早于预备拍起点 (-2.0s)
    const earlierClip = computeRenderTimeBounds({
      countInEnabled: true,
      countInDurationSec: 2.0,
      scoreEndTimeSec: 30.0,
      synthEnabled: false,
      externalAudio: {
        enabled: true,
        offsetSec: -4.5,
        durationSec: 36.0,
        keepPreZeroAudio: true,
        clipStartSec: -3.2,
        clipEndSec: 28.0
      }
    });
    expect(earlierClip.renderStartSec).toBe(-3.2);
    expect(earlierClip.renderEndSec).toBe(30.0); // 结束裁剪线早于曲谱结尾时仍保留曲谱走完
    expect(earlierClip.effectiveAudioWindow).toEqual({ startSec: -3.2, endSec: 28.0 });

    // 场景 B：起始裁剪线 (-1.0s) 晚于预备拍起点 (-2.0s)
    const laterClip = computeRenderTimeBounds({
      countInEnabled: true,
      countInDurationSec: 2.0,
      scoreEndTimeSec: 30.0,
      synthEnabled: false,
      externalAudio: {
        enabled: true,
        offsetSec: -4.5,
        durationSec: 40.0,
        keepPreZeroAudio: true,
        clipStartSec: -1.0,
        clipEndSec: 33.0
      }
    });
    expect(laterClip.renderStartSec).toBe(-2.0);
    expect(laterClip.renderEndSec).toBe(33.0);
  });
});
