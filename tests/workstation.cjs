// 生产入口真实读写、启动声音引擎。仅替换系统对话框，全部文件放进本轮独立测试目录。
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync } = require('node:fs');
const path = require('node:path');
const profile = mkdtempSync(path.join(__dirname, '../out/desktop-'));
process.env.PORTABLE_EXECUTABLE_DIR = profile;
app.setPath('userData', profile);

let saves = 0;
let confirms = 0;
const target = id => path.join(profile, '演奏 ' + id + '.s2v');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: target(++saves) });
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [target(1)] });
dialog.showMessageBox = async () => ({ response: ++confirms === 1 ? 2 : 1 });

function fail(error) {
  console.error('桌面验证失败', error);
  app.exit(1);
}
setTimeout(() => fail('超时'), 55000);
app.once('browser-window-created', (_, win) => {
  const page = win.webContents;
  page.setAudioMuted(true);
  page.on('console-message', event => {
    if (event.level === 'error') console.error(event.message);
  });
  page.once('render-process-gone', (_, info) => fail(info.reason));
  page.once('did-finish-load', async () => {
    const run = code => page.executeJavaScript(code, true);
    const wait = code => run(`(async () => {
      const until = Date.now() + 10000;
      while (!(${code})) {
        if (Date.now() > until) throw new Error('等待超时 ' + ${JSON.stringify(code)} + ' ' + document.body.innerText.slice(-600));
        await new Promise(r => setTimeout(r, 30));
      }
    })()`);
    const click = selector => run('document.querySelector(' + JSON.stringify(selector) + ').click()');
    const key = (k,shift=false) => run(`window.dispatchEvent(new KeyboardEvent('keydown', {
      ctrlKey:true, shiftKey:${shift}, key:'${k}'
    }))`);
    try {
      assert(page.getURL().startsWith('file:'));
      await wait('document.querySelector(".empty-stage-actions .btn-secondary")');
      await click('.empty-stage-actions .btn-secondary');
      await wait('document.querySelector(".alphatab-host svg") && document.title.startsWith("*")');
      await key('s');
      await wait('document.title.startsWith("演奏 1.s2v")');
      const original = JSON.parse(readFileSync(target(1), 'utf8'));
      assert.equal(original.version, 4);
      assert(original.scoreSource.embedded.length > 100);
      await click('.inspector-header nav button:nth-child(3)');
      await wait('document.querySelectorAll(".mixer-channel").length === 3 && document.querySelector(".bank-picker").innerText.includes("自动")');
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

      // 监听真实 Web Audio 输出端的波形。测试窗口静音，不修改系统设备音量。
      await run(`{
        window.meters = [];
        const connect = AudioNode.prototype.connect;
        AudioNode.prototype.connect = function (destination, ...args) {
          if (destination === this.context.destination) {
            const meter = this.context.createAnalyser();
            meter.fftSize = 4096;
            connect.call(this, meter);
            window.meters.push(meter);
          }
          return connect.call(this, destination, ...args);
        };
        window.audible = () => meters.some(m => {
          const data = new Float32Array(m.fftSize);
          m.getFloatTimeDomainData(data);
          return data.some(x => Math.abs(x) > 0.0001);
        });
        void 0;
      }`);
      await click('.timeline-play-btn');
      await wait('document.querySelector(".timeline-timecode strong").innerText.startsWith("-") && window.audible()');
      await wait('document.querySelector(".timeline-timecode strong").innerText.startsWith("00:00.") && window.audible()');
      await click('.timeline-play-btn');
      await wait('!window.audible()');
      console.log('真实音频输出通过，预备拍和正谱均发声，暂停后静音');
      await click('.mix-solo');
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
