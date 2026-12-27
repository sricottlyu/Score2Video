const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

// 使用真实计时器和主进程。在副本落盘后重新载入工作站，模拟内存里的编辑全部丢失。
module.exports = async function verifyRecovery({ page, run, click, wait, key, target, unexpectedExit }) {
  const isOpen = 'document.querySelector(".project-recovery[open]")';
  const count = '(await window.score2videoApi.listProjects()).recoveries.length';
  const reload = () => new Promise(resolve => {
    page.once('did-finish-load', resolve);
    page.reloadIgnoringCache();
  });
  const recovery = () => click('.project-options button');

  await run(`{
    const interval = document.querySelector('label.project-options select');
    interval.value = '30';
    interval.dispatchEvent(new Event('change', { bubbles: true }));
    void 0;
  }`);
  await wait('(await window.score2videoApi.listProjects()).interval === 30');
  await wait(count + ' === 1', 40000);
  await require('./rendererExit.cjs')({ page, run, unexpectedExit });
  await wait(isOpen);
  await click('.project-recovery .panel-section-header button');
  await wait('!' + isOpen);
  await recovery();
  await wait(isOpen);
  await click('.recovery-entry .btn-primary');
  await wait('document.title.startsWith("*") && document.querySelector(".alphatab-host svg")');
  await key('s');
  await wait('document.title.startsWith("演奏 1.s2v")');
  await wait(count + ' === 0');

  const original = readFileSync(target(1), 'utf8');
  await click('button[title="内置乐器合成"]');
  await wait(count + ' === 1', 40000);
  assert.equal(readFileSync(target(1), 'utf8'), original);
  await reload();
  await wait(isOpen);
  await click('.recovery-entry .btn-secondary');
  await wait('document.title.startsWith("演奏 1.s2v") && !' + isOpen);
  await recovery();
  await wait(isOpen);
  await click('.recovery-entry .btn-primary');
  await wait('document.title.startsWith("*") && !' + isOpen);
  await key('s');
  await wait('document.title.startsWith("演奏 2.s2v")');
  assert.equal(readFileSync(target(1), 'utf8'), original);
  assert.equal(JSON.parse(readFileSync(target(2), 'utf8')).snapshot.sound.enabled, false);
  await wait(count + ' === 0');
  console.log('两轮 30 秒自动恢复通过，覆盖未命名、稍后处理、原件、恢复到新文件及清理');
};
