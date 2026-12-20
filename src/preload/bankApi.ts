import { ipcRenderer } from 'electron';
import { BANK_CHANNELS, type BankApi } from '@shared/banks';

export const bankApi: BankApi = {
  scan: refs => ipcRenderer.invoke(BANK_CHANNELS.scan, refs),
  bytes: id => ipcRenderer.invoke(BANK_CHANNELS.bytes, id),
  add: destination => ipcRenderer.invoke(BANK_CHANNELS.add, destination),
  locate: (ids, folder) => ipcRenderer.invoke(BANK_CHANNELS.locate, ids, folder),
  promote: id => ipcRenderer.invoke(BANK_CHANNELS.promote, id),
  reveal: id => ipcRenderer.invoke(BANK_CHANNELS.reveal, id),
  changeDirectory: reset => ipcRenderer.invoke(BANK_CHANNELS.changeDirectory, reset)
};
