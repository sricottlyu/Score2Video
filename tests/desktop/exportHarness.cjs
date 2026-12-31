// 以真实生产入口启动，拦截系统文件对话框。所有读写均限定在本次新建的配置目录。
const { app, dialog } = require('electron');
const { mkdtempSync, readFileSync, writeFileSync, readdirSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const assert = require('node:assert/strict');

const dir = mkdtempSync(path.join(__dirname, '../../out/export-'));
app.setPath('userData', dir);
process.env.PORTABLE_EXECUTABLE_DIR = dir;
const local = name => path.join(dir, name);
const probe = file => JSON.parse(execFileSync(process.env.S2V_FFPROBE || 'ffprobe',
  ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file],
  { windowsHide: true, encoding: 'utf8' }));
const decode = args => execFileSync(process.env.S2V_FFMPEG || 'ffmpeg', ['-v', 'error', ...args],
  { windowsHide: true, maxBuffer: 128 * 1024 * 1024 });

module.exports = function testExports(suite, jobTimeout = 180000) {
  let project = local('原始工程.s2v');
  let output;
  let closeAnswer = 0;
  dialog.showSaveDialog = async (_, options) => {
    const kind = options.filters[0].extensions[0];
    if (kind === 's2v') return { canceled: false, filePath: project };
    if (output === null) return { canceled: true };
    assert.equal(path.extname(output), '.' + kind);
    return { canceled: false, filePath: output };
  };
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [project] });
  dialog.showMessageBox = async (_, opts) =>
    ({ response: opts.message.includes('导出还在进行') ? closeAnswer : 1 });
  const fail = error => { console.error('导出验证失败', dir, error); app.exit(1); };
  setTimeout(() => fail('超时'), Math.max(600000, jobTimeout * 3));
  app.once('browser-window-created', (_, win) => {
    win.hide();
    const page = win.webContents;
    page.setAudioMuted(true);
    page.setBackgroundThrottling(false);
    const run = code => page.executeJavaScript(code, true);
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    page.on('render-process-gone', (_, info) => fail(info.reason));
    page.on('console-message', event => { if (event.level === 'error') console.error(event.message); });
    const wait = async (condition, timeout = 16000) => {
      const until = Date.now() + timeout;
      while (!(await run(condition))) {
        if (Date.now() > until) throw Error(condition + ' 未满足 ' + await run('document.body.innerText.slice(0,850)'));
        await pause(60);
      }
    };
    const click = selector => run('document.querySelector(' + JSON.stringify(selector) + ').click()');
    const key = key => run("window.dispatchEvent(new KeyboardEvent('keydown', {ctrlKey:true,key:" + JSON.stringify(key) + '}))');
    const value = async (selector, value) => {
      await run(`(() => {
        const input = document.querySelector(${JSON.stringify(selector)});
        const select = input instanceof HTMLSelectElement;
        input.focus();
        Object.getOwnPropertyDescriptor(select ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')
          .set.call(input, ${JSON.stringify(String(value))});
        input.dispatchEvent(new Event(select ? 'change' : 'input', {bubbles:true}));
      })()`);
      await run('document.activeElement.blur()');
    };
    const set = (name, number) => value('.export-dialog [name="' + name + '"]', number);
    const open = async () => {
      await key('e');
      await wait('document.querySelector(".export-dialog[open] .export-submit")');
    };
    const submit = async name => {
      output = name ? local(name) : null;
      await wait('document.querySelector(".export-submit:enabled")');
      await click('.export-submit');
      if (output) await wait('!document.querySelector(".export-dialog") && document.querySelector(".export-job")');
      return output;
    };
    const finish = async (name, state = 'completed') => {
      await wait("['completed','failed','canceled'].includes(document.querySelector('.export-job')?.dataset.state)", jobTimeout);
      const job = await run("document.querySelector('.export-job').dataset.state");
      assert.equal(job, state, await run("document.querySelector('.export-job').innerText"));
      assert(!readdirSync(dir).some(f => f.startsWith('.score2video-')));
      const file = local(name);
      if (state === 'completed') {
        const data = probe(file);
        console.log(name, data.streams.map(s => s.codec_name + ' ' + s.nb_read_frames).join(', '), data.format.size);
        return { file, streams: data.streams, info: data.format };
      }
    };
    const save = async () => {
      await key('s');
      await wait('document.title.startsWith(' + JSON.stringify(path.basename(project)) + ')');
      return JSON.parse(readFileSync(project, 'utf8'));
    };
    page.once('did-finish-load', async () => {
      try {
        console.log('独立导出目录', dir);
        await wait('document.querySelector(".empty-stage-actions .btn-secondary")');
        await click('.empty-stage-actions .btn-secondary');
        await wait('document.querySelector(".alphatab-host svg") && document.title.startsWith("*")');
        const original = await save();
        const load = async (id, edit = () => {}) => {
          project = local(id + '.s2v');
          const data = structuredClone(original);
          edit(data.snapshot, data);
          writeFileSync(project, JSON.stringify(data));
          await key('o');
          await wait('document.title.startsWith(' + JSON.stringify(path.basename(project)) + ') && document.querySelector(".alphatab-host svg")');
        };
        await require('./withFocus.cjs')(page, () => suite({
          dir, local, win, page, key, click, run, pause, wait, value, set, open, submit, finish, original, load,
          save, probe, decode, closeAnswer: n => { closeAnswer = n; }
        }));
        app.exit(0);
      } catch (e) { fail(e); }
    });
  });
  require('../..');
};
