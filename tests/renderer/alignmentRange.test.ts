import { beforeAll, expect, it } from 'vitest';
import { clickPlan } from '@core/audio/performancePlan';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import { TempoMap } from '@core/tempo/tempoMap';
import { recordingBounds, type Match } from '@core/alignment/guide';
import { playbackScore } from '@core/score/playOrder';
import { createRequestBuilder } from '@core/alignment/request';
import { previewAlignment } from '@core/alignment/proposal';
import { applyAnalysis, changeOrder, changeRange, createDraft, keepOnlyRange, reviewProtection, undoOrder, undoSelection } from '@core/alignment/reviewDraft';
import { reviewTimeline } from '@renderer/components/alignment/reviewTimeline';
import { useProjectStore } from '@renderer/store/projectStore';

beforeAll(async () => { await useProjectStore.getState().loadDemoScore(); });

// 八十小节，每节两秒。录音文件在工程开始前两秒起播，文件 82 秒对应工程 80 秒。
function project(): EditableProjectSnapshot {
  const base = useProjectStore.getState().snapshot;
  return { ...base, initialBpm: 120,
    measures: Array.from({ length: 80 }, (_, i) => ({ ...base.measures[0], measureIndex: i,
      startBeat: 4 * i, durationBeats: 4, numerator: 4, denominator: 4 })),
    keyframes: [0, 42, 160, 242, 320].map(beat => ({
      id: 'frame-' + beat, beat, leftBpm: 120, rightBpm: 120
    })),
    externalAudio: { enabled: true, filePath: null, fileName: 'test.wav', sampleRate: 48000, durationSec: 180,
      offsetSec: -2, clipStartSec: -1.5, clipEndSec: 172, gainDb: -3, keepPreZeroAudio: true } };
}

function measures(first: number, count: number, seconds = 2): Match[] {
  return Array.from({ length: count }, (_, i) => ({ start: first + seconds * i, end: first + seconds * (i + 1),
    quality: .9, missing: false, gap: 0 }));
}

it('只演 41–80 可在同一份结果上选择首拍留在工程 80 秒或移到 0 秒，裁剪的录音内容相同', () => {
  const source = project();
  const selected = changeRange(createDraft(source), { from: 40, to: 80, protect: false });
  const only = keepOnlyRange(selected);
  const rows = measures(82, 40);
  const found = applyAnalysis(only, { rows, pins: { 5: 92 } }, { 5: 92 });
  expect(found.snapshot.playOrder?.[0]).toBe(40);
  const preview = (placement: 'keep' | 'zero') =>
    previewAlignment(found.snapshot, found.range, found.results!, {}, { placement });
  const kept = preview('keep');
  expect(kept.problem).toBeUndefined();
  expect(kept.next!.externalAudio).toBe(source.externalAudio);
  expect(kept.next!.holds).toEqual([{ beat: 0, durationSec: 80 }]);
  expect(kept.tempo.beatToTimeSec(0)).toBe(80);
  expect(kept.tempo.beatToTimeSec(20)).toBeCloseTo(90, 8);
  expect(kept.tempo.getScoreEndTimeSec()).toBeCloseTo(160, 8);
  const timeline = reviewTimeline(kept.rows, 0, kept.tempo, kept.next!.externalAudio!.offsetSec);
  expect(timeline.locate(81.9)).toMatchObject({ holding: true, index: 0, beat: 0 });
  expect(timeline.locate(82)).toMatchObject({ holding: false, index: 0, beat: 0 });
  const clicks = clickPlan({ ...kept.next!, countInEnabled: false,
    sound: { ...source.sound, songMode: 'audio' } }, kept.tempo);
  expect(clicks[0].time).toBeCloseTo(80, 8);
  const zero = preview('zero');
  expect(zero.problem).toBeUndefined();
  expect(zero.next!.externalAudio).toMatchObject({ offsetSec: -82, clipStartSec: -81.5, clipEndSec: 92 });
  expect(zero.tempo.beatToTimeSec(0)).toBe(0);
  expect(zero.tempo.getScoreEndTimeSec()).toBeCloseTo(80, 8);
  expect(recordingBounds(zero.next!.externalAudio!)).toEqual(recordingBounds(source.externalAudio!));
  expect(zero.next!.keyframes).toEqual(kept.next!.keyframes);
  expect(preview('keep').next).toEqual(kept.next);
  expect(found.snapshot.holds).toBeUndefined();
  expect(found.results!.rows).toBe(rows);
  expect(undoOrder(found)).toBe(selected);
});

