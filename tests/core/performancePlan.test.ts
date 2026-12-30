import { describe, expect, it } from 'vitest';
import { defaultSound, trackMix } from '@core/audio/mixSettings';
import { clickPlan, performanceEvents } from '@core/audio/performancePlan';
import { mixedVoiceRoutes, voiceRoutes } from '@core/audio/voiceRoutes';
import { loadAndPrepareAlphaTex } from '@core/score/scoreLoader';
import { TempoMap, type MeasureTimingInfo } from '@core/tempo/tempoMap';
import { DEMO_ROCK_SCORE_TEX } from '../../src/renderer/src/sample/demoRockScore';

function measure(numerator: number, denominator: number, actual?: number): MeasureTimingInfo {
  return { measureIndex: 0, originalBarNumber: 1, numerator, denominator, startBeat: 0,
    durationBeats: actual ?? numerator * 4 / denominator, isPickup: !!actual, actualBeats: actual };
}

describe('节拍器沿用工程速度图', () => {
  const measures = [measure(6, 8, 0.5), measure(6, 8), measure(3, 4)];
  const map = new TempoMap({ measures, keyframes: [
    { id: 'opening', beat: 0, rightBpm: 120 }, { id: 'jump', beat: 2, rightBpm: 60 }
  ] });
  const s = { measures, countInEnabled: true, countInBars: 1, sound: defaultSound() };

  it('弱起前预备完整一小节，曲中默认不发声', () => {
    const clicks = clickPlan(s, map);
    expect(clicks.map(c => c.time)).toEqual([-1.5, -1.25, -1, -0.75, -0.5, -0.25]);
    expect(clicks.map(c => c.strong)).toEqual([true, false, false, false, false, false]);
  });

  it('指定 8 个细拍，从预备第一拍开始分组，曲中跟随弱起、变拍与变速，不敲尾音', () => {
    const sound = { ...s.sound, grouped: true, countPulses: 8, songMode: 'audio' as const };
    const clicks = clickPlan({ ...s, sound }, map);
    expect(clicks.map(c => [c.time, c.strong])).toEqual([
      [-2, true], [-1.25, false], [-0.5, true],
      [0, true], [0.25, true], [1, false], [2.5, true], [3.5, false], [4.5, false]
    ]);
    expect(clickPlan({ ...s, countInEnabled: false }, map)).toEqual([]);
    expect(clickPlan({ ...s, sound: { ...sound, countMode: 'visual', songMode: 'off' } }, map)).toEqual([]);
  });
});

describe('展开谱到演奏事件', () => {
  const score = loadAndPrepareAlphaTex(DEMO_ROCK_SCORE_TEX);
  const map = new TempoMap({ measures: score.measures, keyframes: score.initialKeyframes });

  it('保留反复、闷音、击弦力度、每音推弦和通道控制，复用同一时间图的结果', () => {
    const events = performanceEvents(score, map);
    expect(performanceEvents(score, map)).toBe(events);
    expect(events.every((e, i) => !i || e.time >= events[i - 1].time)).toBe(true);
    const notes = events.filter(e => e.type === 'note').filter(e => e.track === 0);
    expect(notes.filter(n => n.time < map.beatToTimeSec(4))).toHaveLength(8);
    expect(notes.filter(n => n.time >= map.beatToTimeSec(12) && n.time < map.beatToTimeSec(16))).toHaveLength(8);
    expect(notes[0].end).toBeLessThan(notes[1].time);
    expect(notes[3].velocity).toBeLessThan(notes[2].velocity);
    expect(events.some(e => e.type === 'bend' && e.key !== undefined && e.value !== 8192)).toBe(true);
    expect(events.some(e => e.type === 'cc' && e.controller === 6 && e.value > 0)).toBe(true);
  });

  it('跨越首小节的延音和结束事件分别映射，再按编辑后的时间换算', () => {
    const tied = loadAndPrepareAlphaTex('\\tempo (120) \\instrument (30) . 0.6.2 3.6.2 | -.6.2 5.6.2');
    const edited = new TempoMap({ measures: tied.measures, keyframes: tied.initialKeyframes }).forEditing();
    edited.applyTimeSignatureOverride(0, 3, 4);
    const id = edited.insertKeyframe(3);
    edited.editSpeed(id, 'right', 'span', 60);
    const events = performanceEvents(tied, edited);
    const notes = events.filter(e => e.type === 'note');
    expect(notes.map(n => [n.time, n.end])).toEqual([[0, 0.75], [0.75, 3], [3, 4.5]]);
    expect(events.filter(e => e.type === 'off').map(e => e.time)).toEqual([0.75, 3, 4.5]);
  });

  it('没有明确音色或已解除绑定的轨道保留独奏设置，但不能压掉其他乐器', () => {
    const sound = defaultSound();
    sound.tracks[0] = { ...trackMix(sound, 0), solo: true };
    const unknown = score.tracks.map(t => t.index === 0 ? { ...t, program: null } : t);
    expect(voiceRoutes(unknown, sound).map(v => v.gain)).toEqual([1, 1]);
    sound.tracks[0].binding = { mode: 'none' };
    expect(voiceRoutes(score.tracks, sound).map(v => v.gain)).toEqual([1, 1]);
    sound.tracks[0].binding = { mode: 'auto' };
    expect(voiceRoutes(score.tracks, sound).map(v => v.gain)).toEqual([1, 0, 0]);
  });

  it('合成总音量和分轨音量分别换算后相乘，叠加衰减不受单个推子的下限限制', () => {
    const sound = { ...defaultSound(), gainDb: -20 };
    sound.tracks[0] = { ...trackMix(sound, 0), gainDb: -20 };
    const routes = mixedVoiceRoutes(score.tracks, sound);
    expect(routes[0].gain).toBeCloseTo(0.01, 6);
    expect(routes[1].gain).toBeCloseTo(0.1, 6);
    expect(voiceRoutes(score.tracks, sound)[0].gain).toBeCloseTo(0.1, 6);
  });

  it('自动只取明确声明，手动允许跨库，静音及多轨独奏不影响绑定', () => {
    const tracks = score.tracks.map(t => t.index === 0 ? { ...t, program: null } : t);
    const sound = defaultSound();
    expect(voiceRoutes(tracks, sound).map(v => v.track)).toEqual([1, 2]);
    sound.tracks[0] = { ...trackMix(sound, 0), solo: true, binding: {
      mode: 'manual', font: { id: 'other', name: 'B' }, preset: { bank: 1, program: 0, name: 'Piano' }
    } };
    sound.tracks[2] = { ...trackMix(sound, 2), solo: true, gainDb: -6 };
    const routes = voiceRoutes(tracks, sound);
    expect(routes[0]).toMatchObject({ font: { id: 'other' }, manual: true, program: 0, gain: 1 });
    expect(routes[1].gain).toBe(0);
    expect(routes[2]).toMatchObject({ manual: false, bank: 128 });
    expect(routes[2].gain).toBeCloseTo(0.501, 3);
    sound.tracks[2].mute = true;
    expect(voiceRoutes(tracks, sound)[2].gain).toBe(0);
    sound.tracks[0].binding = { mode: 'none' };
    expect(voiceRoutes(tracks, sound).map(v => v.track)).toEqual([1, 2]);
    sound.enabled = false;
    expect(voiceRoutes(tracks, sound)).toEqual([]);
  });
});
