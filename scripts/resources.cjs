const fs = require('node:fs');
const path = require('node:path');
const project = require('../package.json');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(file, 'utf8').trim();

// 只读本地已安装的组件。关于页不依赖网络，打包时也不临时下载其他编码器。
function encoderFiles() {
  const exe = process.env.S2V_FFMPEG || (process.env.PATH || '').split(path.delimiter)
    .filter(Boolean).map(dir => path.join(dir, 'ffmpeg.exe')).find(file => fs.existsSync(file));
  if (!exe || !path.isAbsolute(exe) || !fs.existsSync(exe)) return;
  const folder = path.resolve(path.dirname(exe), '..');
  const license = path.join(folder, 'LICENSE');
  const info = path.join(folder, 'README.txt');
  if (!fs.existsSync(license) || !fs.existsSync(info)) return;
  const metadata = read(info);
  const version = /^Version:\s*(\S+)/m.exec(metadata)?.[1];
  const source = /^Source Code:\s*(https:\/\/\S+)/m.exec(metadata)?.[1];
  if (!version || !source || !/^License:\s*GPL v3\s*$/m.test(metadata)) return;
  return { exe, info, license, version, source };
}

function packageInfo(name, from) {
  let directory = path.dirname(require.resolve(name, { paths: [from] }));
  while (directory !== path.dirname(directory)) {
    const file = path.join(directory, 'package.json');
    if (fs.existsSync(file)) {
      const pkg = JSON.parse(read(file));
      if (pkg.name === name) return { directory, pkg };
    }
    directory = path.dirname(directory);
  }
  throw Error('找不到组件信息 ' + name);
}

function appInfo() {
  const notices = [];
  const seen = new Set();
  function component(name, from) {
    const { directory, pkg } = packageInfo(name, from);
    const key = name + '@' + pkg.version;
    if (seen.has(key)) return;
    seen.add(key);
    const source = (pkg.repository?.url || pkg.repository || pkg.homepage || '')
      .replace(/^git\+/, '').replace(/\.git$/, '');
    // saxes 的发布包不含许可原文，使用相同版本上游仓库的 LICENSE。
    const license = name === 'saxes' ? path.join(root, 'licenses', 'saxes-' + pkg.version + '.txt')
      : path.join(directory, 'LICENSE');
    let text = read(license);
    if (name === '@coderline/alphatab') {
      const code = read(path.join(directory, 'dist/alphaTab.core.mjs'));
      text = code.slice(0, code.indexOf('*/') + 2) + '\n\n' + text;
    }
    notices.push({ name, version: pkg.version, license: pkg.license, source, text });
    // Electron 的 npm 下载工具不会进入桌面程序，Chromium 自带独立声明。
    if (name !== 'electron') {
      for (const dep of Object.keys(pkg.dependencies || {})) component(dep, directory);
    }
  }
  for (const name of ['@coderline/alphatab', 'spessasynth_core', 'electron', ...Object.keys(project.dependencies)]) {
    component(name, root);
  }
  const encoder = encoderFiles();
  if (encoder) notices.unshift({
    name: 'FFmpeg', version: encoder.version, license: 'GPL-3.0',
    source: 'FFmpeg 开发团队 · Windows 构建来自 https://www.gyan.dev/ffmpeg/builds/\n' + encoder.source,
    text: read(encoder.license)
  });
  notices.unshift({
    name: 'MuseScore_General', version: '0.2', license: 'MIT', source: 'S. Christian Collins · https://musescore.org',
    text: read(path.join(root, 'src/renderer/public/builtin/MuseScore_General_LICENSE.txt'))
  }, {
    name: 'Bravura', license: 'OFL-1.1', source: 'Steinberg Media Technologies · https://github.com/steinbergmedia/bravura',
    text: read(path.join(root, 'node_modules/@coderline/alphatab/dist/font/Bravura-OFL.txt'))
  });
  return { version: project.version, license: read(path.join(root, 'LICENSE')), notices };
}

module.exports = { appInfo, encoderFiles };
