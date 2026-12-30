import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import { BANK_CHANNELS, type BankDestination } from '@shared/banks';
import type { BankRef } from '@core/audio/mixSettings';
import { BankLibrary, defaultLibraryPath } from './banks/library';

async function choose(event: IpcMainInvokeEvent, title: string, folder = false, multi = false) {
  const options: Electron.OpenDialogOptions = folder
    ? { title, properties: ['openDirectory', 'createDirectory'] }
    : {
      title, properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [{ name: 'SoundFont 音源', extensions: ['sf2', 'sf3'] }]
    };
  const parent = BrowserWindow.fromWebContents(event.sender);
  const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  return result.canceled ? [] : result.filePaths;
}

export function registerBankHandlers() {
  const portable = process.env.PORTABLE_EXECUTABLE_DIR;
  const fallback = defaultLibraryPath(process.env.LOCALAPPDATA || app.getPath('appData'), portable);
  const renderer = process.env.ELECTRON_RENDERER_URL
    ? path.join(app.getAppPath(), 'src/renderer/public')
    : path.join(__dirname, '../renderer');
  const library = new BankLibrary(
    path.join(renderer, 'builtin/MuseScore_General.sf3'), fallback, portable || app.getPath('userData')
  );

  // 文件对话框切回、手动刷新和切换工程可能重叠。按请求顺序更新索引，播放独立读取上次完成的目录。
  let queue = Promise.resolve();
  function update<T>(action: () => Promise<T>) {
    const result = queue.then(action);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }
  ipcMain.handle(BANK_CHANNELS.scan, (_, refs: BankRef[]) => update(() => library.scan(refs)));
  ipcMain.handle(BANK_CHANNELS.bytes, (_, id: string) => library.bytes(id));
  ipcMain.handle(BANK_CHANNELS.add, async (event, destination: BankDestination) => {
    const files = await choose(event, destination === 'library' ? '批量复制到音源库' : '为本工程添加临时音源', false, true);
    return files.length ? update(() => library.add(files, destination)) : null;
  });
  ipcMain.handle(BANK_CHANNELS.locate, async (event, ids: string[], folder: boolean) => {
    const [selected] = await choose(event, folder ? '在目录及子目录中查找原音源' : '定位原音源文件', folder);
    return selected ? update(() => library.locate(ids, selected, folder)) : null;
  });
  ipcMain.handle(BANK_CHANNELS.promote, (_, id: string) => update(() => library.promote(id)));
  ipcMain.handle(BANK_CHANNELS.reveal, async (_, id?: string) => {
    const item = await update(() => library.location(id));
    if (id !== undefined) return shell.showItemInFolder(item);
    const error = await shell.openPath(item);
    if (error) throw new Error(error);
  });
  ipcMain.handle(BANK_CHANNELS.changeDirectory, async (event, reset: boolean) => {
    const [directory] = reset ? [fallback] : await choose(event, '选择长期音源库目录', true);
    if (!directory) return false;
    await update(() => library.setDirectory(directory));
    return true;
  });
  return library;
}
