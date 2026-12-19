import { describe, expect, it, vi } from 'vitest';
import { TempoMapEngine } from '@core/tempo/tempoMap';
import { buildVisibleTimelineGrid } from '@core/timeline/magneticSnap';

const meter = (denominator: number, durationBeats = 12 / denominator) => ({
  measureIndex: 0, originalBarNumber: 1, startBeat: 0, durationBeats,
  numerator: 3, denominator, isPickup: durationBeats < 12 / denominator
});

describe('谱面、节拍器和网格共用拍点', () => {
  it('按基线编辑只复制要改的内容，拆曲线、对轨和变拍不修改已有时间图', () => {
    const base = new TempoMapEngine({
      measures: [meter(4), meter(4), meter(4)],
      keyframes: [
        { id: 'a', beat: 0, rightBpm: 90, curveToNext: { preset: 'easeIn' } },
        { id: 'b', beat: 6, leftBpm: 165, rightBpm: 130 }
      ]
    });
    const frames = structuredClone(base.getKeyframes());
    const end = base.getScoreEndTimeSec();
    const draft = base.forEditing();
    expect(draft.measureAt(0)).toBe(base.measureAt(0));
    const target = base.beatToTimeSec(3) + 0.02;
    draft.alignBarline(1, target, { left: 'point', right: 'point' });
    expect(draft.beatToTimeSec(3)).toBeCloseTo(target, 8);
    expect(draft.beatToTimeSec(6)).toBeCloseTo(base.beatToTimeSec(6), 8);
    draft.applyTimeSignatureOverride(0, 2, 4);
    expect(base.getKeyframes()).toEqual(frames);
    expect(base.getTotalBeats()).toBe(9);
    expect(base.measureAt(0)?.durationBeats).toBe(3);
    expect(base.getScoreEndTimeSec()).toBe(end);
  });

  it.each([1, 2, 4, 8, 16])('3/%i 的两小节预备拍与正谱等长等分', den => {
    const engine = new TempoMapEngine({ measures: [meter(den)], keyframes: [] });
    const step = 2 / den;
    const start = engine.computeCountInWindow(2).preStartSec;
    for (let i = 0; i < 9; ++i) {
      const position = engine.positionAtTime(start + (i + 0.1) * step, 2);
      expect(position?.pulseIndex).toBe(i % 3);
      expect(position?.inCountIn).toBe(i < 6);
    }
  });

  it('弱起不挤入整小节的拍数，边界归后一小节，尾音停在最后一拍', () => {
    const engine = new TempoMapEngine({ measures: [meter(4, 1), meter(8)], keyframes: [] });
    const grid = buildVisibleTimelineGrid({ engine, viewStartSec: 0, viewEndSec: 2, pxPerSec: 100 });
    expect(grid.beatTicks.map(t => t.beat)).toEqual([1.5, 2]);
    expect(engine.positionAtTime(0.45)?.pulseIndex).toBe(0);
    expect(engine.positionAtTime(0.5)?.measure.measureIndex).toBe(1);
    expect(engine.positionAtTime(99)?.pulseIndex).toBe(2);
  });

  it('长谱只换算视口附近的小节与拍点', () => {
    const engine = new TempoMapEngine({ measures: Array.from({ length: 500 }, () => meter(4)), keyframes: [] });
    const lookup = vi.spyOn(engine, 'beatToTimeSec');
    const grid = buildVisibleTimelineGrid({ engine, viewStartSec: 320, viewEndSec: 323.5, pxPerSec: 315 });
    expect(grid.barlines.map(b => b.timeSec)).toEqual([319.5, 321, 322.5, 324]);
    expect(lookup.mock.calls.length).toBeLessThan(30);
  });
});
