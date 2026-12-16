import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IPC_CHANNELS, type Score2VideoDesktopApi } from '@shared/ipcTypes';

// 通过 contextBridge 安全暴露有限的桌面文件读写与拖拽路径解析能力给渲染进程
const desktopApi: Score2VideoDesktopApi = {
  openScoreDialog: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_SCORE_DIALOG),
  readFileBytes: (filePath: string) => ipcRenderer.invoke(IPC_CHANNELS.READ_FILE_BYTES, filePath),
  openAudioDialog: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_AUDIO_DIALOG),
  readAudioBytes: (filePath: string) => ipcRenderer.invoke(IPC_CHANNELS.READ_AUDIO_BYTES, filePath),
  saveProjectDialog: (params) => ipcRenderer.invoke(IPC_CHANNELS.SAVE_PROJECT_DIALOG, params),
  openProjectDialog: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_PROJECT_DIALOG),
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  }
};

contextBridge.exposeInMainWorld('score2videoApi', desktopApi);
