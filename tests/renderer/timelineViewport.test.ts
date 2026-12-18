import { beforeEach, describe, expect, it } from 'vitest';
import { useProjectStore } from '@renderer/store/projectStore';
import { tempoAxis } from '@renderer/components/tempoLane';
import { timeToTimelineX } from '@core/timeline/magneticSnap';

const get = useProjectStore.getState;
const beat = 720;
const xAt = (sec: number) => timeToTimelineX(sec, get().timelineViewStartSec, get().timelinePxPerSec);
const frameX = () => xAt(get().tempoEngine.beatToTimeSec(beat));

describe('时间轴跟随编辑目标', () => {
  beforeEach(() => {
    // 模拟长谱末段，前段只改几拍每分钟就能让节点移出整个视口。
    const tex = '\\tempo 120 . ' + Array(234).fill('0.6.1').join(' | ');
    get().loadScoreBytes(new TextEncoder().encode(tex), 'long.gp');
    expect(get().loadError).toBeNull();
    get().insertKeyframe(beat);
    useProjectStore.setState({ timelineWidthPx: 1000 });
    get().setTimelineViewport(356.25, 160);
    expect(frameX()).toBeCloseTo(600);
  });

  it.each(['point', 'span'] as const)('左侧 %s 多次拖动和撤销重做后仍在同一横坐标', edit => {
    const id = get().selectedKeyframeId!;
    get().beginInteractiveEdit();
    for (const bpm of [116.8, 200, 10, 500, 120, 142]) {
      get().editSpeed(id, 'left', edit, bpm, false);
      expect(frameX()).toBeCloseTo(600, 7);
    }
    get().commitInteractiveEdit();
    expect(get().snapshot.keyframes[1].leftBpm).toBe(142);
    get().undo();
    expect(get().snapshot.keyframes[1].leftBpm).toBe(120);
    expect(frameX()).toBeCloseTo(600, 7);
    get().redo();
    expect(frameX()).toBeCloseTo(600, 7);
  });

  it('拖动跨过自动刻度的十位边界，节点纵坐标仍跟随鼠标', () => {
    const axis = tempoAxis(get().snapshot.keyframes, 38, 130);
    const startY = axis.yAt(120);
    for (const dy of [8, 16, -20, 12]) {
      const bpm = 120 - axis.perPixel * dy;
      get().editSpeed(get().selectedKeyframeId!, 'left', 'point', bpm);
      const next = tempoAxis(get().snapshot.keyframes, 38, 130, axis);
      expect(next.yAt(bpm)).toBeCloseTo(startY + dy, 7);
    }
  });

  it('取消恢复原视图，输入速度和调整前段曲线同样锁定选中帧', () => {
    const id = get().selectedKeyframeId!;
    get().setSelectedKeyframeId(id, 'left');
    get().beginInteractiveEdit();
    get().editSpeed(id, 'left', 'span', 80, false);
    expect(frameX()).toBeCloseTo(600);
    get().cancelInteractiveEdit();
    expect(get().timelineViewStartSec).toBe(356.25);
    get().editSpeed(id, 'left', 'point', 80);
    expect(frameX()).toBeCloseTo(600);
    get().updateKeyframeTransition(get().snapshot.keyframes[0].id, 'easeIn');
    expect(frameX()).toBeCloseTo(600);
  });

  it('改右侧不动前段，对轨时小节线可以跟鼠标左右移', () => {
    get().editSpeed(get().selectedKeyframeId!, 'right', 'span', 100);
    expect(frameX()).toBeCloseTo(600);
    get().alignBarline(180, 359.5, { left: 'span', right: 'keep' });
    expect(frameX()).toBeCloseTo(520);
  });

  it('靠近谱头加速时允许短暂留白，选中帧已经离屏时不拖走当前视野', () => {
    get().insertKeyframe(4);
    const id = get().selectedKeyframeId!;
    get().setTimelineViewport(-2, 200);
    get().editSpeed(id, 'left', 'span', 480);
    expect(xAt(get().tempoEngine.beatToTimeSec(4))).toBeCloseTo(800);
    get().setTimelineViewport(180, 200);
    get().editSpeed(id, 'left', 'span', 60);
    expect(get().timelineViewStartSec).toBe(180);
  });

  it('谱面跳转将离屏游标带到中间，屏内跳转与普通时间轴操作保留视野', () => {
    const seek = (t: number) => get().seekToTimeSec(t, { fromScoreViewport: true });
    seek(64.238);
    expect(xAt(get().currentTimeSec)).toBeCloseTo(500);
    expect(get().timelinePxPerSec).toBe(160);
    seek(65.238);
    expect(xAt(get().currentTimeSec)).toBeCloseTo(660);
    const start = get().timelineViewStartSec;
    get().seekToTimeSec(400);
    expect(get().timelineViewStartSec).toBe(start);
    seek(400);
    expect(xAt(400)).toBeCloseTo(500);
    seek(0);
    expect(xAt(0)).toBeGreaterThan(0);
    expect(xAt(0)).toBeLessThanOrEqual(500);
  });
});
