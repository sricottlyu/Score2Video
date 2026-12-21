import { defaultSound, countInQuarters, groupSize } from '@core/audio/mixSettings';
import { encodeScore, decodeScore } from '@core/project/embeddedScore';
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
        embedded: 'YWJj',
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
        sound: defaultSound(), recordingImported: true,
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
    for (const preset of ['easeBoth', 'easeMiddle'] as const) {
      expect(engine.setCurve('a', preset)).toBe(true);
      const frames = engine.getKeyframes();
      const text = serializeS2vProject({ ...doc, snapshot: { ...doc.snapshot, keyframes: frames } });
      expect(parseS2vProject(text).snapshot.keyframes).toEqual(frames);
      // 旧版不知道新预设名，仍可用随附控制点还原相同节奏。
      const old = JSON.parse(text).snapshot.keyframes[0].curveToNext;
      expect(old.custom).toBeDefined();
      old.preset = 'linear';
      const previous = new TempoMapEngine({ ...doc.snapshot, keyframes: [{ ...frames[0], curveToNext: old }, ...frames.slice(1)] });
      expect(previous.beatToTimeSec(1)).toBeCloseTo(engine.beatToTimeSec(1), 10);
    }
    engine.setCurve('a', 'customBezier', { x1: 0.25, y1: 1, x2: 0.75, y2: 0 });
    engine.insertKeyframe(1.5);
    const keyframes = engine.getKeyframes();
    expect(keyframes[1].curveToNext!.custom!.y2).toBeLessThan(0);
    const split = serializeS2vProject({ ...doc, snapshot: { ...doc.snapshot, keyframes } });
    expect(parseS2vProject(split).snapshot.keyframes).toEqual(keyframes);

    engine.setCurveLock('a', 'left');
    engine.setCurveLock(keyframes[1].id, 'right');
    const edited = engine.getKeyframes();
    const saved = serializeS2vProject({ ...doc, snapshot: { ...doc.snapshot, keyframes: edited } });
    const reloaded = parseS2vProject(saved).snapshot;
    expect(reloaded.keyframes).toEqual(edited);
    expect(reloaded.keyframes.slice(0, 2).map(k => k.curveToNext?.fixed)).toEqual(['left', 'right']);
    const invalid = JSON.parse(saved);
    invalid.snapshot.keyframes[0].curveToNext.fixed = 'other';
    expect(parseS2vProject(JSON.stringify(invalid)).snapshot.keyframes[0].curveToNext?.fixed).toBeUndefined();

    const legacy = parseS2vProject(JSON.stringify({ ...doc, version: 1, snapshot: {
      ...doc.snapshot, anchors: [{ measureIndex: 1, targetTimeSec: 1.739 }],
      keyframes: [
        { id: 'a', beat: 0, bpm: 191.69, endBpm: 191.69, modeToNext: 'linear' },
        { id: 'b', beat: 4, bpm: 138, modeToNext: 'step' }
      ]
    }}));
    expect(legacy.version).toBe(S2V_PROJECT_VERSION);
    expect(legacy.snapshot.keyframes[1]).toMatchObject({ leftBpm: 191.69, rightBpm: 138 });
    expect(legacy.snapshot.keyframes[2].leftBpm).toBe(138);
    expect(() => serializeS2vProject(legacy)).toThrow(/内嵌/);
    legacy.scoreSource.embedded = doc.scoreSource.embedded;
    expect(serializeS2vProject(legacy)).not.toMatch(/anchors|endBpm/);
    expect(clampAudioGainDb(30)).toBe(12);
    expect(clampAudioGainDb(-40)).toBe(-24);
    expect(dbToLinearGain(0)).toBeCloseTo(1, 6);
  });

  it.each([1, 2])('读取第 %d 版的隐式渐变、分割和再存档保留原时刻，手动转换到秒轴时也锁定时长', version => {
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
    doc.scoreSource.embedded = 'YWJj';
    const reopened = new TempoMapEngine(parseS2vProject(serializeS2vProject(doc)).snapshot);
    expect(reopened.beatToTimeSec(8)).toBeCloseTo(8 * Math.log(2), 9);
    expect(reopened.setCurve('a', 'linear')).toBe(false);
    expect(reopened.setCurve('a', 'customBezier')).toBe(true);
    expect(reopened.getKeyframes()[0].curveToNext?.legacyBeat).toBeUndefined();
    expect(reopened.beatToTimeSec(4)).toBeCloseTo(engine.beatToTimeSec(4), 9);
    expect(reopened.beatToTimeSec(8)).toBeCloseTo(engine.beatToTimeSec(8), 9);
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

  it.each([undefined, null, 1, '', ' ', '!!!=', '====', 'YQ==YQ==', 'A'])('第 4 版拒绝损坏或缺失的内嵌曲谱 %j', embedded => {
    const json = JSON.stringify({ format: S2V_PROJECT_FORMAT, version: 4,
      scoreSource: { kind: 'demo', embedded }, snapshot: { measures: [{}], sound: defaultSound() } });
    expect(() => parseS2vProject(json)).toThrow(/内嵌/);
  });

  it('第 4 版内嵌二进制原谱，保留跨库手动音色、未绑定和录音历史', () => {
    const bytes = Uint8Array.from({ length: 134021 }, (_, i) => i % 256);
    const embedded = encodeScore(bytes);
    const font = { id: 'rock', name: 'Rock', path: 'Rock.sf2' };
    const preset = { bank: 1, program: 0, name: 'Piano' };
    const sound = { ...defaultSound(), countPulses: 3, grouped: true, temporary: [font], tracks: {
      0: { binding: { mode: 'manual', font, preset }, gainDb: -15, solo: true, mute: false },
      2: { binding: { mode: 'none' }, gainDb: 0, solo: false, mute: false }
    }};
    const json = JSON.stringify({ format: S2V_PROJECT_FORMAT, version: 4, scoreSource: { kind: 'file', embedded },
      snapshot: { recordingImported: true, sound, measures: [{ numerator: 6, denominator: 8 }] } });
    const doc = parseS2vProject(json);
    expect(encodeScore(decodeScore(doc.scoreSource.embedded!))).toBe(embedded);
    expect(decodeScore(embedded).every((b, i) => b === bytes[i])).toBe(true);
    expect(() => decodeScore('??')).toThrow(/曲谱/);
    expect(doc.snapshot.sound).toEqual(sound);
    expect(doc.snapshot.recordingImported).toBe(true);
    expect(countInQuarters(doc.snapshot)).toBe(1.5);
    expect(groupSize(6,8,true)).toBe(3);
    expect(groupSize(3,4,true)).toBe(1);
  });
  it('第三版迁移保留原有无合成、仅视觉及按秒变速行为', () => {
    const doc = parseS2vProject(JSON.stringify({ format: S2V_PROJECT_FORMAT, version: 3,
      scoreSource: { kind: 'file', filePath: 'old.gp' },
      snapshot: { initialBpm: 60, measures: [{ durationBeats: 4 }],
        keyframes: [{beat:0,rightBpm:60}, {beat:4,leftBpm:120}] } }));
    expect(doc.snapshot.sound).toMatchObject({ enabled:false, countMode:'visual', songMode:'visual' });
    expect(new TempoMapEngine(doc.snapshot).getScoreEndTimeSec()).toBeCloseTo(8 / 3, 8);
  });
  it('遇到非 Score2Video 文件或损坏 JSON 时抛出清晰错误信息', () => {
    expect(() => parseS2vProject('{not-json')).toThrow(/解析失败/);
    expect(() => parseS2vProject(JSON.stringify({ format: 'other', version: 1 }))).toThrow(/Score2Video/);
    expect(() =>
      parseS2vProject(JSON.stringify({ format: S2V_PROJECT_FORMAT, version: 99 }))
    ).toThrow(/版本/);
  });
});
