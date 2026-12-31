import path from 'node:path';
import { statfs } from 'node:fs/promises';
import { app, dialog, shell, type BrowserWindow } from 'electron';
import { appearance } from '@core/video/appearance';
import { outputSettings } from '@core/video/settings';
import { exportProfile, type ExportProfile } from '@core/video/exportProfile';
import { EXPORT_CHANNELS as channels, type ExportRequest, type ExportStatus } from '@shared/export';
import type { BankLibrary } from '../banks/library';
import { protectClose } from '../windowClose';
import { runInBackground } from './background';
import { captureDestination, checkSpace, withDelivery } from './delivery';
import { ExportSession } from './session';

async function destination(window: BrowserWindow, request: ExportRequest, p: ExportProfile, directory: string) {
  const name = path.parse(request.name).name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120) || '未命名';
  const label = p.transparent ? '透明谱条' : p.videoCodec ? '滚动曲谱' : '音频';
  const selected = await dialog.showSaveDialog(window, {
    title: '导出' + label,
    defaultPath: path.join(directory, name + ' - ' + label + '.' + p.format),
    filters: [{ name: label + ' · ' + p.format.toUpperCase(), extensions: [p.format] }],
    properties: ['showOverwriteConfirmation']
  });
  if (selected.canceled || !selected.filePath) return null;
  const target = await captureDestination(selected.filePath, p.format, request.snapshot.externalAudio?.filePath);
  const volume = await statfs(path.dirname(target.file));
  if (!checkSpace(volume.bavail * volume.bsize, p)) {
    const answer = await dialog.showMessageBox(window, {
      type: 'warning', message: '磁盘可用空间小于预估用量',
      detail: '导出可能在中途停止。可选择其他磁盘，或缩短选段再试。',
      buttons: ['返回', '继续导出'], defaultId: 0, cancelId: 0
    });
    if (answer.response !== 1) return null;
  }
  return target;
}

export function registerExports(window: BrowserWindow, library: BankLibrary, renderer: string) {
  const page = window.webContents;
  const send = (status: ExportStatus) => {
    if (!page.isDestroyed() && !page.isCrashed()) page.send(channels.status, status);
  };
  const session = new ExportSession(send);
  const closing = protectClose(window, session);
  let choosing = false;
  // 首次让系统选择保存位置。全新或重定向过的用户配置可能没有「视频」目录。
  let directory = '';
  const encoder = app.isPackaged ? path.join(process.resourcesPath, 'tools', 'ffmpeg.exe')
    : process.env.S2V_FFMPEG || 'ffmpeg';

  page.ipc.on(channels.status, () => { if (session.status) send(session.status); });
  page.ipc.handle(channels.start, async (_, request: ExportRequest) => {
    if (closing()) throw new Error('窗口正在关闭，请取消关闭后再导出。');
    if (session.busy || choosing) throw new Error('请等待当前导出结束。');
    choosing = true;
    try {
      // IPC 已复制请求。路径、格式、尺寸、声源开关和音源文件均在桌面层复核。
      const { snapshot, sheet, mix } = request;
      snapshot.visual = appearance({ ...snapshot.visual });
      snapshot.output = outputSettings(snapshot.output);
      const profile = exportProfile(snapshot, sheet);
      if (Boolean(profile.audioCodec) !== Boolean(mix)) throw new Error('导出声源与当前混音不一致。');
      const ids = new Set(mix?.plan.routes.map(route => route.font.id));
      const banks = Array.from(ids, id => library.source(id));
      if (mix?.recording && (mix.recording.filePath !== snapshot.externalAudio?.filePath ||
          mix.recording.fingerprint !== snapshot.externalAudio.fingerprint)) throw new Error('请重新关联录音。');
      const target = await destination(window, request, profile, directory);
      if (!target || closing() || window.isDestroyed() || page.isCrashed()) return false;
      directory = path.dirname(target.file);
      session.start(target.file, (signal, report) => withDelivery(target, signal,
        files => runInBackground({ request, banks, profile, files, encoder,
          font: path.join(renderer, 'font/Bravura.otf') }, signal, report)));
      return true;
    } finally {
      choosing = false;
    }
  });
  page.ipc.handle(channels.cancel, (_, id) => typeof id === 'string' && session.stop(id));
  page.ipc.handle(channels.result, async (_, id, action) => {
    const result = session.status;
    if (!result || result.id !== id || result.state !== 'completed') throw new Error('当前没有可打开的导出结果。');
    if (action === 'reveal') return shell.showItemInFolder(result.path);
    if (action !== 'open') throw new Error('无效操作。');
    const message = await shell.openPath(result.path);
    if (message) throw new Error(message);
  });
  window.once('closed', () => { void session.stop(); });
}
