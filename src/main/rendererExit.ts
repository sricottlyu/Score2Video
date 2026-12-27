import path from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';
import { ALIGNMENT_ACTIVITIES, IPC_CHANNELS, type AlignmentActivity } from '@shared/ipcTypes';
import { writeAtomic } from './projectWrites';

const diagnosticName = 'last-renderer-exit.json';

// 退出事件到达时系统已销毁该进程，提前在内存中保留最近一次采样，正常使用不写磁盘。
export function monitorRenderer(window: BrowserWindow) {
  const page = window.webContents;
  let activity: AlignmentActivity = 'idle';
  let trackCount = 0;
  let memory: { workingSetKB: number; privateKB?: number } | null = null;

  function sample() {
    const pid = page.getOSProcessId();
    if (!pid) return;
    const current = app.getAppMetrics().find(item => item.pid === pid)?.memory;
    if (current) memory = { workingSetKB: current.workingSetSize, privateKB: current.privateBytes };
  }
  const timer = setInterval(sample, 5000);
  page.once('destroyed', () => clearInterval(timer));
  page.on('dom-ready', sample);
  page.ipc.on(IPC_CHANNELS.ALIGNMENT_ACTIVITY, (_, mode: AlignmentActivity, tracks: number) => {
    // 只接受约定的操作和轨道数，不保存来自页面的文件名、路径或错误原文。
    if (!ALIGNMENT_ACTIVITIES.includes(mode) || !Number.isSafeInteger(tracks) || tracks < 0) return;
    activity = mode;
    trackCount = tracks;
    sample();
  });

  page.on('render-process-gone', async (_, { reason, exitCode }) => {
    if (reason === 'clean-exit' || window.isDestroyed()) return;
    const report = { at: new Date().toISOString(), reason, exitCode, activity, trackCount, memory };
    activity = 'idle';
    trackCount = 0;
    memory = null;
    const file = path.join(app.getPath('userData'), diagnosticName);
    const saved = await writeAtomic(file, JSON.stringify(report, null, 2)).then(() => true, () => false);
    if (window.isDestroyed()) return;
    const hint = reason === 'oom' ? '界面进程内存不足。' : '';
    const draft = report.activity === 'idle' ? '' : '尚未应用的对轨草稿未保存。';
    const { response } = await dialog.showMessageBox(window, {
      type: 'error', title: 'Score2Video', message: '编辑界面意外退出',
      detail: `${hint}${draft}重新载入后，可从已有的自动恢复副本或最近工程继续。\n\n` +
        `退出原因 ${reason}，退出码 ${exitCode}\n` + (saved ? `本机诊断保存在 ${file}` : '本机诊断未能保存。'),
      buttons: ['重新载入', '关闭窗口'], defaultId: 0, cancelId: 1
    });
    if (window.isDestroyed()) return;
    if (response === 0) page.reload();
    else window.close();
  });
}
