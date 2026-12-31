import { dialog, type BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '@shared/ipcTypes';
import type { ExportSession } from './export/session';

interface CloseRequest { phase: 'export' | 'project' | 'approved' }

// 同一次关闭从询问是否停止导出起，直到工程确认结束都不再接收新任务。
export function protectClose(window: BrowserWindow, session: ExportSession) {
  const page = window.webContents;
  let ready = false;
  let pending: CloseRequest | undefined;

  function finish(allow: boolean) {
    if (pending?.phase !== 'project') return;
    if (!allow) {
      pending = undefined;
      return;
    }
    pending.phase = 'approved';
    if (!window.isDestroyed()) window.close();
  }

  page.ipc.on(IPC_CHANNELS.CLOSE_READY, () => { ready = true; });
  page.ipc.on(IPC_CHANNELS.CLOSE_RESPONSE, (_, allow) => finish(allow === true));
  page.on('render-process-gone', () => {
    ready = false;
    pending = undefined;
  });

  window.on('close', async event => {
    if (pending?.phase === 'approved' || (!ready && !session.busy)) return;
    event.preventDefault();
    if (pending) return;
    const request: CloseRequest = { phase: 'export' };
    pending = request;
    if (session.busy) {
      if (session.status?.state === 'running') {
        const answer = await dialog.showMessageBox(window, {
          type: 'question', message: '导出还在进行，确定要关闭吗？',
          detail: '停止后将清理导出临时文件，再询问是否保存工程。',
          buttons: ['继续导出', '停止导出并关闭'], defaultId: 0, cancelId: 0
        });
        if (pending !== request || window.isDestroyed()) return;
        if (answer.response !== 1) {
          pending = undefined;
          return;
        }
      }
      // 先撤销交付并等清理结束，再由界面检查包含等待期间新增编辑的最新工程。
      await session.stop();
      if (pending !== request || window.isDestroyed()) return;
    }
    request.phase = 'project';
    if (ready) page.send(IPC_CHANNELS.CLOSE_REQUEST);
    else finish(true);
  });
  return () => !!pending;
}
