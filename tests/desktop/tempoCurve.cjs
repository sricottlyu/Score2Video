// 在开发窗口对小图和大时间轴分别发送同一段的拖动手势，核对实际显示与播放使用的控制点。
module.exports = async function checkTempoCurve(page) {
  const window = require('electron').BrowserWindow.fromWebContents(page);
  const size = window.getSize();
  window.setSize(...window.getMinimumSize());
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
    const measured = Object.create(tempoEngine);
    measured.bpmAtTimeSec = t => { reads++; return tempoEngine.bpmAtTimeSec(t); };
    const view = { width: box.width, bottom: box.height, pxPerSec, viewStartSec, yAt };
    const lane = drawTempoLane(surface, snapshot.keyframes, measured, view, a.id, 'right');
    check(reads === 0, '按秒曲线绘制仍逐像素采样');
    const handle = lane.handles.find(h => h.point === 2);
    check(handle && Math.abs(handle.x - (cp.x2 * end - viewStartSec) * pxPerSec) < 1e-6, '时间轴控制点与小图不符');
    const t = end * 0.5;
    const hit = hitTempo(lane, (t - viewStartSec) * pxPerSec, yAt(tempoEngine.bpmAtTimeSec(t)));
    check(hit?.kind === 'curve' && hit.id === a.id, '缩放后无法命中曲线');
    // 手柄定位用走谱秒数的比例。渐快时第二拍未必早于第二个手柄。
    const holdBeat = tempoEngine.timeSecToBeat(end * cp.x2 / 2);
    const waiting = new tempoEngine.constructor({ ...snapshot, holds: [{ beat: holdBeat, durationSec: .5 }] });
    const interrupted = drawTempoLane(surface, snapshot.keyframes, waiting, view, a.id, 'right');
    const inside = waiting.beatToTimeSec(holdBeat) - .25;
    check(!hitTempo(interrupted, (inside - viewStartSec) * pxPerSec, yAt(waiting.bpmAtTimeSec(inside))),
      '停留区内误选了速度曲线');
    const shifted = interrupted.handles.find(h => h.point === 2);
    check(shifted && Math.abs(shifted.x - handle.x - .5 * pxPerSec) < 1e-6, '停留后手柄位置未平移');
    check(Math.abs(shifted.movingDelta(-shifted.x - viewStartSec * pxPerSec)
      + cp.x2 * end * pxPerSec) < 1e-6, '跨停留回拖时误把等待当作走谱');
    const x = box.left + handle.x, y = box.top + handle.y;
    pointer(canvas, 'pointerdown', x, y);
    pointer(canvas, 'pointermove', x + 14, y + 5);
    await paint();
    checkTime();
    check(current().x1 !== cp.x1 && current().x2 !== cp.x2, '直接拖时间轴未联动');
    pointer(canvas, 'pointerup', x + 14, y + 5);
    get().undo();
    check(current() === cp, '撤销时间轴拖动未还原');
    get().undo();
    await paint();

    const lock = find('.kf-curve-lock');
    check([...lock.options].map(o => o.text).join('/') === '固定两端速度/固定起点速度/固定终点速度',
      '变速段应按起点、终点命名');
    const select = async mode => {
      const old = get().snapshot.keyframes;
      lock.value = mode;
      lock.dispatchEvent(new Event('change', { bubbles: true }));
      await paint();
      const [a, b] = get().snapshot.keyframes;
      check(a.rightBpm === old[0].rightBpm && b.leftBpm === old[1].leftBpm &&
        a.curveToNext?.custom === old[0].curveToNext?.custom, '切换模式改变了曲线或速度');
      check((a.curveToNext.fixed ?? 'both') === mode, '固定模式未生效');
      checkTime();
    };
    const shape = label => [...document.querySelectorAll('.kf-transition button')].find(el => el.innerText === label);
    check(lock.value === 'both' && !shape('缓入'), '新段没有默认固定两端');
    await select('left');
    shape('缓入').click();
    await paint();
    checkTime();
    const left = get().snapshot.keyframes;
    check(left[0].rightBpm === a.rightBpm && left[1].leftBpm > a.rightBpm + 65, '固定起点速度时缓入未补偿终点');
    get().setSelectedKeyframeId(b.id, 'left');
    await paint();
    const bar = find('.ramp-bar');
    check(bar.scrollWidth <= bar.clientWidth + 1, '最小窗口的单侧模式编辑栏溢出 ' + bar.scrollWidth + '/' + bar.clientWidth);
    check(lock.value === 'left', '从终点选中同段时固定模式改变');
    await select('right');
    const fixedEnd = left[1].leftBpm;
    shape('缓出').click();
    await paint();
    checkTime();
    check(get().snapshot.keyframes[1].leftBpm === fixedEnd && get().snapshot.initialBpm < a.rightBpm, '固定终点速度未补偿起点');
    const fixedShape = get().snapshot;
    pointer(p1, 'pointerdown', 10, 60);
    pointer(svg, 'pointermove', 18, 55);
    pointer(svg, 'pointerup', 18, 55);
    await paint();
    checkTime();
    check(current().x2 === 0.58 && current().y2 === 1 && get().snapshot.initialBpm !== fixedShape.initialBpm &&
      get().snapshot.keyframes[1].leftBpm === fixedEnd, '单侧模式小图仍在联动手柄');
    find('.kf-bezier-group button').click();
    await paint();
    checkTime();
    check(Math.abs(get().snapshot.initialBpm - fixedShape.initialBpm) < 1e-8 && shape('缓出').ariaPressed === 'true',
      '恢复预设未同步另一端速度');
    await select('both');
    check(!shape('线性') && shape('缓出'), '切回固定两端时未按本段时长筛选预设');

    await select('left');
    shape('线性').click();
    await paint();
    const baseline = get();
    const frames = baseline.snapshot.keyframes;
    const rect = canvas.getBoundingClientRect();
    const axis = tempoAxis(frames, RULER_HEIGHT, rect.height - RULER_HEIGHT);
    const start = frames[0].rightBpm, stop = frames[1].leftBpm;
    const mx = rect.left + (end / 3 - baseline.timelineViewStartSec) * baseline.timelinePxPerSec;
    const my = rect.top + axis.yAt(start + (stop - start) / 3);
    pointer(canvas, 'pointerdown', mx, my);
    pointer(canvas, 'pointermove', mx + 7, my - 4);
    await paint();
    checkTime();
    const movedEnd = get().snapshot.keyframes[1].leftBpm;
    check(current().x2 === 2/3 && current().y2 === 2/3 && movedEnd !== stop, '单侧模式时间轴仍在联动手柄');
    check(Math.abs(rect.top + axis.yAt(start + (movedEnd - start) * current().y1) - my + 4) < 0.1,
      '单侧模式时间轴手柄没有跟随鼠标');
    pointer(canvas, 'pointerup', mx + 7, my - 4);
    get().undo();
    check(get().snapshot === baseline.snapshot, '单侧手柄和速度未一起撤销');
    get().editSpeed(b.id, 'left', 'point', 499);
    await paint();
    check(shape('缓入').disabled && !shape('缓出').disabled, '超出 BPM 范围的预设应禁用');
    get().editSpeed(a.id, 'right', 'point', 136.12345671);
    get().editSpeed(b.id, 'left', 'point', 136.12345676);
    await paint();
    check(bar.scrollWidth <= bar.clientWidth + 1 && find('.kf-audition-btn').offsetHeight < 40 &&
      find('.kf-transition').getBoundingClientRect().right < svg.getBoundingClientRect().left,
      '长小数速度挤占了试听或曲线编辑区');
    await get().loadDemoScore();
    await paint();
  })()`, true);
  window.setSize(...size);
  console.log('三种固定模式、两处手柄、单侧调速、超限预设、锁定时长、最小窗口及撤销重做通过');
};