it('只修曲首时不挪录音或后半段，在正片开头等到第一拍，右接缝取原停留开始', () => {
  const source = project();
  source.holds = [{ beat: 160, durationSec: 1, pulses: 4 }];
  const rows = measures(4, 40, 1.95);
  const range = { from: 0, to: 40, protect: false };
  const result = previewAlignment(source, range, { rows, pins: { 40: 82 } }, {}, { placement: 'zero' });
  expect(result.problem).toBeUndefined();
  expect(result.next!.externalAudio).toBe(source.externalAudio);
  expect(result.next!.holds).toEqual([{ beat: 0, durationSec: 2 }, ...source.holds]);
  const before = new TempoMap(source);
  for (const beat of [160, 170, 240.5, 320]) {
    expect(result.tempo.beatToTimeSec(beat)).toBeCloseTo(before.beatToTimeSec(beat), 8);
  }
  expect(result.tempo.beatToTimeSec(160, 'start')).toBeCloseTo(80, 8);
  expect(result.tempo.beatToTimeSec(0)).toBeCloseTo(2, 8);
});

it.each([60, 80])('只修 41 到 %i，固定与前段的交界，保留范围外的关键帧、停留和原录音', to => {
  const source = project();
  source.holds = [{ beat: 48, durationSec: 1 }, { beat: 160, durationSec: .5 }];
  source.keyframes[1].rightBpm = 95;
  source.keyframes[2].leftBpm = 150;
  const prior = new TempoMap(source);
  const start = prior.beatToTimeSec(160) + 2;
  const rows = measures(start, to - 40, to === 80 ? 1.8 : 2);
  const result = previewAlignment(source, { from: 40, to, protect: false }, { rows, pins: { 40: start } }, {});
  expect(result.problem).toBeUndefined();
  expect(result.next!.externalAudio).toBe(source.externalAudio);
  expect(result.next!.holds).toEqual(source.holds);
  for (const beat of [0, 24, 42, 48, 130.5, 159.99, 160, ...(to < 80 ? [240, 300, 320] : [])]) {
    expect(result.tempo.beatToTimeSec(beat)).toBeCloseTo(prior.beatToTimeSec(beat), 7);
  }
});

it('已有开头停留按首拍总时长更新，不重复叠加，选择 0 秒时只移除开头停留', () => {
  const source = project();
  source.holds = [{ beat: 0, durationSec: .7, pulses: 2 }, { beat: 16, durationSec: .15 }];
  const range = { from: 0, to: 80, protect: false };
  const results = { rows: measures(3.25, 80), pins: {} };
  const keep = previewAlignment(source, range, results, {}, { placement: 'keep' });
  expect(keep.next?.holds).toEqual([{ beat: 0, durationSec: 1.25, pulses: 2 }, source.holds[1]]);
  expect(previewAlignment(keep.next!, range, results, {}, { placement: 'keep' }).next?.holds).toEqual(keep.next!.holds);
  const zero = previewAlignment(source, range, results, {}, { placement: 'zero' });
  expect(zero.next?.holds).toEqual([source.holds[1]]);
  expect(zero.next?.externalAudio?.offsetSec).toBe(-3.25);
  expect(source.holds[0].durationSec).toBe(.7);
});

