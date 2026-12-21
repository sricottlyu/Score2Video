// 内置示例的展开 M4 是原谱 M1 的第二次演奏，模拟变速点略晚于小节线。
module.exports = async function checkKeyframePosition(page) {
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
    get().setInitialBpm(145.2);
    get().insertKeyframe(12.05);
    const id = get().selectedKeyframeId;
    get().editSpeed(id, 'right', 'span', 80);
    get().setTimelineViewport(4, 210);
    const before = get().snapshot;
    await paint();
    const button = find('.kf-position-button');
    check(button.innerText.includes('M1 +0.05拍'), '原谱位置标签错误');
    button.click();
    await paint();
    let dialog = find('dialog.keyframe-position[open]');
    check(dialog && dialog.scrollWidth <= dialog.clientWidth && dialog.getBoundingClientRect().bottom <= innerHeight,
      '位置编辑窗未打开或溢出');
    const bar = dialog.querySelector('[name=bar]'), offset = dialog.querySelector('[name=offset]');
    check(bar.value === '4' && offset.value === '0.05' && dialog.innerText.includes('原谱 M1'), '反复编号混淆');
    check(dialog.querySelectorAll('input').length === 2 && dialog.querySelector('[type=submit]').disabled,
      '只允许输入展开小节和拍偏移，原位提交应禁用');
    const [previous, here, next] = dialog.querySelectorAll('.position-shortcuts button');
    check(previous.innerText === '上一小节线' && here.innerText === '本小节开头' &&
      next.innerText === '下一小节线', '小节线快捷按钮不完整');
    previous.click();
    await paint();
    check(bar.value === '3' && offset.value === '0' && get().snapshot === before, '上一小节线未按展开顺序定位');
    next.click();
    await paint();
    check(bar.value === '4' && offset.value === '0' && dialog.innerText.includes('原谱 M1'), '下一小节线未返回反复小节');
    here.click();
    await paint();
    check(get().snapshot === before && offset.value === '0' && dialog.innerText.includes('提前 20.7 毫秒') &&
      dialog.innerText.includes('推迟 16.8 毫秒') && !dialog.querySelector('[type=submit]').disabled,
      '应用前的偏移预览错误');
    find('.keyframe-position footer [type=button]').click();
    await paint();
    check(get().snapshot === before && !find('.keyframe-position'), '取消时修改了工程');
    const canvas = find('.timeline-canvas');
    const rect = canvas.getBoundingClientRect();
    const { yAt } = tempoAxis(before.keyframes, RULER_HEIGHT, rect.height - RULER_HEIGHT);
    const { tempoEngine, timelineViewStartSec, timelinePxPerSec } = get();
    const x = rect.left + (tempoEngine.beatToTimeSec(12.05) - timelineViewStartSec) * timelinePxPerSec + 5;
    const y = rect.top + yAt(80);
    const pointer = (type, dx) => canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, clientX: x + dx, clientY: y, pointerId: 8, button: 0
    }));
    pointer('pointerdown', 0);
    pointer('pointermove', 45);
    pointer('pointerup', 45);
    await paint();
    check(get().snapshot === before, '水平拖动不应移动关键帧');
    canvas.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, clientX: x, clientY: y }));
    await paint();
    dialog = find('.keyframe-position[open]');
    check(dialog && get().selectedKeyframeId === id, '右键关键帧未打开位置编辑窗');
    const apply = dialog.querySelector('[type=submit]');
    async function input(name, value) {
      const field = dialog.querySelector('[name=' + name + ']');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await paint();
    }
    for (const value of ['', '-1', '4.2', '1e2']) {
      await input('offset', value);
      check(apply.disabled && dialog.querySelector('[role=alert]'), '未拒绝无效拍偏移 ' + value);
    }
    await input('offset', '0');
    await input('bar', '1');
    const shortcuts = dialog.querySelectorAll('.position-shortcuts button');
    check(apply.disabled && shortcuts[0].disabled && dialog.querySelector('[role=alert]'), '不得越过或覆盖首帧');
    await input('bar', String(get().tempoEngine.measureCount));
    check(shortcuts[2].disabled, '最后一小节不能再向后跳');
    await input('bar', '4');
    await input('offset', '0.05');
    shortcuts[1].click();
    await paint();
    check(!apply.disabled, '有效小节线不可用');
    apply.click();
    await paint();
    check(!find('.keyframe-position') && get().snapshot.keyframes[1].beat === 12 &&
      get().snapshot.keyframes[1].leftBpm === 145.2 && get().snapshot.keyframes[1].rightBpm === 80,
      '移动到小节线未保留速度');
    get().undo();
    check(get().snapshot === before, '未能单步撤销');
    get().redo();
    await paint();
    check(find('.kf-position-button').innerText.includes('开头'), '重做后的标签错误');
    await get().loadDemoScore();
    await paint();
  })()`, true);
  window.setSize(...size);
  console.log('关键帧位置按钮、右键、反复编号、小节线、只读时间差、取消、撤销重做和禁止横拖通过');
};
