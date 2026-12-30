import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IPC_CHANNELS, type Score2VideoDesktopApi } from '@shared/ipcTypes';
import { exportApi } from './exportApi';
import { bankApi } from './bankApi';

// 通过 contextBridge 安全暴露有限的桌面文件读写与拖拽路径解析能力给渲染进程
const desktopApi: Score2VideoDesktopApi = {
  banks: bankApi,
  mediaExport: exportApi,
  openScoreDialog: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_SCORE_DIALOG),
  openScoreOrProjectDialog: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_SCORE_DIALOG, true),
  readFileBytes: (filePath: string) => ipcRenderer.invoke(IPC_CHANNELS.READ_FILE_BYTES, filePath),
  openAudioDialog: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_AUDIO_DIALOG),
  readAudioBytes: (filePath: string) => ipcRenderer.invoke(IPC_CHANNELS.READ_AUDIO_BYTES, filePath),
  saveProjectDialog: (params) => ipcRenderer.invoke(IPC_CHANNELS.SAVE_PROJECT_DIALOG, params),
  openProjectDialog: file => ipcRenderer.invoke(IPC_CHANNELS.OPEN_PROJECT_DIALOG, file),
  onProjectLaunch: open => {
    const receive = (_: Electron.IpcRendererEvent, file: string) => open(file);
    ipcRenderer.on(IPC_CHANNELS.PROJECT_LAUNCH, receive);
    ipcRenderer.send(IPC_CHANNELS.PROJECT_LAUNCH_READY);
    return () => { ipcRenderer.removeListener(IPC_CHANNELS.PROJECT_LAUNCH, receive); };
  },
  findRecording: hash => ipcRenderer.invoke(IPC_CHANNELS.FIND_RECORDING, hash),
  confirmChange: name => ipcRenderer.invoke(IPC_CHANNELS.CONFIRM_CHANGE, name),
  listProjects: () => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_LIST),
  rememberProject: file => ipcRenderer.invoke(IPC_CHANNELS.PROJECT_RECENT, file),
  setRecoveryInterval: seconds => ipcRenderer.invoke(IPC_CHANNELS.RECOVERY_INTERVAL, seconds),
  writeRecovery: request => ipcRenderer.invoke(IPC_CHANNELS.RECOVERY_WRITE, request),
  readRecovery: copy => ipcRenderer.invoke(IPC_CHANNELS.RECOVERY_READ, copy),
  discardRecovery: (id, through) => ipcRenderer.invoke(IPC_CHANNELS.RECOVERY_DISCARD, id, through),
  reportAlignment: (activity, tracks = 0) => ipcRenderer.send(IPC_CHANNELS.ALIGNMENT_ACTIVITY, activity, tracks),
  onClose: confirm => {
    const respond = async () => {
      let allow = false;
      try {
        allow = await confirm();
      } finally {
        ipcRenderer.send(IPC_CHANNELS.CLOSE_RESPONSE, allow);
      }
    };
    ipcRenderer.on(IPC_CHANNELS.CLOSE_REQUEST, respond);
    ipcRenderer.send(IPC_CHANNELS.CLOSE_READY);
    return () => { ipcRenderer.removeListener(IPC_CHANNELS.CLOSE_REQUEST, respond); };
  },
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  }
};

contextBridge.exposeInMainWorld('score2videoApi', desktopApi);