it('录音不动时首拍不能落在工程负时间，给出恢复办法，不写入错误位置', () => {
  const source = project();
  const range = { from: 0, to: 80, protect: false };
  const results = { rows: measures(1, 80), pins: {} };
  const blocked = previewAlignment(source, range, results, {}, { placement: 'keep' });
  expect(blocked.next).toBeUndefined();
  expect(blocked.problem).toMatch(/0 秒前.*1\.000.*首拍对齐/);
  expect(previewAlignment(source, range, results, {}, { placement: 'zero' }).next?.externalAudio?.offsetSec).toBe(-1);
  expect(source.externalAudio?.offsetSec).toBe(-2);
});

it('时间保护单独选择，不因载入工程有速度变化或停留就自动锁住时刻', () => {
  const source = project();
  source.holds = [{ beat: 0, durationSec: 1 }];
  const draft = createDraft(source);
  expect(draft.range.protect).toBe(false);
  expect(draft.placement).toBe('keep');
  const only = keepOnlyRange(changeRange(draft, { from: 40, to: 80, protect: true }));
  expect(only.placement).toBe('keep');
  expect(only.range.protect).toBe(false);
  const fixed = previewAlignment(source, { ...draft.range, protect: true },
    { rows: measures(3, 80), pins: { 0: 3 } }, {}, { placement: 'zero' });
  expect(fixed.next!.externalAudio).toBe(source.externalAudio);
  expect(fixed.tempo.beatToTimeSec(0)).toBe(1);
});

it.each(['repeat', 'skip'] as const)('局部修正后%s再分析，右侧已调好的段落仍在原时刻', mode => {
  const source = project();
  source.holds = [{ beat: 240, durationSec: .75 }];
  const local = changeRange(createDraft(source), { from: 40, to: 60, protect: false });
  const edited = changeOrder(local, 45, 47, mode);
  const protection = reviewProtection(edited);
  expect(protection?.end).toBe(120);
  const count = edited.range.to - 40;
  const rows = measures(82, count, 40 / count);
  const result = previewAlignment(edited.snapshot, edited.range, {
    rows, protection, pins: { 40: 82, [edited.range.to]: 122 }
  }, {});
  expect(result.problem).toBeUndefined();
  const seam = edited.range.to * 4;
  expect(result.tempo.beatToTimeSec(seam, 'start')).toBeCloseTo(120, 8);
  expect(result.tempo.beatToTimeSec(seam)).toBeCloseTo(120.75, 8);
  expect(result.tempo.getScoreEndTimeSec()).toBeCloseTo(160.75, 8);
  // 从同一条接缝前后多次调整，开关保护也不能把临时裁切点认作原有关键帧。
  const locked = changeRange(edited, { ...edited.range, protect: true });
  const again = changeOrder(locked, 41, 42, 'skip');
  expect(reviewProtection(again)?.end).toBe(120);
  expect(reviewProtection(again)?.at(seam - 2)).toBe(121.75);
  expect(reviewProtection(again)?.at(41 * 4)).toBeUndefined();
  expect(undoOrder(again)).toBe(locked);
});

it('仅演选段默认保留录音，可一步恢复首尾及原选区，保留此前独立的顺序调整', () => {
  const source = project();
  source.externalAudio!.offsetSec = 0;
  const original = createDraft(source);
  expect(original.placement).toBe('zero');
  const local = changeRange(changeOrder(original, 50, 51, 'repeat'), { from: 40, to: 61, protect: true });
  const only = keepOnlyRange(local);
  expect(only.placement).toBe('keep');
  expect(only.visits).toHaveLength(21);
  expect(reviewProtection(only)).toBeUndefined();
  const restored = undoSelection({ ...only, placement: 'zero' });
  expect(restored).toBe(local);
  expect(undoSelection(changeOrder(only, 0, 2, 'repeat')).visits).toHaveLength(23);
});

