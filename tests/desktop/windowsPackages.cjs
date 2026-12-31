const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../../package.json');

const base = path.resolve(__dirname, '../../release/Score2Video-' + version);
const options = { windowsHide: true, encoding: 'utf8' };

// NSIS 内嵌一份未二次压缩的 7z 安装内容。直接提取可验证实际交付的文件，不触碰系统注册表。
function installedFiles(destination) {
  const installer = fs.readFileSync(base + '-Setup-x64.exe');
  const start = installer.indexOf(Buffer.from('377abcaf271c', 'hex'));
  assert(start > 0, '找不到 NSIS 的 7z 安装内容');
  const end = start + 32 + Number(installer.readBigUInt64LE(start + 12) + installer.readBigUInt64LE(start + 20));
  assert(end <= installer.length && end > start + 32);
  const file = path.join(destination, 'payload.7z');
  fs.writeFileSync(file, installer.subarray(start, end));
  return file;
}

function extract(file, target) {
  const entries = execFileSync('tar.exe', ['-tf', file], options).split(/\r?\n/);
  assert(entries.every(name => !path.isAbsolute(name) && !name.split(/[\\/]/).includes('..')));
  assert(!entries.some(name => /(^|[\\/])(Sample|Data|SoundFonts|\.git|\.env|AGENTS\.md|app-update\.yml|default_app\.asar|[^\\/]+\.s2v)([\\/]|$)/i.test(name)));
  fs.mkdirSync(target);
  execFileSync('tar.exe', ['-xf', file, '-C', target], options);
}

function unpack(root) {
  const zip = path.join(root, '便携包');
  const installed = path.join(root, '安装内容');
  extract(base + '-Portable-x64.zip', zip);
  extract(installedFiles(root), installed);
  const portable = path.join(zip, 'Score2Video');
  assert(fs.existsSync(path.join(portable, 'portable.flag')));
  assert(!fs.existsSync(path.join(installed, 'portable.flag')));
  for (const name of ['Score2Video.exe', 'LICENSES.chromium.html', 'resources/app.asar', 'resources/tools/ffmpeg.exe',
    'resources/app.asar.unpacked/out/renderer/builtin/MuseScore_General.sf3',
    'resources/licenses/FFmpeg-GPL.txt', 'resources/licenses/FFmpeg-build.txt', 'resources/licenses/Score2Video.txt',
    'resources/licenses/alphaTab.core.mjs', 'resources/node_modules/@napi-rs/canvas/skia.win32-x64-msvc.node']) {
    const hash = folder => createHash('sha256').update(fs.readFileSync(path.join(folder, name))).digest('hex');
    assert.equal(hash(portable), hash(installed), name);
  }
  console.log('安装内容与便携包的程序、内置音源、原生画布及编码器一致，便携标志正确');
  return { portable, installed };
}

module.exports = { unpack };
