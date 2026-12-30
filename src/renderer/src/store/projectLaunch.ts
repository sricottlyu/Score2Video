import { useProjectStore } from './projectStore';

// 外部双击没有经过工作台的快捷键和模态检查。串行复用正常打开命令，避免两个保存提示相互抢占。
export function listenForProjectLaunch() {
  const get = useProjectStore.getState;
  const pending: string[] = [];
  let disposed = false;
  let observer: MutationObserver | undefined;
  let busy = false;
  let unsubscribe: (() => void) | undefined;

  async function deliver() {
    if (disposed || busy || observer || !pending.length || get().recoveryVisible) return;
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
    if (dialog) {
      // React 直接卸载对话框时可能没有 close 事件。仅在有待处理工程时监听关闭或移除。
      observer = new MutationObserver(() => {
        if (dialog.isConnected && dialog.open) return;
        observer?.disconnect();
        observer = undefined;
        void deliver();
      });
      observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['open'] });
      return;
    }
    busy = true;
    await get().openProjectFromDisk(pending.shift()!);
    busy = false;
    void deliver();
  }

  const stop = useProjectStore.subscribe((state, previous) => {
    if (!previous.recoveryVisible) return;
    // 主动恢复或打开原件时保留用户的选择。“稍后处理”则继续打开启动时指定的工程。
    if (state.projectId !== previous.projectId) pending.length = 0;
    if (!state.recoveryVisible) void deliver();
  });
  void get().refreshProjects(true).then(() => {
    if (disposed) return;
    unsubscribe = window.score2videoApi?.onProjectLaunch(file => {
      pending.push(file);
      void deliver();
    });
  });
  return () => {
    disposed = true;
    observer?.disconnect();
    stop();
    unsubscribe?.();
  };
}
