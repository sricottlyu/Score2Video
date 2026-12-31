// 只启动解包后的程序。使用空配置、系统最小 PATH、禁网渲染页和隔离的保存对话框。
const { _electron } = require('playwright-core');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { unpack } = require('./desktop/windowsPackages.cjs');

const output = path.resolve(__dirname, '../out');
const root = fs.mkdtempSync(path.join(output, 'installed-'));
const project = path.join(root, '离线 短谱.s2v');

function environment(profile) {
  const env = {};
  for (const key of ['SystemRoot', 'WINDIR', 'SystemDrive', 'COMSPEC', 'PATHEXT', 'PROCESSOR_ARCHITECTURE']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return {
    ...env, Path: path.join(env.SystemRoot, 'System32'), TEMP: profile, TMP: profile, USERPROFILE: profile,
    APPDATA: profile, LOCALAPPDATA: profile, S2V_FFMPEG: path.join(root, '不存在.exe'),
    ELECTRON_RENDERER_URL: 'http://127.0.0.1:1/', PORTABLE_EXECUTABLE_DIR: path.join(root, '错误目录')
  };
}

function checkMedia(exe, file, alpha) {
  const decode = args => execFileSync(exe, ['-v', 'error', '-i', file, ...args, 'pipe:1'],
    { windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
  const buffer = decode(['-vn', '-f', 'f32le']);
  const samples = new Float32Array(buffer.buffer, buffer.byteOffset, buffer.length / 4);
  assert(samples.length >= 48000 && samples.some(n => Math.abs(n) > .001), '打包版未使用内置音源合成');
  const video = decode(['-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba']);
  assert.equal(video.length, 640 * 360 * 4);
  const alphaByte = video[3];
  assert(alpha ? alphaByte < 3 : alphaByte === 255);
  let ink = 0;
  for (let i = 0; i < video.length; i += 4) {
    if (video[i] < 120 && video[i + 3] > 200) ink++;
  }
  assert(ink > 400, '未生成有效谱面');
}

async function exercise(folder, portable) {
  const label = portable ? '便携版' : '安装版';
  const profile = path.join(root, label + '配置');
  const file = path.join(root, label + (portable ? '.mp4' : '.mov'));
  fs.mkdirSync(profile);
  const app = await _electron.launch({
    executablePath: path.join(folder, 'Score2Video.exe'), cwd: folder, timeout: 30000,
    args: portable ? [] : ['--user-data-dir=' + profile, project],
    env: environment(profile)
  });
  try {
    const page = await app.firstWindow({ timeout: 20000 });
    page.setDefaultTimeout(18000);
    page.on('pageerror', error => console.error(error.message));
    page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text().slice(0, 380)); });
    await page.context().setOffline(true);
    const state = await app.evaluate(({ app, BrowserWindow, dialog }, { project, file }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.hide();
      win.webContents.setBackgroundThrottling(false);
      win.webContents.setAudioMuted(true);
      dialog.showSaveDialog = async (_, options) => ({
        canceled: false, filePath: options.filters[0].extensions[0] === 's2v' ? project : file
      });
      return { packaged: app.isPackaged, data: app.getPath('userData'), archive: app.getAppPath() };
    }, { project, file });
    assert(state.packaged);
    assert.equal(state.data, portable ? path.join(folder, 'Data') : profile);
    assert.equal(state.archive, path.join(folder, 'resources/app.asar'));
    const click = selector => page.locator(selector).click();
    await click('.about-open');
    await page.locator('.about-notices').waitFor();
    const notices = await page.locator('.about-notices').textContent();
    for (const name of ['MuseScore_General', 'Bravura', 'FFmpeg', 'GNU GENERAL PUBLIC LICENSE', 'alphaTab', 'spessasynth_core']) {
      assert(notices.includes(name), '缺少许可 ' + name);
    }
    await click('.about-dialog button');
    if (portable) await click('.empty-stage-actions .btn-secondary');
    else await page.waitForFunction(() => document.title.startsWith('离线 短谱.s2v'));
    await page.locator('.alphatab-host svg').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert(await page.evaluate(() => [...document.fonts].some(f => f.family.includes('Bravura') && f.status === 'loaded')));
    assert(fs.existsSync(portable ? path.join(folder, 'SoundFonts') : path.join(profile, 'Score2Video/SoundFonts')));
    await click('.export-open');
    await page.locator('.export-dialog[open]').waitFor();
    const field = name => page.locator('.export-dialog [name="' + name + '"]');
    const number = async (name, value) => {
      await field(name).fill(String(value));
      await field(name).blur();
    };
    if (portable) {
      await click('.export-range .segmented-control button:nth-child(2)');
      await number('start', 0);
      await number('end', .6);
      await number('width', 640);
      await number('height', 360);
      await field('fps').selectOption('30');
    } else {
      await click('.export-dialog [aria-label="画面模式"] button:nth-child(2)');
      await field('compact').uncheck();
      await field('source').selectOption('synth');
      await field('heightMode').selectOption('fixed');
      await number('stripHeight', 180);
    }
    await click('.export-submit');
    const job = page.locator('.export-job:is([data-state=completed],[data-state=failed])');
    await job.waitFor({ timeout: 60000 });
    assert.equal(await job.getAttribute('data-state'), 'completed', await job.innerText());
    checkMedia(path.join(folder, 'resources/tools/ffmpeg.exe'), file, !portable);
    if (portable) {
      await page.keyboard.press('Control+s');
      await page.waitForFunction(() => document.title.startsWith('离线 短谱.s2v'));
      assert(fs.existsSync(project));
    }
    console.log(label + '离线排谱、字体、许可、音源与实际导出通过', path.basename(file), fs.statSync(file).size);
  } catch (error) {
    const page = app.windows()[0];
    if (page && !page.isClosed()) {
      console.error((await page.locator('body').innerText({ timeout: 2000 })).slice(-850));
      await page.screenshot({ path: path.join(root, label + '.png') });
    }
    throw error;
  } finally {
    await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await app.close().catch(() => {});
  }
  // 测试中的 TEMP、TMP 都指向本次的空配置。扫描和演奏内置音源不应在此遗留副本。
  assert(!fs.readdirSync(profile).some(name => /\.sf[23]$/i.test(name)), label + '在临时目录留下了音源副本');
}

async function test() {
  const { portable, installed } = unpack(root);
  await exercise(portable, true);
  await exercise(installed, false);
  assert(!fs.existsSync(path.join(root, '错误目录')));
  if (path.dirname(root) === output) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

test().catch(error => { console.error('保留现场', root, error); process.exitCode = 1; });
