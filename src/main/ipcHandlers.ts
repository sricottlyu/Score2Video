import fs from 'node:fs/promises';
import path from 'node:path';
import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC_CHANNELS, type ScoreFilePayload } from '@shared/ipcTypes';

// 支持导入的摇滚乐队与通用制谱格式后缀
const SUPPORTED_SCORE_EXTENSIONS = ['gp', 'gpx', 'gp5', 'gp4', 'gp3', 'musicxml', 'xml', 'mxl'];

/**
 * 读取曲谱文件为统一字节载荷，供渲染进程交由 alphaTab 解析
 */
async function readScoreFilePayload(filePath: string): Promise<ScoreFilePayload> {
  const buffer = await fs.readFile(filePath);
  return {
    filePath,
    fileName: path.basename(filePath),
    bytes: new Uint8Array(buffer)
  };
}

/**
 * 注册主进程与文件访问相关的 IPC 处理器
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

    return readScoreFilePayload(result.filePaths[0]);
  });

  ipcMain.handle(
    IPC_CHANNELS.READ_FILE_BYTES,
    async (_event: IpcMainInvokeEvent, filePath: string) => {
      const ext = path.extname(filePath).replace('.', '').toLowerCase();
      if (!SUPPORTED_SCORE_EXTENSIONS.includes(ext)) {
        throw new Error(`不支持的曲谱格式: .${ext || '未知'}`);
      }
      return readScoreFilePayload(filePath);
    }
  );
}
