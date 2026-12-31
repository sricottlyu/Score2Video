import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { App } from 'electron';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { configureRuntime } from '../../src/main/runtime';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 's2v-runtime-'));
const executable = path.join(root, 'Score2Video.exe');
const setPath = vi.fn();
const installed = { isPackaged: true, setPath } as unknown as App;
const environment = { ELECTRON_RENDERER_URL: 'http://localhost:1111', PORTABLE_EXECUTABLE_DIR: '旧目录' };

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
afterEach(() => {
  vi.clearAllMocks();
  fs.rmSync(path.join(root, 'portable.flag'), { force: true });
});

it('安装版只使用随包页面和默认配置，不继承启动它的开发环境', () => {
  const config = configureRuntime(installed, executable, environment);
  expect(config.devUrl).toBeUndefined();
  expect(config.portable).toBeUndefined();
  expect(setPath).not.toHaveBeenCalled();
});

it('解压到可写目录后，数据与音源库跟随程序位置', () => {
  fs.writeFileSync(path.join(root, 'portable.flag'), '');
  const config = configureRuntime(installed, executable, environment);
  expect(config.portable).toBe(root);
  expect(config.devUrl).toBeUndefined();
  const data = path.join(root, 'Data');
  expect(fs.statSync(data).isDirectory()).toBe(true);
  expect(setPath).toHaveBeenCalledWith('userData', data);
  expect(setPath).toHaveBeenCalledWith('sessionData', data);
});

it('开发版保留调试页面和测试目录隔离', () => {
  const app = { isPackaged: false, getAppPath: () => root } as App;
  const config = configureRuntime(app, executable, environment);
  expect(config).toEqual({ devUrl: environment.ELECTRON_RENDERER_URL,
    renderer: path.join(root, 'src/renderer/public'), portable: environment.PORTABLE_EXECUTABLE_DIR });
});
