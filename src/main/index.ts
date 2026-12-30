import path from 'node:path';
import { registerExports } from './export/handlers';
import type { ExportSession } from './export/session';
import type { BankLibrary } from './banks/library';
import { app, BrowserWindow, dialog } from 'electron';
import { IPC_CHANNELS } from '@shared/ipcTypes';
import { registerBankHandlers } from './bankHandlers';
import { registerIpcHandlers } from './ipcHandlers';
import { prepareProjectLaunch } from './projectLaunch';
import { monitorRenderer } from './rendererExit';

let mainWindow: BrowserWindow | null = null;

// 主进程拦截系统关闭。渲染进程确认后才放行一次，重复点关闭只弹一个确认框。
function protectClose(window: BrowserWindow, session: ExportSession) {
  let ready = false;
  let pending = false;
  let approved = false;
  const events = window.webContents.ipc;
  events.on(IPC_CHANNELS.CLOSE_READY, () => { ready = true; });
  async function finish(allow: boolean) {
    if (!pending) return;
    if (!allow) { pending = false; return; }
    await session.stop();
    approved = true;
    if (!window.isDestroyed()) window.close();
  }
  events.on(IPC_CHANNELS.CLOSE_RESPONSE, (_, allow) => { void finish(allow === true); });
  window.webContents.on('render-process-gone', () => { ready = pending = false; });
  window.on('close', async event => {
    if (approved || (!ready && !session.busy)) return;
    event.preventDefault();
    if (pending) return;
    pending = true;
    if (session.busy) {
      const result = await dialog.showMessageBox(window, {
        type: 'question', message: '导出还在进行，确定要关闭吗？',
        detail: '关闭会停止当前导出并清理临时文件，原有文件将保留。',
        buttons: ['继续导出', '停止导出并关闭'], defaultId: 0, cancelId: 0
      });
      if (result.response !== 1) return void finish(false);
    }
    if (ready) window.webContents.send(IPC_CHANNELS.CLOSE_REQUEST);
    else await finish(true);
  });
}

/**
 * 创建 Score2Video 主窗口并加载开发服务或离线打包页面
 */
function createMainWindow(banks: BankLibrary, renderer: string): void {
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
  connectProjectLaunch?.(mainWindow);
  protectClose(mainWindow, registerExports(mainWindow, banks, renderer));
  monitorRenderer(mainWindow);

  const rendererUrl = process.env['ELECTRON_RENDERER_URL'];
  if (rendererUrl) {
    void mainWindow.loadURL(rendererUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const connectProjectLaunch = prepareProjectLaunch(app);
if (!connectProjectLaunch) app.quit();
else app.whenReady().then(() => {
  const renderer = process.env.ELECTRON_RENDERER_URL
    ? path.join(app.getAppPath(), 'src/renderer/public') : path.join(__dirname, '../renderer');
  const banks = registerBankHandlers(renderer);
  registerIpcHandlers(() => mainWindow);
  createMainWindow(banks, renderer);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow(banks, renderer);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
