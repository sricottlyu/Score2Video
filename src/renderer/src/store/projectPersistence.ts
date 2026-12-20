import type { StoreApi } from 'zustand';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import type { RecoveryCopy } from '@shared/ipcTypes';
import { archive } from './projectArchive';
import { sameValue, type ProjectEdits } from './projectEdits';
import { desktop } from './projectMedia';
import type { ProjectAccess, ProjectStoreState } from './projectStore';

export function projectName(state: ProjectStoreState) {
  return state.savedProject?.fileName ?? state.recoveryOrigin?.title ?? '未命名工程';
}

export function createPersistence(
  { get, set }: ProjectAccess, edits: ProjectEdits, subscribe: StoreApi<ProjectStoreState>['subscribe']
) {
  let saved: EditableProjectSnapshot | null = null;
  let recovered: EditableProjectSnapshot | null = null;
  let checked: EditableProjectSnapshot | null = null;
  let pending: Promise<boolean> | null = null;

  // 拖动只改预览，松手才会使 committed() 返回不同的对象。播放帧和视图变化无需深比较。
  subscribe((state, previous) => {
    const revision = edits.committed();
    if (state.projectId !== previous.projectId) {
      saved = state.savedProject ? revision : null;
      recovered = state.recoveryOrigin ? revision : null;
    }
    if (checked === revision) return;
    checked = revision;
    const isDirty = !!state.scoreBundle && !sameValue(saved, revision);
    if (isDirty !== state.isDirty) set({ isDirty });
  });

  function warn(message: string) {
    if (get().projectWarning !== message) set({ projectWarning: message });
  }

  async function background(task: () => Promise<void>) {
    try {
      await task();
    } catch (error) {
      warn('工程后台操作失败：' + (error instanceof Error ? error.message : String(error)));
    }
  }

  // “另存为”排在前一笔成功写入之后，下一笔必须取新的路径和磁盘版本号。
  function enqueue(task: () => Promise<boolean>) {
    const queued = pending ? pending.then(task) : task();
    pending = queued;
    void queued.then(() => { if (queued === pending) pending = null; });
    return queued;
  }

  function remember(file: string) {
    return background(async () => {
      await desktop()?.rememberProject?.(file);
      const recent = [file, ...get().projectList.recent.filter(item => item !== file)].slice(0, 12);
      set({ projectList: { ...get().projectList, recent } });
    });
  }

  function discardRecovery(id: string, through?: string) {
    return background(async () => {
      await desktop()?.discardRecovery?.(id, through);
      const list = get().projectList;
      const recoveries = list.recoveries.filter(copy => copy.projectId !== id || (through && copy.id > through));
      set({ projectList: { ...list, recoveries } });
    });
  }

  async function cleanup(projectId: string, origin: RecoveryCopy | null, keepGroup?: string) {
    // 按版本清理会连带删除更早的副本。同组切换时保留整组，待选中的版本保存或放弃后再清理。
    if (projectId !== keepGroup) await discardRecovery(projectId);
    if (origin && origin.projectId !== keepGroup) await discardRecovery(origin.projectId, origin.id);
  }

  function saveProjectToDisk(saveAs = false, keepGroup?: string) {
    const api = desktop();
    const { scoreBundle, projectId } = get();
    const revision = edits.committed();
    if (!api || !scoreBundle) {
      if (!api) set({ loadError: '当前环境未挂载桌面文件 API，无法保存 .s2v 工程。' });
      return Promise.resolve(false);
    }
    return enqueue(async () => {
      const state = get();
      if (state.projectId !== projectId) return false;
      try {
        // 恢复文件中记载的原路径只用于同路径冲突检查，首次保存须重新选择位置。
        const target = state.savedProject ?? state.recoveryOrigin?.target ?? null;
        const base = (state.fileName ?? 'Score2Video工程').replace(/\.[^.]+$/, '');
        const result = await api.saveProjectDialog({
          contentJson: archive(state, revision), target, saveAs: saveAs || !!state.recoveryOrigin,
          defaultFileName: target?.fileName ?? base + '.s2v'
        });
        if (!result || get().projectId !== projectId) return false;
        saved = revision;
        recovered = null;
        const isDirty = !sameValue(saved, edits.committed());
        set({ savedProject: result, recoveryOrigin: null, isDirty, loadError: null,
          statusNotice: '工程已保存：' + result.fileName + (isDirty ? '（仍有新修改）' : '') });
        if (result.warning) warn(result.warning);
        await cleanup(projectId, state.recoveryOrigin, keepGroup);
        await remember(result.filePath);
        return true;
      } catch (error) {
        if (get().projectId === projectId) set({ loadError: '保存工程失败：' + String(error) });
        return false;
      }
    });
  }

  async function writeRecovery() {
    const api = desktop();
    const { projectId } = get();
    if (!api || pending || edits.isDragging() || !get().projectList.interval || !get().isDirty) return;
    const revision = edits.committed();
    if (sameValue(recovered, revision)) return;
    await enqueue(async () => {
      const state = get();
      await background(async () => {
        await api.writeRecovery({
          projectId, title: projectName(state), target: state.savedProject ?? state.recoveryOrigin?.target ?? null,
          contentJson: archive(state, revision)
        });
        if (get().projectId === projectId) recovered = revision;
      });
      return true;
    });
  }

  async function refreshProjects(startup = false) {
    const api = desktop();
    if (!api) return;
    await background(async () => {
      const list = await api.listProjects();
      const recoveries = list.recoveries.filter(c => c.projectId !== get().projectId);
      set({ projectList: { ...list, recoveries },
        recoveryVisible: get().recoveryVisible || (startup && recoveries.length > 0) });
      if (list.warning) warn(list.warning);
    });
  }

  function setRecoveryInterval(interval: number) {
    return background(async () => {
      await desktop()?.setRecoveryInterval(interval);
      set({ projectList: { ...get().projectList, interval } });
    });
  }

  return {
    writing: () => pending, hasRecovery: () => recovered !== null, cleanup, remember,
    actions: { saveProjectToDisk, writeRecovery, refreshProjects, setRecoveryInterval, discardRecovery }
  };
}
