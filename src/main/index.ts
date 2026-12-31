import path from 'node:path';
import { registerExports } from './export/handlers';
import type { BankLibrary } from './banks/library';
import { app, BrowserWindow, dialog } from 'electron';
import { registerBankHandlers } from './bankHandlers';
import { registerIpcHandlers } from './ipcHandlers';
import { prepareProjectLaunch } from './projectLaunch';
import { configureRuntime, type Runtime } from './runtime';
import { monitorRenderer } from './rendererExit';

let mainWindow: BrowserWindow | null = null;

/**
 * 创建 Score2Video 主窗口并加载开发服务或离线打包页面
 */
function createMainWindow(
  banks: BankLibrary, { renderer, devUrl }: Runtime, connect: (target: BrowserWindow) => void
): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#111318',
    title: 'Score2Video',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  // 隐藏默认顶部英文菜单栏，保持工作区简洁
  mainWindow.removeMenu();
  connect(mainWindow);
  registerExports(mainWindow, banks, renderer);
  monitorRenderer(mainWindow);

  if (devUrl) void mainWindow.loadURL(devUrl);
  else void mainWindow.loadFile(path.join(renderer, 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function start() {
  let runtime: Runtime;
  try {
    runtime = configureRuntime(app);
  } catch {
    dialog.showErrorBox('便携配置无法创建', '请将便携包完整解压到可写目录，再启动 Score2Video。');
    return app.quit();
  }
  const connect = prepareProjectLaunch(app);
  if (!connect) return app.quit();
  void app.whenReady().then(() => {
    const banks = registerBankHandlers(runtime.renderer, runtime.portable);
    registerIpcHandlers(() => mainWindow);
    createMainWindow(banks, runtime, connect);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow(banks, runtime, connect);
    });
  });
}

start();
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
