import { beforeEach, describe, expect, it } from 'vitest';
import { useProjectStore } from '@renderer/store/projectStore';
import { segmentBpmLabels, tempoAxis } from '@renderer/components/tempoLane';
import { alignmentAt, speedEditFor } from '@renderer/store/tempoSelection';
import { timeToTimelineX } from '@core/timeline/magneticSnap';

const get = useProjectStore.getState;
const beat = 720;
const xAt = (sec: number) => timeToTimelineX(sec, get().timelineViewStartSec, get().timelinePxPerSec);
const frameX = () => xAt(get().tempoEngine.beatToTimeSec(beat));
const cursorBeat = () => get().tempoEngine.timeSecToBeat(get().currentTimeSec);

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
    get().seekToTimeSec(360);
    get().beginInteractiveEdit();
    for (const bpm of [116.8, 200, 10, 500, 120, 142]) {
      get().editSpeed(id, 'left', edit, bpm, false);
      expect(frameX()).toBeCloseTo(600, 7);
      expect(cursorBeat()).toBeCloseTo(beat, 8);
      expect(xAt(get().currentTimeSec)).toBeCloseTo(600, 7);
    }
    get().commitInteractiveEdit();
    expect(get().snapshot.keyframes[1].leftBpm).toBe(142);
    expect(cursorBeat()).toBeCloseTo(beat, 8);
    get().undo();
    expect(get().currentTimeSec).toBeCloseTo(360, 8);
    expect(get().snapshot.keyframes[1].leftBpm).toBe(120);
    expect(frameX()).toBeCloseTo(600, 7);
    get().redo();
    expect(cursorBeat()).toBeCloseTo(beat, 8);
    expect(frameX()).toBeCloseTo(600, 7);
  });

  it('调速和改曲线保留任意小数拍，撤销按当前浏览的拍点换算', () => {
    const id = get().selectedKeyframeId!;
    get().seekToTimeSec(64.238);
    const original = cursorBeat();
    get().setInitialBpm(180);
    expect(get().currentTimeSec).toBeCloseTo(original / 3, 9);
    get().editSpeed(id, 'left', 'point', 55);
    expect(cursorBeat()).toBeCloseTo(original, 8);
    get().updateKeyframeTransition(get().snapshot.keyframes[0].id, 'easeBoth');
    expect(cursorBeat()).toBeCloseTo(original, 8);
    get().seekToTimeSec(15);
    const moved = cursorBeat();
    get().undo();
    expect(cursorBeat()).toBeCloseTo(moved, 8);
    get().redo();
    expect(get().currentTimeSec).toBeCloseTo(15, 8);
  });

  it('移动位置时保留游标谱面拍点，远距离修改、撤销、重做时关键帧始终可见', () => {
    const id = get().selectedKeyframeId!;
    get().editSpeed(id, 'right', 'span', 80);
    get().seekToTimeSec(340.25);
    const visible = () => {
      const frame = get().snapshot.keyframes.find(k => k.id === id)!;
      const x = xAt(get().tempoEngine.beatToTimeSec(frame.beat));
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(get().timelineWidthPx);
      expect(cursorBeat()).toBeCloseTo(680.5, 8);
    };
    get().moveKeyframe(id, 400.69);
    expect(get().snapshot.keyframes[1].beat).toBeCloseTo(400.69, 8);
    visible();
    get().undo();
    visible();
    get().redo();
    visible();
  });

  it('取消拖动还原拍点和秒数，改速前后曲尾仍在曲尾', () => {
    const id = get().selectedKeyframeId!;
    get().seekToTimeSec(get().scoreEndTimeSec);
    const original = get().currentTimeSec;
    get().beginInteractiveEdit();
    get().editSpeed(id, 'right', 'span', 60, false);
    expect(get().currentTimeSec).toBeCloseTo(get().scoreEndTimeSec, 8);
    get().cancelInteractiveEdit();
    expect(get().currentTimeSec).toBe(original);
    expect(get().scoreEndTimeSec).toBe(original);
  });

  it('切换固定侧复用计时，单侧调整首速同步预备拍，拖动和切换均可单步撤销', () => {
    const [a, b] = get().snapshot.keyframes;
    get().editSpeed(b.id, 'left', 'point', 175);
    get().setSelectedKeyframeId(b.id, 'left');
    const before = get();
    get().setCurveLock(a.id, 'right');
    const locked = get();
    expect(locked.tempoEngine.sharesTimingWith(before.tempoEngine)).toBe(true);
    expect(before.snapshot.keyframes[0].curveToNext?.fixed).toBeUndefined();
    expect(locked.snapshot.keyframes[0].curveToNext?.fixed).toBe('right');
    get().undo();
    expect(get().snapshot).toBe(before.snapshot);
    get().redo();
    expect(get().snapshot).toBe(locked.snapshot);
    get().seekToTimeSec(-1);
    const initialBeat = cursorBeat();
    const cp = { x1: 1 / 3, y1: 0.6, x2: 2 / 3, y2: 2 / 3 };
    get().beginInteractiveEdit();
    get().updateKeyframeTransition(a.id, 'customBezier', cp, false);
    expect(get().snapshot.initialBpm).not.toBe(120);
    expect(get().snapshot.initialBpm).toBe(get().tempoEngine.bpmAtBeat(0));
    expect(get().snapshot.keyframes[1].leftBpm).toBe(175);
    expect(get().scoreEndTimeSec).toBeCloseTo(before.scoreEndTimeSec, 9);
    expect(cursorBeat()).toBeCloseTo(initialBeat, 9);
    get().cancelInteractiveEdit();
    expect(get().snapshot).toBe(locked.snapshot);
    get().beginInteractiveEdit();
    for (const y1 of [0.35, 0.4, 0.6]) {
      get().updateKeyframeTransition(a.id, 'customBezier', { ...cp, y1 }, false);
    }
    get().commitInteractiveEdit();
    const edited = get().snapshot;
    expect(edited.keyframes[0].curveToNext?.custom).toEqual(cp);
    get().undo();
    expect(get().snapshot).toBe(locked.snapshot);
    get().redo();
    expect(get().snapshot).toBe(edited);
  });

  it('预备拍跟开头速度一起换算，播放中的时钟保持连续', () => {
    get().seekToTimeSec(-1.5);
    get().setInitialBpm(240);
    expect(get().currentTimeSec).toBeCloseTo(-0.75);
    get().seekToTimeSec(42);
    useProjectStore.setState({ isPlaying: true });
    get().setInitialBpm(60);
    expect(get().currentTimeSec).toBe(42);
    expect(get().isPlaying).toBe(true);
  });

  it('先定位再用 W 把小节线拖到游标，秒数和横坐标不动，切回 V 撤销重做仍按秒定位', () => {
    get().seekToTimeSec(359);
    get().setActiveTool('barline');
    expect(cursorBeat()).toBeCloseTo(718);
    get().beginInteractiveEdit();
    get().alignBarline(180, 359, { left: 'span', right: 'keep' }, false);
    expect(get().currentTimeSec).toBe(359);
    expect(cursorBeat()).toBeCloseTo(beat, 8);
    expect(xAt(get().currentTimeSec)).toBeCloseTo(440);
    expect(frameX()).toBeCloseTo(440);
    get().commitInteractiveEdit();
    get().setActiveTool('pointer');
    get().seekToTimeSec(358.123);
    get().undo();
    expect(get().currentTimeSec).toBe(358.123);
    expect(frameX()).toBeCloseTo(600);
    get().redo();
    expect(get().currentTimeSec).toBe(358.123);
    expect(frameX()).toBeCloseTo(440);
  });

  it('W 中取消恢复原图，修改起速和删点也保留秒数，V 中的调速撤销保留拍点', () => {
    get().seekToTimeSec(359.125);
    const original = get().tempoEngine;
    get().setActiveTool('barline');
    get().beginInteractiveEdit();
    get().alignBarline(180, 358.5, { left: 'span', right: 'keep' }, false);
    get().cancelInteractiveEdit();
    expect(get().tempoEngine).toBe(original);
    expect(get().currentTimeSec).toBe(359.125);
    get().setInitialBpm(125);
    expect(get().currentTimeSec).toBe(359.125);
    get().deleteKeyframe(get().snapshot.keyframes[1].id);
    expect(get().currentTimeSec).toBe(359.125);
    get().setActiveTool('pointer');
    get().setInitialBpm(130);
    const at = cursorBeat();
    get().setActiveTool('barline');
    get().undo();
    expect(cursorBeat()).toBeCloseTo(at, 8);
  });

  it('M186 拖回原像素时精确还原 138 BPM，不产生多余历史，仍可接着拖', () => {
    get().setInitialBpm(138);
    get().editSpeed(get().selectedKeyframeId!, 'right', 'span', 138);
    get().insertKeyframe(740);
    get().setActiveTool('barline');
    const start = get().tempoEngine.beatToTimeSec(740);
    const options = { left: 'span', right: 'point' } as const;
    get().seekToTimeSec(start + 0.12);
    const before = get().snapshot;
    get().beginInteractiveEdit();
    for (const dx of [43, 0, -15, 0]) {
      const target = start + dx / 315;
      get().alignBarline(185, target, options, false);
      if (!dx) {
        expect(get().snapshot.keyframes[2].rightBpm).toBe(138);
        expect(get().snapshot).toBe(before);
      }
      expect(get().tempoEngine.beatToTimeSec(740)).toBeCloseTo(target, 9);
      expect(get().currentTimeSec).toBe(start + 0.12);
    }
    get().commitInteractiveEdit();
    get().undo();
    expect(get().snapshot.keyframes).toHaveLength(3);
  });

  it('精确输入框确认原毫秒值不改变对轨，改动一毫秒时保留游标绝对时间', () => {
    get().setInitialBpm(138);
    const old = get().snapshot;
    const time = get().tempoEngine.beatToTimeSec(beat);
    const ms = Number(time.toFixed(3));
    const options = { left: 'point', right: 'point' } as const;
    get().seekToTimeSec(time - 0.12);
    get().alignBarline(180, ms, options);
    expect(get().snapshot).toBe(old);
    get().alignBarline(180, ms + 0.001, options);
    expect(get().tempoEngine.beatToTimeSec(beat)).toBeCloseTo(ms + 0.001, 9);
    expect(get().currentTimeSec).toBe(time - 0.12);
  });

  it('拖动无关键帧的小节线回原位，不残留临时关键帧，也不破坏重做', () => {
    get().insertKeyframe(400);
    get().undo();
    const before = get().snapshot;
    get().beginInteractiveEdit();
    for (const t of [200.5, 200]) get().alignBarline(100, t, { left: 'span', right: 'span' }, false);
    get().commitInteractiveEdit();
    expect(get().snapshot).toBe(before);
    expect(get().canRedo).toBe(true);
  });

  it('匀速默认段操作，W 两侧各自判断，手选只留在同一目标上', () => {
    const id = get().selectedKeyframeId!;
    expect(get().speedEdit).toBe('span');
    expect(get().alignment).toEqual({ left: 'span', right: 'span' });
    get().setSpeedEdit('point');
    get().setAlignment({ left: 'point', right: 'keep' });
    get().setSelectedKeyframeId(id, 'right');
    expect(get().speedEdit).toBe('point');
    expect(get().alignment.right).toBe('keep');
    get().setSelectedKeyframeId(id, 'left');
    expect(get().speedEdit).toBe('span');
    expect(get().alignment.right).toBe('keep');
    get().insertKeyframe(740);
    expect(get().alignment).toEqual({ left: 'span', right: 'span' });
    get().setSelectedKeyframeId(id);
    expect(get().speedEdit).toBe('span');
    expect(get().alignment.right).toBe('span');
  });

  it('等时开关跟随同一段的两个端点，换段、拆分或切至对轨后关闭，不覆盖点段偏好', () => {
    const [a, b] = get().snapshot.keyframes;
    const original = get().snapshot;
    get().setSelectedKeyframeId(a.id, 'right');
    get().setSpeedEdit('point');
    get().setDurationMode('balanced');
    get().setDurationMode(null);
    expect(get().speedEdit).toBe('point');
    get().setDurationMode('balanced');
    get().setSelectedKeyframeId(b.id, 'left');
    expect(get().durationMode).toBe('balanced');
    get().setSelectedKeyframeId(b.id, 'right');
    expect(get().durationMode).toBeNull();
    get().setSelectedKeyframeId(b.id, 'left');
    expect(get().durationMode).toBeNull();
    get().setDurationMode('balanced');
    get().setActiveTool('barline');
    get().setActiveTool('pointer');
    expect(get().durationMode).toBeNull();
    expect(get().snapshot).toBe(original);
    get().setDurationMode('balanced');
    get().insertKeyframe(40);
    expect(get().durationMode).toBeNull();
    get().setSelectedKeyframeId(a.id);
    get().setDurationMode('balanced');
    get().undo();
    expect(get().snapshot).toBe(original);
    expect(get().durationMode).toBeNull();
  });

  it('等时拖动同步两端、预备拍与曲首速度，取消和单步撤销保持选段，触限有提示', () => {
    const [a, b] = get().snapshot.keyframes;
    get().setSelectedKeyframeId(b.id, 'left');
    get().setDurationMode('balanced');
    const initial = get().snapshot;
    const end = get().scoreEndTimeSec;
    get().beginInteractiveEdit();
    for (const bpm of [185, 500, 80]) {
      get().editSpeed(b.id, 'left', 'balanced', bpm, false);
      expect(frameX()).toBeCloseTo(600, 7);
      expect(get().scoreEndTimeSec).toBeCloseTo(end, 9);
      expect(get().snapshot.initialBpm).toBe(240 - Math.min(230, bpm));
      expect(get().renderStartSec).toBeCloseTo(-240 / get().snapshot.initialBpm!, 9);
      if (bpm === 500) expect(get().statusNotice).toContain('等时');
    }
    get().cancelInteractiveEdit();
    expect(get().snapshot).toBe(initial);
    expect(get().durationMode).toBe('balanced');
    get().beginInteractiveEdit();
    for (const bpm of [140, 150]) get().editSpeed(b.id, 'left', 'balanced', bpm, false);
    get().commitInteractiveEdit();
    const after = get().snapshot;
    expect(after.initialBpm).toBe(90);
    get().undo();
    expect(get().snapshot).toBe(initial);
    expect(get().durationMode).toBe('balanced');
    get().redo();
    expect(get().snapshot).toBe(after);
    get().makeSegmentUniform(b.id, 'left', true);
    expect(get().snapshot.initialBpm).toBe(120);
    expect(get().scoreEndTimeSec).toBeCloseTo(end, 9);
    get().undo();
    get().beginInteractiveEdit();
    for (const bpm of [132, 150]) get().editSpeed(b.id, 'left', 'balanced', bpm, false);
    get().commitInteractiveEdit();
    expect(get().snapshot).toBe(after);
    expect(get().canRedo).toBe(true);
    get().setSelectedKeyframeId(a.id);
    get().setDurationMode(null);
    get().editSpeed(a.id, 'right', 'point', 110);
    expect(get().snapshot.keyframes[1].leftBpm).toBe(150);
    expect(get().scoreEndTimeSec).toBeLessThan(end);
  });

  it('补偿形状以按下时的曲线为基线，跨端、取消、撤销和重做不会串到其他段', () => {
    const [a, b] = get().snapshot.keyframes;
    get().setSelectedKeyframeId(a.id);
    get().editSpeed(a.id, 'right', 'balanced', 100);
    get().setCurveLock(a.id, 'right');
    get().setDurationMode('curve');
    get().setSelectedKeyframeId(b.id, 'left');
    expect(get().durationMode).toBe('curve');
    const original = get().snapshot;
    const drag = (value: number) => get().editSpeed(b.id, 'left', 'curve', value, false);
    get().beginInteractiveEdit();
    drag(165);
    const once = get().snapshot;
    drag(75);
    expect(get().statusNotice).toContain('曲线');
    drag(165);
    expect(get().snapshot).toEqual(once);
    drag(140);
    get().commitInteractiveEdit();
    expect(get().snapshot).toBe(original);
    get().beginInteractiveEdit();
    drag(151);
    drag(165);
    get().commitInteractiveEdit();
    expect(get().snapshot).toEqual(once);
    expect(get().snapshot.keyframes[0].curveToNext?.fixed).toBe('right');
    get().undo();
    expect(get().snapshot).toBe(original);
    get().redo();
    expect(get().snapshot).toEqual(once);
    expect(get().durationMode).toBe('curve');
    get().setSelectedKeyframeId(b.id, 'right');
    expect(get().durationMode).toBeNull();
  });

  it('撤销或从独立的初始速度栏恢复匀速后，不残留不可用的形状补偿', () => {
    const [a] = get().snapshot.keyframes;
    get().setSelectedKeyframeId(a.id);
    get().editSpeed(a.id, 'right', 'point', 100);
    get().setDurationMode('curve');
    get().undo();
    expect(get().durationMode).toBe('balanced');
    get().redo();
    get().setDurationMode('curve');
    get().setInitialBpm(120);
    expect(get().durationMode).toBe('balanced');
  });

  it('已到等时边界再输入更大值时保留提示且不重复记录历史', () => {
    const id = get().selectedKeyframeId!;
    get().setSelectedKeyframeId(id, 'left');
    get().setDurationMode('balanced');
    const before = get().snapshot;
    get().editSpeed(id, 'left', 'balanced', 400);
    const limited = get().snapshot;
    get().clearNotice();
    get().editSpeed(id, 'left', 'balanced', 500);
    expect(get().statusNotice).toContain('等时');
    expect(get().snapshot).toBe(limited);
    get().undo();
    expect(get().snapshot).toBe(before);
  });

  it('悬停和直接拖动另一小节线使用新目标的默认值，不改动当前手选', () => {
    const id = get().selectedKeyframeId!;
    get().editSpeed(id, 'left', 'point', 137);
    const at = (target: number) => alignmentAt(get().snapshot.keyframes, id, get().alignment, target).options;
    expect(speedEditFor(false, get().speedEdit)).toBe('point');
    expect(at(beat)).toEqual({ left: 'point', right: 'span' });
    get().setAlignment({ left: 'point', right: 'keep' });
    expect(at(beat - 4)).toEqual({ left: 'point', right: 'point' });
    expect(at(beat + 4)).toEqual({ left: 'span', right: 'span' });
    expect(at(beat)).toEqual({ left: 'point', right: 'keep' });
    const t = get().tempoEngine.beatToTimeSec(beat + 4);
    get().beginInteractiveEdit();
    get().alignBarline(181, t + 0.05, at(beat + 4), false);
    expect(get().alignment).toEqual({ left: 'span', right: 'span' });
    get().cancelInteractiveEdit();
    expect(get().alignment.right).toBe('keep');
    expect(get().selectedKeyframeId).toBe(id);
  });

  it('真实微变速只增加区分两端所需的小数位，不抹平有效对轨', () => {
    expect(segmentBpmLabels(137.99958, 138)).toEqual(['137.9996', '138']);
    expect(segmentBpmLabels(138, 138.00001)).toEqual(['138', '138.00001']);
    expect(segmentBpmLabels(120.234, 138)).toEqual(['120.23', '138']);
  });

  it.each(['left', 'right'] as const)('以选中的 %s 侧为准转匀速，只用一步撤销重做并保留曲线', side => {
    const id = get().selectedKeyframeId!;
    const i = side === 'left' ? 0 : 1;
    const start = get().snapshot.keyframes[i].id;
    const custom = { x1: 0.27, y1: 0.68, x2: 0.73, y2: 0.32 };
    get().setSelectedKeyframeId(id, side);
    get().editSpeed(id, side, 'point', 168.12345);
    get().updateKeyframeTransition(start, 'easeMiddle');
    get().updateKeyframeTransition(start, 'customBezier', custom);
    get().seekToTimeSec(get().tempoEngine.beatToTimeSec(beat + 1.5));
    const before = structuredClone(get().snapshot);
    const expected = structuredClone(before);
    expected.keyframes[i].rightBpm = expected.keyframes[i + 1].leftBpm = 168.12345;
    if (i === 0) expected.initialBpm = 168.12345;
    get().makeSegmentUniform(id, side);
    expect(get().snapshot).toEqual(expected);
    expect(cursorBeat()).toBeCloseTo(beat + 1.5, 8);
    expect(frameX()).toBeCloseTo(600, 7);
    get().makeSegmentUniform(id, side);
    get().undo();
    expect(get().snapshot).toEqual(before);
    expect(cursorBeat()).toBeCloseTo(beat + 1.5, 8);
    get().redo();
    expect(get().snapshot).toEqual(expected);
    get().editSpeed(id, side, 'point', 90);
    expect(get().snapshot.keyframes[i].curveToNext).toEqual({ preset: 'easeMiddle', custom });
    expect(get().selectedSide).toBe(side);
  });

  it('回到游标只移动视图，在画面内也可主动居中，不产生撤销记录', () => {
    for (const time of [68.175, 69]) {
      get().seekToTimeSec(time);
      const before = get();
      get().centerTimelineOnPlayhead();
      expect(xAt(time)).toBeCloseTo(500);
      expect(get().currentTimeSec).toBe(time);
      expect(get().timelinePxPerSec).toBe(before.timelinePxPerSec);
      expect(get().snapshot).toBe(before.snapshot);
      expect(get().selectedKeyframeId).toBe(before.selectedKeyframeId);
      expect(get().videoPreviewSnapToken).toBe(before.videoPreviewSnapToken);
    }
    get().undo();
    expect(get().snapshot.keyframes).toHaveLength(2);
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
    get().updateKeyframeTransition(get().snapshot.keyframes[0].id, 'easeBoth');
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
