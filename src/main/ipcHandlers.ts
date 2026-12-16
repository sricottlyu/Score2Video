import fs from 'node:fs/promises';
import path from 'node:path';
import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import {
  IPC_CHANNELS,
  type BinaryFilePayload,
  type LoadedProjectPayload,
  type SavedProjectInfo
} from '@shared/ipcTypes';

// 支持导入的摇滚乐队与通用制谱格式后缀
const SUPPORTED_SCORE_EXTENSIONS = ['gp', 'gpx', 'gp5', 'gp4', 'gp3', 'musicxml', 'xml', 'mxl'];
// 支持导入的外部音频格式后缀
const SUPPORTED_AUDIO_EXTENSIONS = ['wav', 'mp3', 'flac', 'ogg', 'aac', 'm4a'];

async function readBinaryFilePayload(filePath: string): Promise<BinaryFilePayload> {
  const buffer = await fs.readFile(filePath);
  return {
    filePath,
    fileName: path.basename(filePath),
    bytes: new Uint8Array(buffer)
  };
}

/**
 * 注册主进程与曲谱、外置音频及 .s2v 工程存取相关的 IPC 处理器
 */
export function registerIpcHandlers(getMainWindow: () => BrowserWindow | null): void {
  ipcMain.handle(IPC_CHANNELS.OPEN_SCORE_DIALOG, async () => {
    const parentWindow = getMainWindow();
    const dialogOptions: Electron.OpenDialogOptions = {
      title: '选择曲谱文件',
      properties: ['openFile'],
      filters: [
        {
          name: '支持的曲谱文件 (Guitar Pro / MusicXML)',
          extensions: SUPPORTED_SCORE_EXTENSIONS
        },
        { name: 'Guitar Pro 曲谱', extensions: ['gp', 'gpx', 'gp5', 'gp4', 'gp3'] },
        { name: 'MusicXML 乐谱', extensions: ['musicxml', 'xml', 'mxl'] }
      ]
    };

    const result = parentWindow
      ? await dialog.showOpenDialog(parentWindow, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    return readBinaryFilePayload(result.filePaths[0]);
  });

  ipcMain.handle(
    IPC_CHANNELS.READ_FILE_BYTES,
    async (_event: IpcMainInvokeEvent, filePath: string) => {
      const ext = path.extname(filePath).replace('.', '').toLowerCase();
      if (!SUPPORTED_SCORE_EXTENSIONS.includes(ext)) {
        throw new Error(`不支持的曲谱格式: .${ext || '未知'}`);
      }
      return readBinaryFilePayload(filePath);
    }
  );

  ipcMain.handle(IPC_CHANNELS.OPEN_AUDIO_DIALOG, async () => {
    const parentWindow = getMainWindow();
    const dialogOptions: Electron.OpenDialogOptions = {
      title: '选择外部参考音频文件',
      properties: ['openFile'],
      filters: [
        {
          name: '音频文件 (WAV / MP3 / FLAC / OGG / AAC / M4A)',
          extensions: SUPPORTED_AUDIO_EXTENSIONS
        }
      ]
    };

    const result = parentWindow
      ? await dialog.showOpenDialog(parentWindow, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    return readBinaryFilePayload(result.filePaths[0]);
  });

  ipcMain.handle(
    IPC_CHANNELS.READ_AUDIO_BYTES,
    async (_event: IpcMainInvokeEvent, filePath: string) => {
      const ext = path.extname(filePath).replace('.', '').toLowerCase();
      if (!SUPPORTED_AUDIO_EXTENSIONS.includes(ext)) {
        throw new Error(`不支持的音频格式: .${ext || '未知'}`);
      }
      return readBinaryFilePayload(filePath);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.SAVE_PROJECT_DIALOG,
    async (
      _event: IpcMainInvokeEvent,
      params: { contentJson: string; defaultFileName?: string }
    ): Promise<SavedProjectInfo | null> => {
      const parentWindow = getMainWindow();
      const dialogOptions: Electron.SaveDialogOptions = {
        title: '保存 Score2Video 工程文件',
        defaultPath: params.defaultFileName || 'Score2Video工程.s2v',
        filters: [{ name: 'Score2Video 工程存档 (.s2v)', extensions: ['s2v'] }]
      };

      const result = parentWindow
        ? await dialog.showSaveDialog(parentWindow, dialogOptions)
        : await dialog.showSaveDialog(dialogOptions);

      if (result.canceled || !result.filePath) {
        return null;
      }

      const targetPath = result.filePath.toLowerCase().endsWith('.s2v')
        ? result.filePath
        : `${result.filePath}.s2v`;
      await fs.writeFile(targetPath, params.contentJson, 'utf8');
      return {
        filePath: targetPath,
        fileName: path.basename(targetPath)
      };
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.OPEN_PROJECT_DIALOG,
    async (): Promise<LoadedProjectPayload | null> => {
      const parentWindow = getMainWindow();
      const dialogOptions: Electron.OpenDialogOptions = {
        title: '打开 Score2Video 工程文件',
        properties: ['openFile'],
        filters: [{ name: 'Score2Video 工程存档 (.s2v)', extensions: ['s2v'] }]
      };

      const result = parentWindow
        ? await dialog.showOpenDialog(parentWindow, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions);

      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }

      const targetPath = result.filePaths[0];
      const contentJson = await fs.readFile(targetPath, 'utf8');
      return {
        filePath: targetPath,
        fileName: path.basename(targetPath),
        contentJson
      };
    }
  );
}
