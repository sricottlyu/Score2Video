const assert = require('node:assert/strict');

// 必须让窗口处理按下、转移焦点和松开。直接调用 checkbox.click() 会跳过导致退出的一整段事件。
module.exports = async function reviewTracks({ win, run, click, wait, track, point, pause, capture }) {
  const page = win.webContents;
  const drum = '.review-options label:last-of-type';
  const open = 'document.querySelector(".review-options").getClientRects().length > 0';
  const ready = n => `document.querySelector(".alignment-sheet[aria-busy=false] svg") &&
    document.querySelectorAll(".review-options input:checked").length === ${n}`;
  const time = 'document.querySelector(".review-position time")?.textContent';
  async function mouse(selector, fraction = .5) {
    const pos = await run(`(() => {
      const node = document.querySelector('${selector}');
      const box = node.getBoundingClientRect();
      const x = Math.round(box.left + box.width * ${fraction}), y = Math.round(box.top + box.height / 2);
      return node.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    })()`);
    assert(pos, '无法点击 ' + selector);
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) {
      page.sendInputEvent({ ...pos, type, button: 'left', clickCount: 1 });
    }
  }
  function key(keyCode) {
    page.sendInputEvent({ type: 'keyDown', keyCode });
    // 原生按钮在收到回车的字符事件时触发点击。
    if (keyCode === 'Enter') page.sendInputEvent({ type: 'char', keyCode });
    page.sendInputEvent({ type: 'keyUp', keyCode });
  }

  await click(point);
  await wait(`${time} && window.activeOutputs() === 1`);
  const start = await run(time);
  await mouse(track);
  await wait(open);
  await mouse(drum + ' span');
  await wait(`${ready(2)} && document.querySelectorAll(".alignment-sheet .review-badges span").length === 2`);
  await wait(`${time} > "${start}" && window.activeOutputs() === 1`);
  assert(await run(open), '选中轨名后应该可以继续多选');
  await capture('alignment-track-picker');
  await mouse(drum + ' input');
  await wait(ready(1));
  await mouse(drum, .92);
  await wait(ready(2));
  await wait('document.activeElement === document.querySelector(".review-options label:last-of-type input")');
  key('Space');
  await wait(ready(1));
  key('Escape');
  await wait(`!(${open}) && document.activeElement === document.querySelector('${track}')`);
  assert(await run(`!!${time} && window.activeOutputs() === 1`), '收起选轨不能中断试听');

  // 从键盘重新展开后切到节拍器音量。两个菜单应互斥，主弹窗和录音都保留。
  key('Enter');
  await wait(open);
  key('Tab');
  await wait(`${open} && document.activeElement === document.querySelector(".review-options button:first-child")`);
  await mouse('[aria-label="节拍器音量"]');
  await wait(`!(${open}) && document.querySelector(".click-volume:popover-open")`);
  await mouse(track);
  await wait(`${open} && !document.querySelector(".click-volume:popover-open") && window.activeOutputs() === 1`);
  await mouse(drum + ' span');
  await wait(ready(2));
  key('Tab');
  await wait(`!(${open}) && document.activeElement === document.querySelector(".listen-score")`);
  await mouse(track);
  await wait(open);
  await mouse('.review-options button:first-child');
  await wait(`document.querySelector('${track}').textContent.includes('自动')`);
  await mouse(pause);
  await wait(`!(${open}) && document.querySelector('${pause}').textContent.includes('继续') && !window.audible() && ${ready(1)}`);
  await capture('alignment-track-restored');
  console.log('播放中点击音轨名称、方框、整行、键盘切换及收起菜单通过');
};
