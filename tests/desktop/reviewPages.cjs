const assert = require('node:assert/strict');

module.exports = async function reviewPages({ click, run, wait, enter, analyze, track, point, pause, win }) {
  // 用扩展草稿检查远处的谱面分片。留在草稿内，不向测试工程写入演奏顺序。
  await click('.align-dialog footer button:first-of-type');
  await wait('!document.querySelector(".alignment-review")');
  await click('.arrange-options summary');
  for (const last of [9, 18, 36, 72]) {
    await enter('[aria-label="调整起始小节"]', 1);
    await enter('[aria-label="调整结束小节"]', 9);
    await run(`(() => {
      for (const [i, el] of [...document.querySelectorAll('.arrange-body select')].entries()) {
        el.selectedIndex = i ? el.options.length - 1 : 0;
        el.dispatchEvent(new Event('change', {bubbles:true}));
      }
    })()`);
    await click('.arrange-options button');
    await wait('document.querySelectorAll(".alignment-list button").length === ' + last * 2);
  }
  await click('.arrange-options summary');
  await click(analyze);
  await wait('document.querySelector(".review-pages small")?.innerText.includes("/ 6 段 · 共 144 小节") && document.querySelectorAll(".review-page button").length === 24');
  await run('if(document.querySelector(".review-filter input").checked) document.querySelector(".review-filter input").click()');
  await click('.alignment-list button:nth-child(47)');
  await wait("document.querySelector('.review-page button[aria-pressed=true]')?.ariaLabel === '第 2 小节 · 第 6 遍'");
  // 记录旧页的容器，弱引用本身不阻止回收。仅终止线程还不足以释放已销毁的谱面。
  await run('window.oldPage = new WeakRef(document.querySelector(".alignment-sheet .review-layer > div")); true');
  await run('window.failLayout = true');
  await click('.review-pages button:last-child');
  await wait('document.querySelector(".review-error button")');
  await click('.review-error button');
  await wait("document.querySelector('.review-page button[aria-pressed=true]')?.ariaLabel === '第 4 小节 · 第 6 遍'");
  await click('.review-pages button:first-child');
  await wait("document.querySelector('.review-page button[aria-pressed=true]')?.ariaLabel === '第 3 小节 · 第 6 遍'");
  await wait('document.querySelector(".alignment-sheet").scrollLeft > 1000');
  await wait(`[...document.querySelectorAll('.review-layer svg')].some(svg => {
    const frame = document.querySelector('.alignment-sheet').getBoundingClientRect();
    const rect = svg.getBoundingClientRect();
    return rect.right > frame.left && rect.left < frame.right;
  })`);
  await click(track);
  await click('.review-options button:nth-child(2)');
  await click(track);
  await wait('document.querySelectorAll(".review-badges span").length === 3 && document.querySelector(".review-layer svg")');
  await run('window.pageFixture = true');
  await click(analyze);
  await wait('!window.pageFixture && document.querySelector(".alignment-sheet[aria-busy=false] svg")');
  assert.equal(await run('window.activeLayouts.size'), 1, '重试、跳转和重算后只保留当前页的排版器');
  await click(point);
  await wait('window.activeOutputs() === 1 && document.querySelector(".review-standby svg")');
  assert.equal(await run('window.activeLayouts.size'), 2, '仅在临近段末多准备一页');
  await click(pause);
  await wait('!document.querySelector(".review-standby") && !window.audible()');
  assert.equal(await run('window.activeLayouts.size'), 1, '暂停时释放预排页面');
  // 在当前页和下一页都排版时，从默认吉他改为同时显示鼓轨，复核试听与排版器生命期。
  await click(track);
  await click('.review-options button:first-child');
  await click(track);
  await wait('document.querySelector(".alignment-sheet[aria-busy=false] svg") && !document.querySelector(".review-badges")');
  const modes = [];
  const report = (_, mode, count) => modes.push([mode, count]);
  win.webContents.ipc.on('score2video:alignment-activity', report);
  await click(point);
  await wait('window.activeOutputs() === 1 && document.querySelector(".review-standby svg")');
  await run('window.preparedPage = document.querySelector(".review-standby"); true');
  await click(track);
  await click('.review-options label:last-of-type input');
  await click(track);
  await wait('document.querySelectorAll(".review-badges span").length === 2 && window.activeOutputs() === 1');
  await wait('document.querySelector(".review-position strong")?.innerText.includes("第 4 小节 · 第 6 遍")');
  assert(await run(`window.preparedPage === document.querySelector('.alignment-sheet') &&
    window.preparedPage.querySelector('svg') && window.activeOutputs() === 1 &&
    window.preparedPage.querySelector('[aria-current]')?.ariaLabel === '第 4 小节 · 第 6 遍' &&
    !document.querySelector('.review-standby')`), '翻段时应直接使用预排好的谱面并释放旧页');
  assert(await run('document.querySelector(".review-controls").innerText.includes("第 3 小节 · 第 6 遍")'), '播放翻页不改变编辑目标');
  await run('delete window.preparedPage');
  await click('.align-dialog header [aria-label="关闭"]');
  await wait('!window.audible() && !document.querySelector(".align-dialog")');
  assert.equal(await run('window.activeLayouts.size'), 0, '关闭弹窗释放所有排版器');
  win.webContents.ipc.removeListener('score2video:alignment-activity', report);
  assert(modes.some(([mode, count]) => mode === 'recording' && count === 2));
  assert.deepEqual(modes.at(-1), ['idle', 0]);
  const devtools = win.webContents.debugger;
  devtools.attach('1.3');
  try {
    await devtools.sendCommand('HeapProfiler.collectGarbage');
    assert(await run('!window.oldPage.deref()'), '对轨旧页在关闭弹窗后仍被引用');
  } finally {
    devtools.detach();
    await run('delete window.oldPage');
  }
  await run('window.Worker = window.originalWorker; delete window.originalWorker; delete window.activeLayouts; true');
  console.log('长谱跳转、排版异常重试、跨段复用、暂停与释放备用页通过');
};
