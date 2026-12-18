import { describe, expect, it } from 'vitest';
import { TempoMapEngine } from '@core/tempo/tempoMap';
import {
  S2V_PROJECT_FORMAT,
  S2V_PROJECT_VERSION,
  clampAudioGainDb,
  dbToLinearGain,
  parseS2vProject,
  serializeS2vProject,
  type S2vProjectDocument
} from '@core/project/s2vProjectFile';

describe('s2vProjectFile 工程序列化与安全校验', () => {
  it('往返序列化完整保留曲线关键帧、独立左右速度与负时间裁剪参数，并钳位越界输入', () => {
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
          { id: 'a', beat: 0, rightBpm: 138,
            curveToNext: { preset: 'easeIn', custom: { x1: 0.25, y1: 0.1, x2: 0.75, y2: 0.9 } } },
          { id: 'b', beat: 4, leftBpm: 155, rightBpm: 160, curveToNext: { preset: 'easeOut' } },
          { id: 'c', beat: 8, leftBpm: 160 }
        ],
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
    expect(restored.snapshot.externalAudio?.keepPreZeroAudio).toBe(true);
    expect(restored.snapshot.externalAudio?.clipStartSec).toBe(-0.8);
    expect(restored.snapshot.externalAudio?.gainDb).toBe(-3.5);
    expect(restored.snapshot.visual.videoMode).toBe('overlayStrip');
    expect(restored.snapshot.keyframes).toEqual(doc.snapshot.keyframes);

    const engine = new TempoMapEngine(doc.snapshot);
    engine.setCurve('a', 'customBezier', { x1: 0.25, y1: 1, x2: 0.75, y2: 0 });
    engine.insertKeyframe(1.5);
    const keyframes = engine.getKeyframes();
    expect(keyframes[1].curveToNext!.custom!.y2).toBeLessThan(0);
    const split = serializeS2vProject({ ...doc, snapshot: { ...doc.snapshot, keyframes } });
    expect(parseS2vProject(split).snapshot.keyframes).toEqual(keyframes);

    const legacy = parseS2vProject(JSON.stringify({ ...doc, version: 1, snapshot: {
      ...doc.snapshot, anchors: [{ measureIndex: 1, targetTimeSec: 1.739 }],
      keyframes: [
        { id: 'a', beat: 0, bpm: 191.69, endBpm: 191.69, modeToNext: 'linear' },
        { id: 'b', beat: 4, bpm: 138, modeToNext: 'step' }
      ]
    }}));
    expect(legacy.version).toBe(3);
    expect(legacy.snapshot.keyframes[1]).toMatchObject({ leftBpm: 191.69, rightBpm: 138 });
    expect(legacy.snapshot.keyframes[2].leftBpm).toBe(138);
    expect(serializeS2vProject(legacy)).not.toMatch(/anchors|endBpm/);
    expect(clampAudioGainDb(30)).toBe(12);
    expect(clampAudioGainDb(-40)).toBe(-24);
    expect(dbToLinearGain(0)).toBeCloseTo(1, 6);
  });

  it.each([1, 2])('读取第 %d 版的隐式渐变、分割和再存档保留原时刻，手动选线性才切换到秒轴', version => {
    const doc = parseS2vProject(JSON.stringify({
      format: S2V_PROJECT_FORMAT, version,
      scoreSource: { kind: 'demo' },
      snapshot: {
        measures: [{ durationBeats: 4 }, { durationBeats: 4 }],
        initialBpm: 60,
        keyframes: version === 1
          ? [{ id: 'a', beat: 0, bpm: 60, modeToNext: 'linear' }, { id: 'b', beat: 8, bpm: 120 }]
          : [{ id: 'a', beat: 0, rightBpm: 60 }, { id: 'b', beat: 8, leftBpm: 120 }]
      }
    }));
    const engine = new TempoMapEngine(doc.snapshot);
    expect(engine.beatToTimeSec(8)).toBeCloseTo(8 * Math.log(2), 9);
    expect(engine.bpmAtBeat(4)).toBeCloseTo(90, 9);
    engine.insertKeyframe(4);
    doc.snapshot.keyframes = engine.getKeyframes();
    const reopened = new TempoMapEngine(parseS2vProject(serializeS2vProject(doc)).snapshot);
    expect(reopened.beatToTimeSec(8)).toBeCloseTo(8 * Math.log(2), 9);
    reopened.setCurve('a', 'linear');
    expect(reopened.beatToTimeSec(4)).toBeCloseTo(240 / 75, 9);
    expect(reopened.beatToTimeSec(8) - reopened.beatToTimeSec(4)).toBeCloseTo(8 * Math.log(120 / 90), 9);
  });

  it('旧版自定义曲线在加点和局部对轨时保留按拍计时与两端位置', () => {
    // 旧版 B(u) = 60(1 + u²)，前 u 比例的拍数恰好用时 8 atan(u) 秒。
    const doc = parseS2vProject(JSON.stringify({
      format: S2V_PROJECT_FORMAT, version: 2, scoreSource: { kind: 'demo' },
      snapshot: {
        initialBpm: 60,
        measures: [{ durationBeats: 4 }, { durationBeats: 4 }],
        keyframes: [
          { id: 'a', beat: 0, rightBpm: 60, curveToNext: {
            preset: 'linear', custom: { x1: 1 / 3, y1: 0, x2: 2 / 3, y2: 1 / 3 }
          } },
          { id: 'b', beat: 8, leftBpm: 120 }
        ]
      }
    }));
    const engine = new TempoMapEngine(doc.snapshot);
    const mid = 8 * Math.atan(0.5);
    expect(engine.bpmAtTimeSec(mid)).toBeCloseTo(75, 9);
    engine.insertKeyframe(4);
    expect(engine.beatToTimeSec(4)).toBeCloseTo(mid, 9);
    expect(engine.beatToTimeSec(8)).toBeCloseTo(2 * Math.PI, 9);
    engine.alignBarline(1, mid + 0.1, { left: 'point', right: 'point' });
    expect(engine.beatToTimeSec(4)).toBeCloseTo(mid + 0.1, 8);
    expect(engine.beatToTimeSec(8)).toBeCloseTo(2 * Math.PI, 8);
    expect(engine.getKeyframes().slice(0, 2).every(k => k.curveToNext?.legacyBeat)).toBe(true);
  });

  it('遇到非 Score2Video 文件或损坏 JSON 时抛出清晰错误信息', () => {
    expect(() => parseS2vProject('{not-json')).toThrow(/解析失败/);
    expect(() => parseS2vProject(JSON.stringify({ format: 'other', version: 1 }))).toThrow(/Score2Video/);
    expect(() =>
      parseS2vProject(JSON.stringify({ format: S2V_PROJECT_FORMAT, version: 99 }))
    ).toThrow(/版本/);
  });
});
