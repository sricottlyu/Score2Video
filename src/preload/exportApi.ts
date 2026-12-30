import { ipcRenderer, type IpcRendererEvent } from 'electron';
import { EXPORT_CHANNELS as channels, type ExportApi, type ExportStatus } from '@shared/export';

export const exportApi: ExportApi = {
  start: request => ipcRenderer.invoke(channels.start, request),
  cancel: id => ipcRenderer.invoke(channels.cancel, id),
  result: (id, action) => ipcRenderer.invoke(channels.result, id, action),
  onStatus(callback) {
    const update = (_: IpcRendererEvent, value: ExportStatus) => callback(value);
    ipcRenderer.on(channels.status, update);
    ipcRenderer.send(channels.status);
    return () => { ipcRenderer.removeListener(channels.status, update); };
  }
};
