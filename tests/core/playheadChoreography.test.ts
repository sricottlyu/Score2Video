import { describe, expect, it } from 'vitest';
import {
  clampAnchorRatio,
  computePlayheadViewport,
  computeScoreVerticalBandLayout
} from '@core/spatial/playheadChoreography';

describe('computePlayheadViewport 三段式滚谱游标状态机', () => {
  it('钳位驻留比例在 [0.10, 0.50] 区间', () => {
    expect(clampAnchorRatio(0.02)).toBe(0.10);
    expect(clampAnchorRatio(0.85)).toBe(0.50);
    expect(clampAnchorRatio(0.25)).toBe(0.25);
  });

  it('超短曲谱（总宽不超过视口宽）自动退化为谱面静止、游标移动', () => {
    const frame = computePlayheadViewport({
      scoreX: 320,
      startScoreX: 40,
      endScoreX: 780,
      totalScoreWidth: 800,
      viewportWidth: 1000,
      anchorRatio: 0.25,
      musicTimeSec: 1.5,
      scoreEndTimeSec: 4.0
    });
    expect(frame.phase).toBe('shortScore');
    expect(frame.scrollX).toBe(0);
    expect(frame.cursorX).toBe(320);
  });

  it('标准长谱在预备拍、起步、巡航、收尾与尾奏阶段坐标与速度连续过渡', () => {
    const base = {
      startScoreX: 60,
      endScoreX: 4920,
      totalScoreWidth: 5000,
      viewportWidth: 1000,
      anchorRatio: 0.25,
      scoreEndTimeSec: 30
    };

    // 预备拍阶段：谱面静止贴左，游标停在第 1 小节第 1 拍
    const preRoll = computePlayheadViewport({ ...base, scoreX: 60, musicTimeSec: -1.5 });
    expect(preRoll.phase).toBe('preRoll');
    expect(preRoll.scrollX).toBe(0);
    expect(preRoll.cursorX).toBe(60);

    // 起步阶段：游标右移
    const launch = computePlayheadViewport({ ...base, scoreX: 150, musicTimeSec: 1.0 });
    expect(launch.phase).toBe('launch');
    expect(launch.scrollX).toBe(0);
    expect(launch.cursorX).toBe(150);

    // 起步 -> 巡航交界处 (scoreX = 250) 连续无跳变
    const boundary1 = computePlayheadViewport({ ...base, scoreX: 250, musicTimeSec: 2.0 });
    expect(boundary1.scrollX).toBe(0);
    expect(boundary1.cursorX).toBe(250);

    // 巡航阶段：游标锁死在 25% (250px)，谱面向左平移
    const cruise = computePlayheadViewport({ ...base, scoreX: 1250, musicTimeSec: 8.0 });
    expect(cruise.phase).toBe('cruise');
    expect(cruise.scrollX).toBe(1000);
    expect(cruise.cursorX).toBe(250);

    // 巡航 -> 收尾交界处 (scoreX = 5000 - 750 = 4250) 连续无跳变
    const boundary2 = computePlayheadViewport({ ...base, scoreX: 4250, musicTimeSec: 25.0 });
    expect(boundary2.scrollX).toBe(4000);
    expect(boundary2.cursorX).toBe(250);

    // 收尾阶段：谱面右边缘贴齐视口停住，游标继续走完末尾
    const landing = computePlayheadViewport({ ...base, scoreX: 4800, musicTimeSec: 29.0 });
    expect(landing.phase).toBe('landing');
    expect(landing.scrollX).toBe(4000);
    expect(landing.cursorX).toBe(800);

    // 尾奏阶段：谱面保持停在最右端
    const postRoll = computePlayheadViewport({ ...base, scoreX: 4920, musicTimeSec: 32.0 });
    expect(postRoll.phase).toBe('postRoll');
    expect(postRoll.scrollX).toBe(4000);
    expect(postRoll.cursorX).toBe(920);
  });

  it('computeScoreVerticalBandLayout 在单轨矮谱下紧凑包裹谱面，多轨高谱下等比缩放覆盖全轨', () => {
    // 1. 单轨矮谱：无需缩小时不产生多余遮挡，仅贴合谱面有效纵高与上下小边距
    const singleTrack = computeScoreVerticalBandLayout({
      rawScoreHeight: 228,
      bandTopUnscaled: 40,
      bandBottomUnscaled: 188,
      viewportHeight: 780
    });
    expect(singleTrack.fitScale).toBe(1);
    expect(singleTrack.stripHeight).toBe(164);
    expect(singleTrack.stripTop).toBeGreaterThan(0);
    expect(singleTrack.stripBottom).toBeLessThan(780);

    // 2. 多轨高谱（如 6 轨总谱）：自动等比缩小并保障完整包裹所有轨道不裁切
    const multiTrack = computeScoreVerticalBandLayout({
      rawScoreHeight: 1480,
      bandTopUnscaled: 40,
      bandBottomUnscaled: 1440,
      viewportHeight: 780
    });
    expect(multiTrack.fitScale).toBeLessThan(1);
    expect(multiTrack.stripTop).toBeGreaterThanOrEqual(0);
    expect(multiTrack.stripBottom).toBeLessThanOrEqual(780);
    expect(multiTrack.stripHeight).toBeGreaterThan(700);
  });
});
