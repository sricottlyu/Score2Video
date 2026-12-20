import path from 'node:path';
import { app, dialog, ipcMain, type BrowserWindow, type OpenDialogOptions } from 'electron';
import {
  IPC_CHANNELS as channels, type RecoveryCopy, type RecoveryRequest, type SaveProjectRequest
} from '@shared/ipcTypes';
import { AUDIO_EXTENSIONS, findRecording, readBinaryFile } from './recordings';
import { ProjectStorage } from './projectStorage';

const SCORE_EXTENSIONS = ['gp', 'gpx', 'gp5', 'gp4', 'gp3', 'musicxml', 'xml', 'mxl'];
const PROJECT_FILTER = [{ name: 'Score2Video 工程存档 (.s2v)', extensions: ['s2v'] }];

export function registerIpcHandlers(getMainWindow: () => BrowserWindow | null): void {
  const storage = new ProjectStorage(app.getPath('userData'));

  function parent() {
    const window = getMainWindow();
    if (!window) throw new Error('窗口已关闭。');
    return window;
  }

  async function select(options: OpenDialogOptions) {
    const result = await dialog.showOpenDialog(parent(), { properties: ['openFile'], ...options });
    return result.canceled ? null : result.filePaths[0];
  }

  ipcMain.handle(channels.OPEN_SCORE_DIALOG, async (_, includeProject = false) => {
    // 侧栏导谱与旧工程重连只接受原谱。空工作台还可以直接打开工程。
    const filters = includeProject
      ? [{ name: '曲谱或工程文件', extensions: [...SCORE_EXTENSIONS, 's2v'] }, ...PROJECT_FILTER]
      : [{ name: '支持的曲谱文件 (Guitar Pro / MusicXML)', extensions: SCORE_EXTENSIONS }];
    const file = await select({
      title: includeProject ? '选择曲谱或工程文件' : '选择曲谱文件',
      filters: [
        ...filters,
        { name: 'Guitar Pro 曲谱', extensions: ['gp', 'gpx', 'gp5', 'gp4', 'gp3'] },
        { name: 'MusicXML 乐谱', extensions: ['musicxml', 'xml', 'mxl'] }
      ]
    });
    if (!file) return null;
    return includeProject && path.extname(file).toLowerCase() === '.s2v'
      ? storage.open(file)
      : readBinaryFile(file, SCORE_EXTENSIONS);
  });
  ipcMain.handle(channels.READ_FILE_BYTES, (_, file: string) => readBinaryFile(file, SCORE_EXTENSIONS));
  ipcMain.handle(channels.OPEN_AUDIO_DIALOG, async () => {
    const file = await select({
      title: '选择外部参考音频文件',
      filters: [{ name: '音频文件 (WAV / MP3 / FLAC / OGG / AAC / M4A)', extensions: AUDIO_EXTENSIONS }]
    });
    return file ? readBinaryFile(file, AUDIO_EXTENSIONS) : null;
  });
  ipcMain.handle(channels.READ_AUDIO_BYTES, (_, file: string) => readBinaryFile(file, AUDIO_EXTENSIONS));
  ipcMain.handle(channels.FIND_RECORDING, async (_, fingerprint: string) => {
    const root = await select({ title: '在目录及子目录中查找原录音', properties: ['openDirectory'] });
    return root ? findRecording(root, fingerprint) : null;
  });

  ipcMain.handle(channels.OPEN_PROJECT_DIALOG, async (_, filePath?: string) => {
    const file = filePath ?? await select({ title: '打开 Score2Video 工程', filters: PROJECT_FILTER });
    return file ? storage.open(file) : null;
  });
  ipcMain.handle(channels.SAVE_PROJECT_DIALOG, async (_, request: SaveProjectRequest) => {
    if (request.target && !request.saveAs) return storage.save(request);
    const defaultPath = path.basename(request.defaultFileName || 'Score2Video工程.s2v');
    const result = await dialog.showSaveDialog(parent(), {
      title: request.saveAs ? '工程另存为' : '保存 Score2Video 工程',
      defaultPath, filters: PROJECT_FILTER, properties: ['showOverwriteConfirmation']
    });
    if (result.canceled || !result.filePath) return null;
    const file = result.filePath;
    return storage.save(request, file.toLowerCase().endsWith('.s2v') ? file : file + '.s2v');
  });
  ipcMain.handle(channels.CONFIRM_CHANGE, async (_, name: string) => {
    const { response } = await dialog.showMessageBox(parent(), {
      type: 'question', title: '工程尚未保存', message: '要保存对“' + name + '”的更改吗？',
      detail: '放弃后将无法恢复这些修改。', buttons: ['保存', '放弃', '取消'],
      defaultId: 0, cancelId: 2, noLink: true
    });
    return ['save', 'discard', 'cancel'][response];
  });
  ipcMain.handle(channels.PROJECT_LIST, () => storage.list());
  ipcMain.handle(channels.PROJECT_RECENT, (_, file: string) => storage.remember(file));
  ipcMain.handle(channels.RECOVERY_INTERVAL, (_, seconds: number) => storage.setInterval(seconds));
  ipcMain.handle(channels.RECOVERY_WRITE, (_, data: RecoveryRequest) => storage.writeRecovery(data));
  ipcMain.handle(channels.RECOVERY_READ, (_, copy: RecoveryCopy) => storage.readRecovery(copy));
  ipcMain.handle(channels.RECOVERY_DISCARD, (_, id: string, through?: string) => storage.discard(id, through));
}
