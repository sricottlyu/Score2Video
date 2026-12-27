import path from 'node:path';
import { app, BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '@shared/ipcTypes';
import { registerBankHandlers } from './bankHandlers';
import { registerIpcHandlers } from './ipcHandlers';
import { monitorRenderer } from './rendererExit';

let mainWindow: BrowserWindow | null = null;

// 主进程拦截系统关闭。渲染进程确认后才放行一次，重复点关闭只弹一个确认框。
function protectClose(window: BrowserWindow) {
  let ready = false;
  let pending = false;
  let approved = false;
  const events = window.webContents.ipc;
  events.on(IPC_CHANNELS.CLOSE_READY, () => { ready = true; });
  events.on(IPC_CHANNELS.CLOSE_RESPONSE, (_, allow: boolean) => {
    if (!pending) return;
    pending = false;
    if (allow === true) {
      approved = true;
      window.close();
    }
  });
  window.webContents.on('render-process-gone', () => { ready = pending = false; });
  window.on('close', event => {
    if (!ready || approved) return;
    event.preventDefault();
    if (!pending) {
      pending = true;
      window.webContents.send(IPC_CHANNELS.CLOSE_REQUEST);
    }
  });
}

/**
 * 创建 Score2Video 主窗口并加载开发服务或离线打包页面
 */
function createMainWindow(): void {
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
  protectClose(mainWindow);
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

app.whenReady().then(() => {
  registerBankHandlers();
  registerIpcHandlers(() => mainWindow);
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