it('只演所选后重新锁定，使用裁去首尾前的真实时刻，原来的拍内点也受保护', () => {
  const { snapshot, scoreBundle } = useProjectStore.getState();
  const source = { ...project(), measures: snapshot.measures, keyframes: [0, 10, 16, 36].map(beat =>
    ({ id: 'k' + beat, beat, leftBpm: 120, rightBpm: 120 })), holds: [{ beat: 4, durationSec: 1 }] };
  const selected = changeRange(createDraft(source), { from: 2, to: 7, protect: false });
  const only = keepOnlyRange(selected);
  const locked = changeRange(only, { ...only.range, protect: true });
  const protection = reviewProtection(locked);
  const score = playbackScore(scoreBundle!, locked.snapshot.playOrder);
  const buildRequest = createRequestBuilder(score, new TempoMap(locked.snapshot));
  const request = buildRequest(locked.snapshot.externalAudio, locked.range, {}, undefined, protection);
  expect(request.pins).toEqual({ 0: 7, 2: 11, 5: 17 });
  const rows = measures(7, 5);
  rows[1].start += .2;
  const result = previewAlignment(locked.snapshot, locked.range, { rows, pins: request.pins, protection }, {});
  expect(result.problem).toBeUndefined();
  expect(result.tempo.beatToTimeSec(0)).toBeCloseTo(5, 8);
  expect(result.tempo.beatToTimeSec(2)).toBeCloseTo(6, 8);
  expect(result.tempo.beatToTimeSec(8)).toBeCloseTo(9, 8);
  expect(result.tempo.getScoreEndTimeSec()).toBeCloseTo(15, 8);
  expect(result.next!.externalAudio).toBe(source.externalAudio);
  const local = changeRange(only, { from: 1, to: 4, protect: false });
  const saved = reviewProtection(local);
  const sub = buildRequest(only.snapshot.externalAudio, local.range, {}, undefined, saved);
  expect(sub.pins).toEqual({ 0: 9, 3: 15 });
  const inner = previewAlignment(local.snapshot, local.range, { rows: measures(9, 3), pins: { 1: 9, 4: 15 }, protection: saved }, {});
  expect(inner.tempo.beatToTimeSec(0)).toBeCloseTo(5, 8);
  expect(inner.tempo.getScoreEndTimeSec()).toBeCloseTo(15, 8);
  expect(only.snapshot.holds).toBeUndefined();
});

it('截取后再局部修到结尾，跳过漏奏时保留曲首位置，曲尾仍由录音决定', () => {
  const only = keepOnlyRange(changeRange(createDraft(project()), { from: 40, to: 60, protect: false }));
  const local = changeRange(only, { from: 2, to: 20, protect: false });
  const protection = reviewProtection(local);
  expect(protection?.end).toBeUndefined();
  const rows = measures(86, 17, 2.2);
  rows.splice(3, 0, { ...rows[3], missing: true, end: rows[3].start });
  const analyzed = applyAnalysis(local, { rows, protection, pins: { 2: 86 } }, {});
  const shorter = changeOrder(analyzed, 5, 6, 'skip');
  const fit = previewAlignment(shorter.snapshot, shorter.range, shorter.results!, {});
  expect(fit.problem).toBeUndefined();
  expect(fit.tempo.beatToTimeSec(0)).toBeCloseTo(80, 8);
  expect(fit.tempo.beatToTimeSec(8)).toBeCloseTo(84, 8);
  expect(fit.tempo.getScoreEndTimeSec()).toBeCloseTo(84 + 17 * 2.2, 8);
});

it('原有开头停留和选段起点的停留在裁去前段后都只计入一次', () => {
  const source = project();
  source.holds = [{ beat: 0, durationSec: 4 }, { beat: 160, durationSec: 2, pulses: 2 }];
  const only = keepOnlyRange(changeRange(createDraft(source), { from: 40, to: 80, protect: false }));
  const draft = changeRange(only, { ...only.range, protect: true });
  const protection = reviewProtection(draft);
  const tempo = new TempoMap(draft.snapshot);
  expect(protection?.startTime(tempo, 0)).toBeCloseTo(86, 8);
  const fit = previewAlignment(draft.snapshot, draft.range, { rows: measures(88, 40), pins: {}, protection }, {});
  expect(fit.problem).toBeUndefined();
  expect(fit.next!.holds).toEqual([{ beat: 0, durationSec: 86, pulses: 2 }]);
  expect(fit.tempo.getScoreEndTimeSec()).toBeCloseTo(166, 8);
});
