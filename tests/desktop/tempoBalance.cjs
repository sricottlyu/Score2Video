// 实际点击开关和输入框，再拖动同一段另一头的三角形。只读速度图核对时间。
module.exports = async function checkTempoBalance(page) {
  const window = require('electron').BrowserWindow.fromWebContents(page);
  const size = window.getSize();
  window.setSize(...window.getMinimumSize());
  await page.executeJavaScript(`(async () => {
    const { useProjectStore } = await import('/src/store/projectStore.ts');
    const { tempoAxis } = await import('/src/components/tempoLane.ts');
    const { RULER_HEIGHT } = await import('/src/components/timelineCanvas.ts');
    const get = useProjectStore.getState;
    const paint = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const check = (ok, msg) => { if (!ok) throw Error(msg); };
    const find = selector => document.querySelector(selector);
    const toggle = () => find('.kf-duration-toggle');
    const active = () => toggle()?.ariaPressed === 'true';
    const compensation = () => find('.kf-duration-mode');
    const selectMode = async mode => {
      const field = compensation();
      field.value = mode;
      field.dispatchEvent(new Event('change', { bubbles: true }));
      await paint();
    };
    const fits = () => {
      const bar = find('.keyframe-popover-bar');
      const pad = find('.bezier-pad-svg');
      const limit = pad?.getBoundingClientRect().left ?? bar.getBoundingClientRect().right;
      const controls = bar.querySelectorAll('.kf-section:first-child > *, .kf-transition > *');
      check(bar.scrollWidth <= bar.clientWidth + 1 && toggle().offsetHeight < 34 &&
        [...controls].every(item => item.getBoundingClientRect().right <= limit),
        '等时开关挤占曲线或超出窗口');
    };
    const typeBpm = async value => {
      const field = find('.kf-inline-field input:not(.kf-tiny-num)');
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, String(value));
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await paint();
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await paint();
    };
    get().setInitialBpm(120);
    get().insertKeyframe(4);
    get().insertKeyframe(8);
    const before = get().snapshot;
    const [, a, b] = before.keyframes;
    get().setSelectedKeyframeId(a.id);
    get().setTimelineViewport(1, 140);
    const verify = () => {
      const time = beat => get().tempoEngine.beatToTimeSec(beat);
      const [, left, right] = get().snapshot.keyframes;
      check(Math.abs(time(4) - 2) < 1e-9 && Math.abs(time(8) - 4) < 1e-9 &&
        left.leftBpm === 120 && right.rightBpm === 120, '等时调速改变了首尾时刻或相邻速度');
    };
    await paint();
    check(toggle() && !active(), '缺少默认关闭的等时调速开关');
    toggle().click();
    await paint();
    check(active() && get().snapshot === before, '单击等时调速不应修改工程');
    check(compensation()?.value === 'balanced' && compensation().options[1].disabled, '匀速段只允许补偿另一端');
    fits();
    await typeBpm(100);
    verify();
    check(get().snapshot.keyframes[1].rightBpm === 100 && get().snapshot.keyframes[2].leftBpm === 140 &&
      find('.kf-curve-lock').value === 'both', '修改起点未从匀速生成渐快或覆盖了曲线固定模式');
    fits();
    const linear = get().snapshot;
    await selectMode('curve');
    check(compensation().value === 'curve' && get().snapshot === linear &&
      find('.kf-transition button').disabled, '切换补偿方式改变了工程或允许覆盖固定端');
    await typeBpm(90);
    verify();
    const shaped = get().snapshot;
    check(shaped.keyframes[1].rightBpm === 90 && shaped.keyframes[2].leftBpm === 140 &&
      shaped.keyframes[1].curveToNext.custom && find('.kf-curve-lock').value === 'both',
      '曲线补偿输入未保持终点速度或影响了手柄固定模式');
    get().setSelectedKeyframeId(b.id, 'left');
    await paint();
    check(compensation().value === 'curve', '同段换端没有保留曲线补偿');
    const surface = find('.timeline-canvas');
    const box = surface.getBoundingClientRect();
    const view = tempoAxis(shaped.keyframes, RULER_HEIGHT, box.height - RULER_HEIGHT);
    const dragEnd = (type, dy) => surface.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: 18, button: 0,
      clientX: box.left + (4 - get().timelineViewStartSec) * get().timelinePxPerSec - 5,
      clientY: box.top + view.yAt(140) + dy
    }));
    dragEnd('pointerdown', 0);
    dragEnd('pointermove', -8);
    await paint();
    verify();
    check(get().snapshot.keyframes[1].rightBpm === 90 && get().snapshot.keyframes[2].leftBpm > 140 &&
      get().snapshot.keyframes[1].curveToNext.custom !== shaped.keyframes[1].curveToNext.custom,
      '从另一头拖动时未自动补偿曲线');
    dragEnd('pointerup', -8);
    get().undo();
    check(get().snapshot === shaped, '拖动端速与控制柄未一起撤销');
    get().undo();
    await paint();
    verify();
    check(get().snapshot === linear && compensation().value === 'curve', '未恢复线性段');
    await typeBpm(80);
    verify();
    check(get().statusNotice?.includes('曲线') && get().snapshot.keyframes[1].rightBpm === 100,
      '曲线越界没有限制输入或未提示');
    get().undo();
    await paint();
    await selectMode('balanced');
    find('.kf-transition button').click();
    await paint();
    check(active() && get().snapshot.keyframes[1].rightBpm === 120 &&
      get().snapshot.keyframes[2].leftBpm === 120, '未按原平均速度恢复匀速');
    const flat = get().snapshot;
    const canvas = find('.timeline-canvas');
    const rect = canvas.getBoundingClientRect();
    const axis = tempoAxis(flat.keyframes, RULER_HEIGHT, rect.height - RULER_HEIGHT);
    const x = rect.left + (4 - get().timelineViewStartSec) * get().timelinePxPerSec;
    const y = rect.top + axis.yAt(120);
    const pointer = (type, dy) => canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, clientX: x, clientY: y + dy, pointerId: 12, button: 0
    }));
    for (const finish of ['escape', 'switch', 'release']) {
      pointer('pointerdown', 0);
      pointer('pointermove', 8);
      await paint();
      verify();
      check(active() && get().selectedKeyframeId === b.id && get().selectedSide === 'left' &&
        get().snapshot.keyframes[1].rightBpm > 120 && get().snapshot.keyframes[2].leftBpm < 120,
        '拖动重叠三角形误选到了相邻段');
      pointer('pointermove', 13);
      if (finish === 'escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      if (finish === 'switch') get().setActiveTool('barline');
      if (finish === 'release') pointer('pointerup', 13);
      await paint();
      if (finish === 'escape') check(get().snapshot === flat && active(), '取消等时拖动没有还原');
      if (finish === 'switch') {
        check(get().snapshot === flat && !get().durationMode, '拖动途中切换工具没有还原或残留等时开关');
        get().setActiveTool('pointer');
        await paint();
        toggle().click();
        await paint();
      }
    }
    verify();
    get().undo();
    check(get().snapshot === flat, '一次拖动应只需撤销一次');
    get().redo();
    await paint();
    await typeBpm(150);
    verify();
    check(get().snapshot.keyframes[1].rightBpm === 90, '从终点输入未反算起点速度');
    toggle().click();
    await paint();
    await typeBpm(160);
    check(!active() && get().snapshot.keyframes[1].rightBpm === 90 &&
      get().tempoEngine.beatToTimeSec(8) < 4, '关闭等时后原点操作失效');
    toggle().click();
    await paint();
    find('.kf-section .kf-mode-pills button:last-child').click();
    await paint();
    check(!active() && get().selectedSide === 'right', '切换到相邻段未关闭等时调速');
    const tex = '\\\\tempo 120 . ' + Array(234).fill('0.6.1').join(' | ');
    check(await get().loadScoreBytes(new TextEncoder().encode(tex), 'long.gp'), '未载入长谱');
    get().insertKeyframe(888.05);
    const id = get().selectedKeyframeId;
    get().editSpeed(id, 'right', 'point', 136.12345671);
    get().editSpeed(get().snapshot.keyframes.at(-1).id, 'left', 'point', 136.12345676);
    get().setCurveLock(id, 'left');
    await paint();
    toggle().click();
    await paint();
    check(find('.kf-position-button').innerText.includes('M223 +0.05拍') && find('.kf-curve-lock').value === 'left',
      '长谱标签或单侧固定模式不正确');
    await selectMode('curve');
    fits();
    await get().loadDemoScore();
    await paint();
  })()`, true);
  window.setSize(...size);
  console.log('两种等时补偿、换端输入与拖动、超限、匀速、重叠端点、取消、切段和最小窗口通过');
};
