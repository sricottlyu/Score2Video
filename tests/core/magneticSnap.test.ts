import { describe, expect, it } from 'vitest';
import { TempoMapEngine, type MeasureTimingInfo } from '@core/tempo/tempoMap';
import {
  buildVisibleTimelineGrid,
  snapTimelineTime,
  timeToTimelineX,
  timelineXToTime,
  zoomTimelineAroundX
} from '@core/timeline/magneticSnap';

function makeMeasures(count: number, numerator = 4, denominator = 4): MeasureTimingInfo[] {
  const dur = numerator * (4 / denominator);
  return Array.from({ length: count }, (_, idx) => ({
    measureIndex: idx,
    originalBarNumber: idx + 1,
    startBeat: idx * dur,
    durationBeats: dur,
    numerator,
    denominator,
    isPickup: false
  }));
}

describe('magneticSnap 时间轴缩放与拍/小节磁力吸附', () => {
  it('吸附保留小节线的精确时刻，调速时不会把毫秒舍入误差放大', () => {
    const engine = new TempoMapEngine({
      measures: makeMeasures(2), keyframes: [{ id: 'a', beat: 0, rightBpm: 487 }]
    });
    const grid = buildVisibleTimelineGrid({
      engine, viewStartSec: 0, viewEndSec: 1, pxPerSec: 500
    });
    const snap = snapTimelineTime({
      rawTimeSec: 0.493, pxPerSec: 500, snapEnabled: true,
      barlines: grid.barlines, beatTicks: grid.beatTicks
    });
    expect(snap.snappedKind).toBe('barline');
    expect(engine.timeSecToBeat(snap.timeSec)).toBeCloseTo(4, 10);
  });

  it('以鼠标指针横坐标为中心缩放后，指针正下方对应的时间戳恒定不变', () => {
    const cursorX = 360;
    const viewStartSec = -1.5;
    const pxPerSec = 100;
    const timeUnderCursorBefore = timelineXToTime(cursorX, viewStartSec, pxPerSec);

    const zoomed = zoomTimelineAroundX({
      cursorX,
      viewportWidth: 1000,
      viewStartSec,
      pxPerSec,
      nextPxPerSec: 320,
      minTimeSec: -3,
      maxTimeSec: 60
    });

    const timeUnderCursorAfter = timelineXToTime(cursorX, zoomed.viewStartSec, zoomed.pxPerSec);
    expect(zoomed.pxPerSec).toBe(320);
    expect(timeUnderCursorAfter).toBeCloseTo(timeUnderCursorBefore, 6);
    expect(timeToTimelineX(timeUnderCursorBefore, zoomed.viewStartSec, zoomed.pxPerSec)).toBeCloseTo(cursorX, 4);
  });

  it('正确生成含变拍号与关键帧的刻度网格，并按 Alt 键开关磁吸与优先吸附零点/小节线', () => {
    const measures = makeMeasures(3); // 120 BPM 下，第 1 小节 4/4 (0..2s)
    const engine = new TempoMapEngine({
      measures,
      keyframes: []
    });
    engine.applyTimeSignatureOverride(1, 3, 4); // 第 2 小节起改为 3/4 拍（每小节 1.5s），随后钉上第 3 小节关键帧
    engine.insertKeyframe(engine.getBarStartBeat(2));

    const grid = buildVisibleTimelineGrid({
      engine,
      viewStartSec: -1,
      viewEndSec: 8,
      pxPerSec: 120
    });

    expect(grid.barlines.map((b) => b.measureIndex)).toEqual([0, 1, 2, 3]);
    expect(grid.barlines[1].showTimeSignature).toBe(true);
    expect(grid.barlines[1].numerator).toBe(3);
    expect(grid.barlines[2].hasKeyframe).toBe(true);
    // 第 1 小节有 3 个拍内副刻度（beat 2/3/4），第 2 小节有 2 个拍内副刻度（beat 2/3）
    expect(grid.beatTicks.length).toBe(3 + 2 + 2);

    // 接近小节线 2.000s（误差 4px < 10px）时吸附到 2.000s
    const snappedBar = snapTimelineTime({
      rawTimeSec: 2.03,
      pxPerSec: 120,
      snapEnabled: true,
      barlines: grid.barlines,
      beatTicks: grid.beatTicks
    });
    expect(snappedBar.snappedKind).toBe('barline');
    expect(snappedBar.timeSec).toBe(2);

    // 接近 0 秒起点时优先吸附至 0.000s
    const snappedZero = snapTimelineTime({
      rawTimeSec: -0.04,
      pxPerSec: 120,
      snapEnabled: true,
      barlines: grid.barlines,
      beatTicks: grid.beatTicks
    });
    expect(snappedZero.snappedKind).toBe('zero');
    expect(snappedZero.timeSec).toBe(0);

    // 按住 Alt 键或关闭磁吸时保留精确 1ms 自由数值
    const freeResult = snapTimelineTime({
      rawTimeSec: 2.0314,
      pxPerSec: 120,
      snapEnabled: true,
      altPressed: true,
      barlines: grid.barlines,
      beatTicks: grid.beatTicks
    });
    expect(freeResult.snappedKind).toBeNull();
    expect(freeResult.timeSec).toBe(2.031);
  });
});
