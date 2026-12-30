const assert = require('node:assert/strict');
const { BrowserWindow } = require('electron');

// 在开发服务器的真实工作台上跨泳道拖动。指针应始终归标尺，不能意外拖动小节线或跳转游标。
module.exports = async function checkExportRange(page) {
  const win = BrowserWindow.fromWebContents(page);
  const size = win.getSize();
  const run = body => page.executeJavaScript(`(async () => {
    const { useProjectStore } = await import('/src/store/projectStore.ts');
    const get = useProjectStore.getState;
    const find = selector => document.querySelector(selector);
    const paint = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const mode = kind => find('.export-range-controls [data-kind=' + kind + ']');
    const handle = edge => find('.export-range-ruler [data-edge=' + edge + ']');
    const key = key => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    ${body}
  })()`, true);
  const range = () => run('return get().snapshot.output.range;');
  const mouse = (type, x, y, modifiers = 0) => page.debugger.sendCommand('Input.dispatchMouseEvent', {
    type, x, y, modifiers, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1
  });
  async function drag(edge, delta, cancel, modifiers = 0) {
    const { x, y, before } = await run(`
      await paint();
      const el = handle('${edge}');
      const r = el.getBoundingClientRect();
      el.addEventListener('pointerdown', e => { el.dataset.pointerId = e.pointerId; }, { once: true });
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, before: get().snapshot.output.range };
    `);
    await mouse('mousePressed', x, y, modifiers);
    await mouse('mouseMoved', x + delta / 2, y + 20, modifiers);
    await mouse('mouseMoved', x + delta, y + 70, modifiers);
    const preview = await run(`await paint(); return Number(handle('${edge}').ariaValueNow);`);
    const original = before[edge] ?? before[edge === 'start' ? 'from' : 'to'];
    assert.notEqual(preview, original, '拖动时应即时显示新端点');
    assert.deepEqual(await range(), before, '松手前导出或保存不得取得拖动草稿');
    if (cancel === 'escape') await run("key('Escape')");
    if (cancel === 'tempo') await run('get().setInitialBpm(130); await paint();');
    if (cancel === 'pointercancel') {
      await run(`
        const el = handle('${edge}');
        el.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: Number(el.dataset.pointerId) }));
      `);
    }
    await mouse('mouseReleased', x + delta, y + 70, modifiers);
    if (cancel) {
      assert.deepEqual(await range(), before, '取消后不得提交拖动');
      assert.equal(await run(`await paint(); return Number(handle('${edge}').ariaValueNow)`), original, '取消后应恢复显示');
    }
    return preview;
  }
  win.setSize(...win.getMinimumSize());
  page.debugger.attach('1.3');
  try {
    const initial = await run(`
      await paint();
      const s = get();
      if (!mode('all') || mode('all').ariaPressed !== 'true' || find('.export-range-ruler')) {
        throw Error('默认应选中全曲并收起拖动带');
      }
      const width = find('.timeline-canvas').clientWidth;
      s.setTimelineViewport(s.renderStartSec - .5, (width - 60) / (s.renderEndSec - s.renderStartSec + 1));
      const height = find('.timeline-canvas').clientHeight;
      mode('time').click();
      key('w');
      await paint();
      const row = find('.timeline-scrollbar-row');
      const rail = find('.export-range-ruler').getBoundingClientRect();
      const canvas = find('.timeline-canvas').getBoundingClientRect();
      if (row.scrollWidth > row.clientWidth + 1 || row.querySelector('input').clientWidth < 120 ||
        rail.left !== canvas.left || rail.width !== canvas.width || rail.bottom > canvas.top || canvas.height !== height) {
        throw Error('最小窗口中标尺、滚动条或原时间轴布局异常');
      }
      return { playhead: s.currentTimeSec, keys: s.snapshot.keyframes, snap: s.snapEnabled,
        full: { kind: 'time', start: s.renderStartSec, end: s.renderEndSec } };
    `);
    assert.deepEqual(await range(), initial.full);
    await drag('start', 90, 'escape');
    await drag('end', -90, 'pointercancel');
    const nearZero = await run('return -get().renderStartSec * get().timelinePxPerSec + 3;');
    const start = await drag('start', nearZero);
    assert.equal(start, 0, '开启磁吸时应吸附零点');
    const edited = { ...initial.full, start };
    assert.deepEqual(await range(), edited);
    assert.deepEqual(await run(`
      const s = get();
      return { playhead: s.currentTimeSec, keys: s.snapshot.keyframes, snap: s.snapEnabled, tool: s.activeTool };
    `), { playhead: initial.playhead, keys: initial.keys, snap: initial.snap, tool: 'barline' });
    await run('get().undo()');
    assert.deepEqual(await range(), initial.full, '撤销一次应恢复整个拖动');
    await run('get().undo()');
    assert.deepEqual(await range(), { kind: 'all' }, '取消操作不得产生历史');
    await run('get().redo(); get().redo()');
    assert.deepEqual(await range(), edited);
    await run('get().undo()');
    assert(await drag('start', nearZero, null, 1) > 0, '按住 Alt 应临时绕过时间磁吸');
    assert.equal(await run('return get().snapEnabled'), initial.snap);
    const span = await run(`
      key('v');
      mode('all').click();
      await paint();
      mode('bars').click();
      await paint();
      const { tempoEngine: t, timelinePxPerSec } = get();
      return (t.beatToTimeSec(t.getBarStartBeat(3)) - t.beatToTimeSec(0)) * timelinePxPerSec;
    `);
    assert.equal(await drag('start', span), 4, '第二遍应按展开后的第四节选择');
    assert.equal((await range()).from, 4);
    assert.equal(await run('return get().activeTool'), 'pointer');
    assert.match(await run("return handle('start').ariaValueText"), /原谱\s*M1\b/);
    await drag('end', -100, 'tempo');
    await run(`
      const { currentTimeSec, snapshot } = get();
      get().setTimelineViewport(-2, 200);
      await paint();
      if (handle('end').ariaHidden !== 'true') throw Error('屏外出点不应挡住可见的标尺');
      find('.export-range-point:last-child').click();
      await paint();
      if (handle('end').ariaHidden !== 'false' || get().currentTimeSec !== currentTimeSec || get().snapshot !== snapshot) {
        throw Error('定位出点应只平移时间轴');
      }
      get().setTimelineViewport(0, 90);
      get().updateOutput({ range: { kind: 'time', start: 0, end: .001 } });
      await paint();
      if (handle('start').getBoundingClientRect().right > handle('end').getBoundingClientRect().left) {
        throw Error('极短选段也应能分别拖动两个端点');
      }
      handle('end').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      if (get().snapshot.output.range.end !== .002) throw Error('左右键应能微调一毫秒');
      get().updateOutput({ range: { kind: 'bars', from: 1, to: 9999 } });
      await paint();
      if (!find('.export-range-controls [role=alert]') || get().snapshot.output.range.to !== 9999) {
        throw Error('失效选段应提示修正并保留原值');
      }
      mode('all').click();
      await paint();
    `);
    assert.deepEqual(await range(), { kind: 'all' });
    await run('await get().loadDemoScore(); await paint();');
    console.log('导出范围、入出点拖动、取消、单步历史、反复编号、最小窗口及 V/W 独立性通过');
  } finally {
    page.debugger.detach();
    win.setSize(...size);
  }
};
