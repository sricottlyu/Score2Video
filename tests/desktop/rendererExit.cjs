const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const { app, dialog } = require('electron');

// 只结束当前独立测试窗口的界面进程。主进程必须能给出故障提示并走真实的恢复流程。
module.exports = async function verifyRendererExit({ page, run, unexpectedExit }) {
  const file = path.join(app.getPath('userData'), 'last-renderer-exit.json');
  assert(!existsSync(file));
  const original = dialog.showMessageBox;
  let prompt;
  dialog.showMessageBox = async (_, options) => {
    prompt = options;
    return { response: 0 };
  };
  try {
    await run(`window.score2videoApi.reportAlignment?.('recording', 2);
      window.score2videoApi.reportAlignment?.('不能保存的文件名.mp3', 123); true`);
    page.removeListener('render-process-gone', unexpectedExit);
    let actual;
    page.once('render-process-gone', (_, info) => {
      actual = info;
      page.on('render-process-gone', unexpectedExit);
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('界面意外退出后未能重新载入')), 8000);
      page.once('did-finish-load', () => { clearTimeout(timer); resolve(); });
      page.forcefullyCrashRenderer();
    });
    assert.equal(prompt.buttons[0], '重新载入');
    assert.match(prompt.detail, /自动恢复/);
    const info = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(info.reason, actual.reason);
    assert.equal(info.exitCode, actual.exitCode);
    assert.equal(info.activity, 'recording');
    assert.equal(info.trackCount, 2);
    assert(info.memory.workingSetKB > 0);
    assert.deepEqual(Object.keys(info).sort(), ['activity', 'at', 'exitCode', 'memory', 'reason', 'trackCount']);
    console.log('界面进程退出后显示故障提示、保存本机诊断并重新载入通过');
  } finally {
    dialog.showMessageBox = original;
  }
};
