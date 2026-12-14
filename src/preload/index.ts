import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS, type Score2VideoDesktopApi } from '@shared/ipcTypes';

// 通过 contextBridge 安全暴露有限的桌面文件读取能力给渲染进程
const desktopApi: Score2VideoDesktopApi = {
  openScoreDialog: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_SCORE_DIALOG),
  readFileBytes: (filePath: string) => ipcRenderer.invoke(IPC_CHANNELS.READ_FILE_BYTES, filePath)
};

contextBridge.exposeInMainWorld('score2videoApi', desktopApi);
