const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Arch, Platform, build } = require('electron-builder');
const { encoderFiles } = require('./resources.cjs');
const windowsIcon = require('./windows-icon.cjs');
const { name, version, description, license, author, main } = require('../package.json');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'out');
const release = path.join(root, 'release');
const base = 'Score2Video-' + version;
const setup = base + '-Setup-x64.exe';
const portable = base + '-Portable-x64.zip';

async function copy(source, target) {
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.copyFile(source, target);
}

// 打包根目录只含应用运行所需的文件。测试工程、用户文件、额外音色和构建工具不会被遍历。
async function stageApp(directory) {
  await fs.mkdir(directory);
  await fs.writeFile(path.join(directory, 'package.json'),
    JSON.stringify({ name, version, description, license, author, main }));
  const files = [
    'main/index.js', 'main/exportWorker.js', 'main/rasterWorker.js',
    'preload/index.js', 'renderer/index.html', 'renderer/mark.svg',
    'renderer/builtin/MuseScore_General.sf3', 'renderer/builtin/MuseScore_General_LICENSE.txt',
    'renderer/font/Bravura.otf', 'renderer/font/Bravura.woff2', 'renderer/font/Bravura-OFL.txt'
  ];
  for (const dir of ['main/chunks', 'renderer/assets']) {
    for (const entry of await fs.readdir(path.join(output, dir))) {
      if (/\.(js|css)$/.test(entry)) files.push(dir + '/' + entry);
    }
  }
  for (const file of files) await copy(path.join(output, file), path.join(directory, 'out', file));
}

async function stageResources(directory, encoder) {
  // Electron 的工具进程需从真实磁盘加载 Skia 原生库与独立编码器。
  await fs.rm(path.join(directory, 'default_app.asar'), { force: true });
  const js = path.dirname(require.resolve('@napi-rs/canvas'));
  const native = require.resolve('@napi-rs/canvas-win32-x64-msvc', { paths: [js] });
  const canvas = path.join(directory, 'node_modules/@napi-rs/canvas');
  for (const file of ['index.js', 'js-binding.js', 'geometry.js', 'load-image.js', 'LICENSE']) {
    await copy(path.join(js, file), path.join(canvas, file));
  }
  await copy(native, path.join(canvas, path.basename(native)));
  await copy(encoder.exe, path.join(directory, 'tools/ffmpeg.exe'));
  const licenses = path.join(directory, 'licenses');
  await copy(encoder.license, path.join(licenses, 'FFmpeg-GPL.txt'));
  await copy(encoder.info, path.join(licenses, 'FFmpeg-build.txt'));
  await copy(path.join(root, 'LICENSE'), path.join(licenses, 'Score2Video.txt'));
  const alpha = path.join(root, 'node_modules/@coderline/alphatab');
  await copy(path.join(alpha, 'dist/alphaTab.core.mjs'), path.join(licenses, 'alphaTab.core.mjs'));
  await copy(path.join(alpha, 'LICENSE'), path.join(licenses, 'alphaTab-MPL.txt'));
  const change = '@coderline__alphatab@' + JSON.parse(await fs.readFile(path.join(alpha, 'package.json'), 'utf8')).version + '.patch';
  await copy(path.join(root, 'patches', change), path.join(licenses, change));
}

async function packageWindows(stage, encoder) {
  const app = path.join(stage, 'app');
  const dist = path.join(stage, 'dist');
  const icon = path.join(stage, 'mark.ico');
  await stageApp(app);
  await windowsIcon(path.join(app, 'out/renderer/mark.svg'), icon);
  await build({
    targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
    publish: 'never',
    config: {
      appId: 'io.github.sricottlyu.score2video',
      productName: 'Score2Video',
      directories: { app, output: dist, buildResources: stage },
      electronVersion: require('electron/package.json').version,
      electronDist: path.dirname(require('electron')),
      electronLanguages: ['zh-CN', 'en-US'],
      // JS 已在 Vite 中打包，原生库在 afterPack 单独复制。禁止回退扫描仓库的 node_modules。
      beforeBuild: async () => false,
      publish: null,
      asar: true,
      // 建索引时需要按位置读取音源。独立存放即可沿用应用路径，避免 Electron 打开归档成员时另写临时副本。
      asarUnpack: ['out/renderer/builtin/*.sf3'],
      files: ['package.json', 'out/**/*'],
      afterPack: context => stageResources(path.join(context.appOutDir, 'resources'), encoder),
      win: { icon, signExecutable: false },
      fileAssociations: [{ ext: 's2v', name: 'Score2Video.Project', description: 'Score2Video 工程', role: 'Editor' }],
      nsis: {
        artifactName: setup, oneClick: false, perMachine: false, allowElevation: false, packElevateHelper: false, differentialPackage: false,
        allowToChangeInstallationDirectory: true, deleteAppDataOnUninstall: false,
        installerLanguages: ['zh_CN', 'en_US'], runAfterFinish: false
      }
    }
  });

  // 安装器生成后才添加便携标志，确保安装版始终使用系统的用户目录。
  const folder = path.join(stage, 'Score2Video');
  await fs.rename(path.join(dist, 'win-unpacked'), folder);
  await fs.writeFile(path.join(folder, 'portable.flag'), 'Score2Video\n');
  execFileSync('tar.exe', ['-a', '-cf', path.join(dist, portable), '-C', stage, 'Score2Video'], { windowsHide: true });
  await fs.mkdir(release, { recursive: true });
  for (const file of [setup, portable]) {
    await fs.rename(path.join(dist, file), path.join(release, file));
    console.log('已生成', path.join(release, file));
  }
}

async function run() {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('请在 Windows x64 上构建。');
  const encoder = encoderFiles();
  if (!encoder) throw Error('需要包含 LICENSE 和 README.txt 的 Gyan 版 FFmpeg，请设置 S2V_FFMPEG 指向 bin/ffmpeg.exe。');
  const actual = execFileSync(encoder.exe, ['-version'], { encoding: 'utf8', windowsHide: true });
  if (!actual.startsWith('ffmpeg version ' + encoder.version + ' ') || actual.includes('--enable-nonfree')) {
    throw Error('FFmpeg 与构建说明不符或包含禁止再分发的组件。');
  }
  const stage = await fs.mkdtemp(path.join(output, 'package-'));
  try {
    await packageWindows(stage, encoder);
  } finally {
    if (path.dirname(stage) === output) await fs.rm(stage, { recursive: true, force: true, maxRetries: 4 });
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
