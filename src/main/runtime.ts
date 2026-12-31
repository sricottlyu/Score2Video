import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { App } from 'electron';

export type Runtime = ReturnType<typeof configureRuntime>;

// 便携程序的位置决定配置目录和单实例锁。开发环境变量不能改写发行包的页面与资源路径。
export function configureRuntime(app: App, executable = process.execPath, env = process.env) {
  const directory = path.dirname(executable);
  const portable = app.isPackaged
    ? (existsSync(path.join(directory, 'portable.flag')) ? directory : undefined)
    : env.PORTABLE_EXECUTABLE_DIR;
  if (app.isPackaged && portable) {
    const data = path.join(portable, 'Data');
    mkdirSync(data, { recursive: true });
    app.setPath('userData', data);
    app.setPath('sessionData', data);
  }
  const devUrl = app.isPackaged ? undefined : env.ELECTRON_RENDERER_URL;
  const renderer = devUrl ? path.join(app.getAppPath(), 'src/renderer/public') : path.join(__dirname, '../renderer');
  return { renderer, devUrl, portable };
}
