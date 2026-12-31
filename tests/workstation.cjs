// 生产入口真实读写、启动声音引擎。仅替换系统对话框，全部文件放进本轮独立测试目录。
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');
const profile = mkdtempSync(path.join(__dirname, '../out/desktop-'));
process.env.PORTABLE_EXECUTABLE_DIR = profile;
app.setPath('userData', profile);

let saves = 0;
let confirms = 0;
const target = id => path.join(profile, '演奏 ' + id + '.s2v');
// 生成单声道参考音，不依赖用户录音或系统编解码工具。
function recording() {
  const file = path.join(profile, '录音.wav');
  const rate = 48000;
  const samples = require('./desktop/alignment.cjs').fixture(rate);
  const data = Buffer.alloc(44 + samples.length * 2);
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(data.length - 44, 40);
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.round(30000 * samples[i]), 44 + 2 * i);
  writeFileSync(file, data);
  return file;
}
let selected = target(1);
dialog.showSaveDialog = async () => ({ canceled: false, filePath: target(++saves) });
let lastPicker;
dialog.showOpenDialog = async (_, options) => {
  lastPicker = options;
  return { canceled: false, filePaths: [selected] };
};
dialog.showMessageBox = async () => ({ response: ++confirms === 1 ? 2 : 1 });

function fail(error) {
  console.error('桌面验证失败', error);
  app.exit(1);
}
const recovery = process.argv.includes('--recovery');
setTimeout(() => fail('超时'), recovery ? 115000 : 55000);
app.once('browser-window-created', (_, win) => {
  const page = win.webContents;
  page.setAudioMuted(true);
  // 测试窗口被其他窗口遮挡时也需要逐帧读取时间码。
  page.setBackgroundThrottling(false);
  page.on('console-message', event => {
    if (event.level === 'error') console.error(event.message);
  });
  const unexpectedExit = (_, info) => fail(info.reason);
  page.on('render-process-gone', unexpectedExit);
  page.once('did-finish-load', async () => {
    const run = code => page.executeJavaScript(code, true);
    const wait = (code, timeout = 10000) => run(`(async () => {
      const until = Date.now() + ${timeout};
      while (!(${code})) {
        if (Date.now() > until) throw new Error('等待超时 ' + ${JSON.stringify(code)} + ' ' +
          [document.visibilityState, window.meters?.[0]?.context.state, window.meters?.[0]?.context.currentTime] +
          ' ' + document.body.innerText.slice(-600));
        await new Promise(r => setTimeout(r, ${timeout > 10000 ? 500 : 30}));
      }
    })()`);
    const click = selector => run('document.querySelector(' + JSON.stringify(selector) + ').click()');
    const key = (k,shift=false) => run(`window.dispatchEvent(new KeyboardEvent('keydown', {
      ctrlKey:true, shiftKey:${shift}, key:'${k}'
    }))`);
    try {
      assert(page.getURL().startsWith('file:'));
      await wait('document.querySelector(".empty-stage-actions .btn-secondary")');
      if (!recovery) {
        // 独立配置中预置一个负值，重载后应自动读入，不能随打开或保存工程改变。
        await run("localStorage.setItem('score2video.previewSyncMs', '-35')");
        await new Promise(resolve => {
          page.once('did-finish-load', resolve);
          page.reload();
        });
        await wait('document.querySelector(".empty-stage-actions .btn-secondary")');
        await require('./desktop/output.cjs')(page);
        await require('./desktop/calibration.cjs')({ run, click, wait }, false);
      }
      await click('.empty-stage-actions .btn-secondary');
      await wait('document.querySelector(".alphatab-host svg") && document.title.startsWith("*")');
      if (recovery) {
        await require('./desktop/recovery.cjs')({ page, run, click, wait, key, target, unexpectedExit });
        return app.exit(0);
      }
      await key('s');
      await wait('document.title.startsWith("演奏 1.s2v")');
      const original = JSON.parse(readFileSync(target(1), 'utf8'));
      assert.equal(original.version, 6);
      assert(original.scoreSource.embedded.length > 100);

      await run(`document.querySelector('.timeline-play-btn').click()`);
      await wait('!document.querySelector(".timeline-meter-pill").innerText.includes("预备拍") && document.querySelector(".timeline-timecode strong").innerText.includes("00:00.")');
      await click('.timeline-play-btn');
      await wait(`!document.querySelector('button[title^="暂停后在游标处"]').disabled`);
      await click('button[title^="暂停后在游标处"]');
      await wait('document.querySelector("dialog[open] .position-result strong")');
      await click('dialog[open] .btn-primary');
      await wait('document.querySelector(".timeline-meter-pill").innerText.includes("停留")');
      await key('z');
      await wait('!document.title.startsWith("*")');
      await click('button[title="回到工程起点"]');
      console.log('停留区间添加、时钟状态与撤销通过');
      await click('.inspector-header nav button:nth-child(3)');
      await wait('document.querySelectorAll(".mixer-channel").length === 3 && document.querySelector(".bank-picker").innerText.includes("自动")');
      assert.equal(await run('document.querySelector(".preview-sync input")?.value'), '-35');
      await require('./desktop/withFocus.cjs')(page, async () => {
        await run(`{
          const el = document.querySelector('.preview-sync input');
          el.focus();
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '247');
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        }`);
        await wait('document.querySelector(".preview-sync input").value === "247" && localStorage.getItem("score2video.previewSyncMs") === "247"');
      });
      await click('.preview-sync button:last-child');
      await wait('localStorage.getItem("score2video.previewSyncMs") === "257"');
      await click('.preview-reset');
      await wait('document.querySelector(".preview-sync input").value === "0" && localStorage.getItem("score2video.previewSyncMs") === "0"');
      assert(!await run('document.title.startsWith("*")'));
      console.log('本机预览校准读入、精确输入、步进和归零均通过，未改变工程状态');
      await click('.mix-mute');
      await wait('document.title.startsWith("*")');
      await key('z');
      await wait('!document.title.startsWith("*") && document.querySelector(".mix-mute").ariaPressed === "false"');
      await key('y');
      await wait('document.querySelector(".mix-mute").ariaPressed === "true"');
      await key('s');
      await wait('!document.title.startsWith("*")');
      assert.equal(saves, 1);
      assert.equal(JSON.parse(readFileSync(target(1), 'utf8')).snapshot.sound.tracks[0].mute, true);
      await click('.mix-mute');
      await key('s', true);
      await wait('document.title.startsWith("演奏 2.s2v")');
      assert.equal(saves, 2);
      await key('o');
      await wait('document.title.startsWith("演奏 1.s2v")');
      await click('.inspector-header nav button:nth-child(3)');
      await wait('document.querySelector(".mix-mute")?.ariaPressed === "true"');
      console.log('内嵌原谱、首次与原地保存、另存为、重开、星号、混音撤销均通过');

      await click('.timeline-play-btn');
      await wait('document.querySelector(".timeline-timecode strong").innerText.startsWith("-") && window.audible()');
      await wait('document.querySelector(".timeline-timecode strong").innerText.startsWith("00:00.") && window.audible()');
      await click('.timeline-play-btn');
      await wait('!window.audible()');
      console.log('真实音频输出通过，预备拍和正谱均发声，暂停后静音');
      selected = recording();
      await click('.inspector-header nav button:first-child');
      await wait('document.body.innerText.includes("导入外部音频")');
      await run('[...document.querySelectorAll("button")].find(el => el.innerText.includes("导入外部音频")).click()');
      const synth = 'button[title="内置乐器合成"]';
      const metronome = 'button[title^="曲中节拍声"]';
      await wait(`document.querySelector('${synth}').ariaPressed === 'false' && document.querySelector('.audio-card-head')`);
      await click(synth);
      await click(metronome);
      await key('s');
      await wait('!document.title.startsWith("*")');
      await require('./desktop/alignment.cjs').checkAlignment({ run, click, wait, key, win });
      const saved = JSON.parse(readFileSync(target(1), 'utf8')).snapshot;
      assert.equal(saved.sound.songMode, 'both');
      assert.equal(saved.sound.enabled, true);
      assert.equal(saved.externalAudio.fingerprint.length, 64);
      selected = target(1);
      await key('n');
      await wait('document.querySelector(".empty-stage-actions")');
      assert.equal(await run('document.querySelector(".empty-stage-actions .import-score").innerText.trim()'), '导入曲谱或工程文件');
      await click('.empty-stage-actions .import-score');
      await wait('document.querySelector(".audio-card-head") && document.querySelector(".alphatab-host svg")');
      assert(['s2v', 'gp', 'gp5', 'musicxml', 'mxl'].every(ext => lastPicker.filters[0].extensions.includes(ext)));
      assert(await run('document.title.startsWith("演奏 1.s2v")'));
      console.log('首页混合选择器打开含录音的工程，曲谱与工程均在默认筛选中');
      await click('.timeline-play-btn');
      await wait('window.activeOutputs() === 2');
      await require('./desktop/calibration.cjs')({ run, click, wait }, true);
      console.log('录音首次导入、快捷开关、保存重开、录音与合成双路输出和曲中节拍设置通过');
      await require('./desktop/unassigned.cjs')({
        profile, run, click, wait, key, selectFile: file => { selected = file; }
      });
      await wait('document.title.startsWith("*")');
      win.close();
      await new Promise(r => setTimeout(r,300));
      assert.equal(confirms, 1);
      assert(!win.isDestroyed());
      win.once('closed', () => {
        assert.equal(confirms,2);
        console.log('关闭时取消与放弃通过');
        app.exit(0);
      });
      win.close();
    } catch (error) { fail(error); }
  });
});
require('..');
