import path from 'node:path';
import { EventEmitter } from 'node:events';
import type { App, BrowserWindow } from 'electron';
import { expect, it } from 'vitest';
import { IPC_CHANNELS } from '@shared/ipcTypes';
import { prepareProjectLaunch, projectFromArgs } from '../../src/main/projectLaunch';

it('忽略开关、链接和非工程参数，按发起进程的目录解析带空格的工程路径', () => {
  const root = path.resolve('测试目录');
  const ignored = ['--profile=设置.s2v', 'https://example.org/示例.s2v', '示例.s2v.bak', '演奏.gp5'];
  expect(projectFromArgs(ignored, root)).toBeNull();
  expect(projectFromArgs([...ignored, '新 工程.S2V'], root)).toBe(path.join(root, '新 工程.S2V'));
});

it('窗口挂载前和原生对话框占用期间的双击按顺序保留，页面重载不重复启动工程', () => {
  const app = Object.assign(new EventEmitter(), { isPackaged: true, requestSingleInstanceLock: () => true });
  const first = path.resolve('甲.s2v');
  const second = path.resolve('乙.s2v');
  const connect = prepareProjectLaunch(app as unknown as App, [first]);
  const received: string[] = [];
  let enabled = false;
  const page = Object.assign(new EventEmitter(), {
    ipc: new EventEmitter(),
    send: (channel: string, file: string) => {
      if (channel === IPC_CHANNELS.PROJECT_LAUNCH) received.push(file);
    }
  });
  let minimized = true;
  const window = Object.assign(new EventEmitter(), {
    isEnabled: () => enabled, webContents: page, show() {}, focus() {},
    isMinimized: () => minimized, restore: () => { minimized = false; }
  });
  app.emit('second-instance', {}, [], '', { file: second });
  connect!(window as unknown as BrowserWindow);
  expect(received).toEqual([]);
  page.ipc.emit(IPC_CHANNELS.PROJECT_LAUNCH_READY);
  expect(received).toEqual([]);
  enabled = true;
  window.emit('focus');
  expect(received).toEqual([first, second]);
  page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  app.emit('second-instance', {}, [], '', { file: path.resolve('曲谱.gp') });
  app.emit('second-instance', {}, [], '', { file: '相对路径.s2v' });
  app.emit('second-instance', {}, [], '', { file: second });
  expect(minimized).toBe(false);
  expect(received).toEqual([first, second]);
  page.ipc.emit(IPC_CHANNELS.PROJECT_LAUNCH_READY);
  expect(received).toEqual([first, second, second]);
});
