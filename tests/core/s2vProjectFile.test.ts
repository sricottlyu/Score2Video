import { describe, expect, it } from 'vitest';
import {
  S2V_PROJECT_FORMAT,
  S2V_PROJECT_VERSION,
  clampAudioGainDb,
  dbToLinearGain,
  parseS2vProject,
  serializeS2vProject,
  type S2vProjectDocument
} from '@core/project/s2vProjectFile';
import { BEZIER_PRESETS } from '@core/tempo/cubicBezier';

describe('s2vProjectFile 工程序列化与安全校验', () => {
  it('往返序列化完整保留曲线关键帧、锁定时间锚点与负时间裁剪参数，并钳位越界输入', () => {
    const doc: S2vProjectDocument = {
      format: S2V_PROJECT_FORMAT,
      version: S2V_PROJECT_VERSION,
      savedAtIso: '2026-12-17T00:00:00.000Z',
      scoreSource: {
        kind: 'file',
        fileName: 'song.gp',
        filePath: 'D:/Music/song.gp'
      },
      snapshot: {
        visibleTrackIndices: [0, 2],
        trackStaffModes: { 0: 'both', 2: 'standard' },
        initialBpm: 138,
        openingNumerator: 4,
        openingDenominator: 4,
        measures: [
          {
            measureIndex: 0,
            originalBarNumber: 1,
            startBeat: 0,
            durationBeats: 4,
            numerator: 4,
            denominator: 4,
            isPickup: false
          },
          {
            measureIndex: 1,
            originalBarNumber: 2,
            startBeat: 4,
            durationBeats: 4,
            numerator: 4,
            denominator: 4,
            isPickup: false
          }
        ],
        keyframes: [
          {
            id: 'kf-0',
            beat: 0,
            bpm: 138,
            endBpm: 155,
            modeToNext: 'customBezier',
            bezierToNext: { x1: 0.25, y1: 0.1, x2: 0.75, y2: 0.9 }
          },
          {
            id: 'kf-1',
            beat: 4,
            bpm: 160,
            modeToNext: 'step',
            bezierToNext: { ...BEZIER_PRESETS.linear }
          }
        ],
        anchors: [{ measureIndex: 1, targetTimeSec: 1.739 }],
        countInEnabled: true,
        countInBars: 1,
        externalAudio: {
          filePath: 'D:/Music/live.wav',
          fileName: 'live.wav',
          durationSec: 120.5,
          sampleRate: 48000,
          enabled: true,
          offsetSec: -1.25,
          gainDb: -3.5,
          keepPreZeroAudio: true,
          clipStartSec: -0.8,
          clipEndSec: 118.2
        },
        visual: {
          videoMode: 'overlayStrip',
          scrollMappingMode: 'measureUniform',
          anchorRatio: 0.3,
          showMeasureHighlight: true,
          showPinnedTrackBadges: false,
          overlayBackdropOpacity: 0.75,
          themePreset: 'darkStudio',
          backgroundColor: '#12151c',
          backdropCardColor: '#181c26',
          staffLineColor: '#5c6475',
          noteAndTabColor: '#f1f5f9',
          cursorColor: '#38bdf8',
          highlightColor: 'rgba(56, 189, 248, 0.18)'
        }
      }
    };

    const json = serializeS2vProject(doc);
    const restored = parseS2vProject(json);

    expect(restored.scoreSource.filePath).toBe('D:/Music/song.gp');
    expect(restored.snapshot.anchors).toEqual([{ measureIndex: 1, targetTimeSec: 1.739 }]);
    expect(restored.snapshot.externalAudio?.keepPreZeroAudio).toBe(true);
    expect(restored.snapshot.externalAudio?.clipStartSec).toBe(-0.8);
    expect(restored.snapshot.externalAudio?.gainDb).toBe(-3.5);
    expect(restored.snapshot.visual.videoMode).toBe('overlayStrip');
    expect(restored.snapshot.keyframes[0].modeToNext).toBe('customBezier');
    expect(restored.snapshot.keyframes[0].endBpm).toBe(155);
    expect(clampAudioGainDb(30)).toBe(12);
    expect(clampAudioGainDb(-40)).toBe(-24);
    expect(dbToLinearGain(0)).toBeCloseTo(1, 6);
  });

  it('遇到非 Score2Video 文件或损坏 JSON 时抛出清晰错误信息', () => {
    expect(() => parseS2vProject('{not-json')).toThrow(/解析失败/);
    expect(() => parseS2vProject(JSON.stringify({ format: 'other', version: 1 }))).toThrow(/Score2Video/);
    expect(() =>
      parseS2vProject(JSON.stringify({ format: S2V_PROJECT_FORMAT, version: 99 }))
    ).toThrow(/版本/);
  });
});
