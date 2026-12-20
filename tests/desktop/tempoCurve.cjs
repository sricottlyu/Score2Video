// 在开发窗口对小图和大时间轴分别发送同一段的拖动手势，核对实际显示与播放使用的控制点。
module.exports = async function checkTempoCurve(page) {
  await page.executeJavaScript(`(async () => {
    const { useProjectStore } = await import('/src/store/projectStore.ts');
    const { tempoAxis, drawTempoLane, hitTempo } = await import('/src/components/tempoLane.ts');
    const { RULER_HEIGHT } = await import('/src/components/timelineCanvas.ts');
    const get = useProjectStore.getState;
    const find = selector => document.querySelector(selector);
    const check = (ok, msg) => { if (!ok) throw Error(msg); };
    const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    get().insertKeyframe(4);
    const [a, b] = get().snapshot.keyframes;
    get().editSpeed(b.id, 'left', 'point', a.rightBpm + 65);
    get().setSelectedKeyframeId(a.id, 'right');
    get().setTimelineViewport(0, 160);
    await paint();
    const time = () => get().tempoEngine.beatToTimeSec(b.beat);
    const end = time();
    const checkTime = () => check(Math.abs(time() - end) < 1e-9, '拉曲线移动了终点');
    const pills = [...document.querySelectorAll('.kf-transition .kf-mode-pills button')];
    for (const label of ['两端缓', '中间缓', '线性']) {
      const button = pills.find(el => el.innerText === label);
      check(button, '缺少预设 ' + label);
      button.click();
      await paint();
      checkTime();
      check(button.ariaPressed === 'true', '未切换 ' + label);
    }
    const before = get().snapshot;
    const pointer = (el, type, x, y) => el.dispatchEvent(new PointerEvent(type, {
      bubbles: true, clientX: x, clientY: y, pointerId: 7, button: 0
    }));
    const p1 = find('.bezier-pad-handle.is-p1');
    const svg = find('.bezier-pad-svg');
    pointer(p1, 'pointerdown', 20, 30);
    pointer(svg, 'pointermove', 30, 43);
    await paint();
    checkTime();
    const current = () => get().snapshot.keyframes[0].curveToNext.custom;
    const cp = current();
    check(cp && cp.x2 !== 2/3 && cp.y2 !== 2/3, '小图的另一手柄未联动');
    const p2 = find('.bezier-pad-handle.is-p2');
    check(Math.abs(+p2.getAttribute('cx') - 8 - 60 * cp.x2) < 1e-6, '小图控制点位置有误');
    pointer(svg, 'pointerup', 30, 43);
    get().undo();
    check(get().snapshot === before, '一次撤销未恢复小图原状');
    get().redo();
    await paint();

    const canvas = find('.timeline-canvas');
    const box = canvas.getBoundingClientRect();
    const { timelineViewStartSec: viewStartSec, timelinePxPerSec: pxPerSec, snapshot, tempoEngine } = get();
    const { yAt } = tempoAxis(snapshot.keyframes, RULER_HEIGHT, box.height - RULER_HEIGHT);
    const surface = document.createElement('canvas').getContext('2d');
    surface.scale(2, 2);
    let reads = 0;
    const lane = drawTempoLane(surface, snapshot.keyframes, {
      beatToTimeSec: t => tempoEngine.beatToTimeSec(t),
      bpmAtTimeSec: t => { reads++; return tempoEngine.bpmAtTimeSec(t); }
    }, { width: box.width, bottom: box.height, pxPerSec, viewStartSec, yAt }, a.id, 'right');
    check(reads === 0, '按秒曲线绘制仍逐像素采样');
    const handle = lane.handles.find(h => h.point === 2);
    check(handle && Math.abs(handle.x - (cp.x2 * end - viewStartSec) * pxPerSec) < 1e-6, '时间轴控制点与小图不符');
    const t = end * 0.5;
    const hit = hitTempo(lane, (t - viewStartSec) * pxPerSec, yAt(tempoEngine.bpmAtTimeSec(t)));
    check(hit?.kind === 'curve' && hit.id === a.id, '缩放后无法命中曲线');
    const x = box.left + handle.x, y = box.top + handle.y;
    pointer(canvas, 'pointerdown', x, y);
    pointer(canvas, 'pointermove', x + 14, y + 5);
    await paint();
    checkTime();
    check(current().x1 !== cp.x1 && current().x2 !== cp.x2, '直接拖时间轴未联动');
    pointer(canvas, 'pointerup', x + 14, y + 5);
    get().undo();
    check(current() === cp, '撤销时间轴拖动未还原');
    await get().loadDemoScore();
    await paint();
  })()`, true);
  console.log('变速预设、两处手柄联动、轨道缩放命中、锁定时长与撤销重做通过');
};
