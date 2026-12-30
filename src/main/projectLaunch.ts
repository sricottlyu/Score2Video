import path from 'node:path';
import type { App, BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '@shared/ipcTypes';

export function projectFromArgs(args: string[], cwd: string) {
  const file = args.find(arg => !arg.startsWith('-') && !/^[a-z][\w+.-]+:/i.test(arg) &&
    path.extname(arg).toLowerCase() === '.s2v');
  return file ? path.resolve(cwd, file) : null;
}

// 在设置 userData 之后、创建窗口之前请求锁。开发服务和常规回归窗口各自独立。
export function prepareProjectLaunch(app: App, args = process.argv.slice(1)) {
  if (!app.isPackaged && !args.includes('--s2v-test-launch')) return () => {};
  const file = projectFromArgs(args, process.cwd());
  // 由发起进程解析路径，避免 Chromium 改写参数或复用另一个进程的工作目录。
  if (!app.requestSingleInstanceLock({ file })) return null;
  const pending: string[] = file ? [file] : [];
  let window: BrowserWindow | null = null;
  let ready = false;

  function deliver() {
    if (!ready || !window?.isEnabled()) return;
    for (const file of pending.splice(0)) window.webContents.send(IPC_CHANNELS.PROJECT_LAUNCH, file);
  }
  app.on('second-instance', (_, _argv, _cwd, data) => {
    if (data && typeof data === 'object' && 'file' in data && typeof data.file === 'string' &&
        path.isAbsolute(data.file) && path.extname(data.file).toLowerCase() === '.s2v') {
      pending.push(data.file);
    }
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    deliver();
  });
  return (target: BrowserWindow) => {
    window = target;
    const page = target.webContents;
    const reset = () => { ready = false; };
    page.on('did-start-navigation', details => {
      if (details.isMainFrame && !details.isSameDocument) reset();
    });
    page.on('render-process-gone', reset);
    page.ipc.on(IPC_CHANNELS.PROJECT_LAUNCH_READY, () => {
      ready = true;
      deliver();
    });
    // 系统文件对话框会临时禁用父窗口，回到编辑器时再转交。
    target.on('focus', deliver);
    target.once('closed', () => { window = null; reset(); });
  };
}
