// node tests/launch.cjs。用多个真实 Electron 进程模拟资源管理器启动，所有读写使用同一份临时配置。
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, readFileSync, copyFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');

const electron = require('electron');
const profile = process.versions.electron ? process.env.S2V_LAUNCH_PROFILE : mkdtempSync(path.join(tmpdir(), 's2v-launch-'));
const first = path.join(profile, '启动 工程.S2V');
const second = path.join(profile, '第二份.s2v');
const content = file => readFileSync(file, 'utf8');

function launch(stage, file) {
  const executable = process.versions.electron ? process.execPath : electron;
  const args = [__filename, stage];
  if (stage !== 'seed') args.push('--s2v-test-launch');
  if (file) args.push(file);
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: profile, stdio: 'inherit', windowsHide: true,
      env: { ...process.env, S2V_LAUNCH_PROFILE: profile }
    });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(Error(stage + ' 退出码 ' + code)));
  });
}

async function testWindow(win, stage) {
  const { app, dialog } = electron;
  const page = win.webContents;
  const run = code => page.executeJavaScript(code, true);
  const wait = async condition => {
    const end = Date.now() + 12000;
    const check = typeof condition === 'function' ? condition : () => run(condition);
    while (!await check()) {
      if (Date.now() > end) throw Error('等待超时 ' + condition + '，当前窗口 ' +
        await run('document.title + " " + document.body.innerText.slice(0, 400)'));
      await pause(35);
    }
  };
  const click = selector => run('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const titled = name => 'document.title.startsWith(' + JSON.stringify(name) + ')';
  const title = file => titled(path.basename(file));
  const edit = async () => {
    await click('button[title="内置乐器合成"]');
    await wait(titled('*'));
  };
  let answer = 2;
  let prompts = 0;
  dialog.showMessageBox = async (_, options) => {
    assert.deepEqual(options.buttons, ['保存', '放弃', '取消']);
    prompts++;
    return { response: answer };
  };
  if (stage === 'seed') {
    assert(!app.hasSingleInstanceLock());
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: first });
    await wait('document.querySelector(".empty-stage-actions .btn-secondary")');
    await click('.empty-stage-actions .btn-secondary');
    await wait(titled('*'));
    await click('button[title="保存工程 (Ctrl+S)"]');
    await wait(title(first));
    copyFileSync(first, second);
    return;
  }
  if (stage === 'later' || stage === 'restore') {
    await wait('document.querySelector(".project-recovery[open]")');
    assert(await run(titled('未命名工程')));
    if (stage === 'later') {
      await click('.project-recovery .panel-section-header button');
      await wait('!document.querySelector(".project-recovery[open]")');
      await wait(title(first));
    } else {
      await click('.recovery-entry .btn-primary');
      await wait(titled('* 恢复副本'));
      // 主动恢复优先于启动文件。下一次独立请求才应触发保存保护。
      assert.equal(prompts, 0);
      await launch('second', second);
      await wait(() => prompts > 0);
      assert.equal(prompts, 1);
      assert(await run(titled('* 恢复副本')));
    }
    return;
  }
  await wait(title(first));
  assert(app.hasSingleInstanceLock());
  await wait('document.querySelector(".alphatab-host svg")');
  const original = content(first);
  await edit();
  await launch('second');
  assert.equal(prompts, 0);
  await launch('second', second);
  await wait(() => prompts > 0);
  assert.equal(prompts, 1);
  assert(await run(titled('* ' + path.basename(first))));
  assert.equal(content(first), original);
  answer = 0;
  await launch('second', path.basename(second));
  await wait(title(second));
  assert.equal(prompts, 2);
  assert.equal(JSON.parse(content(first)).snapshot.sound.enabled, false);
  await edit();
  answer = 1;
  await click('.export-open');
  await wait('document.querySelector(".export-dialog[open]")');
  await launch('second', first);
  assert.equal(prompts, 2);
  assert(await run(titled('* ' + path.basename(second))));
  await click('button[aria-label="关闭导出"]');
  await wait(title(first));
  assert.equal(prompts, 3);
  assert.equal(content(second), original);
  await run(`window.score2videoApi.writeRecovery({
    projectId: crypto.randomUUID(), title: '恢复副本', target: null, contentJson: ${JSON.stringify(original)}
  })`);
}

async function testLaunch() {
  await launch('seed');
  await launch('cold', first);
  console.log('双击冷启动、已有窗口取消与保存、导出对话框优先和放弃通过');
  await launch('later', first);
  await launch('restore', first);
  console.log('恢复副本优先与稍后处理通过');
}

if (!process.versions.electron) {
  testLaunch().then(() => {
    // 只回收本次父进程新建的临时目录，失败时保留现场。
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }).catch(error => { console.error(error, profile); process.exitCode = 1; });
} else {
  const { app } = electron;
  const stage = process.argv[2];
  app.setPath('userData', profile);
  process.env.PORTABLE_EXECUTABLE_DIR = profile;
  const fail = error => { console.error(stage, error); app.exit(1); };
  setTimeout(() => fail('启动超时'), 45000);
  app.once('browser-window-created', (_, win) => {
    if (stage === 'second') return fail('重复创建了窗口');
    win.hide();
    win.setFocusable(false);
    win.on('show', () => win.hide());
    win.webContents.setBackgroundThrottling(false);
    win.webContents.setAudioMuted(true);
    win.webContents.once('did-finish-load', () => testWindow(win, stage).then(() => app.exit(0), fail));
  });
  require('..');
}
