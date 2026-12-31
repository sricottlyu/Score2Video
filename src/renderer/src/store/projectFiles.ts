import type { StoreApi } from 'zustand';
import type { EditableProjectSnapshot } from '@core/project/s2vProjectFile';
import { AUDIO_EXTENSIONS, type LoadedProjectPayload, type RecoveryCopy } from '@shared/ipcTypes';
import { demoMedia, emptyProject, restoreProject, startProject, type LoadedProject } from './projectArchive';
import type { ProjectEdits } from './projectEdits';
import { createAudioImports, desktop, droppedMedia, selectMedia, type Media } from './projectMedia';
import { createPersistence, projectName } from './projectPersistence';
import type { ProjectAccess, ProjectStoreState } from './projectStore';

export type { LoadedProject } from './projectArchive';
type Loader = (current: () => boolean) => LoadedProject | null | Promise<LoadedProject | null>;

export function createProjectFiles(
  access: ProjectAccess, edits: ProjectEdits, subscribe: StoreApi<ProjectStoreState>['subscribe'],
  install: (project: LoadedProject) => void, empty: EditableProjectSnapshot
) {
  const { get, set } = access;
  const { invalidateAudio, importAudio, reconnectRecording } = createAudioImports(access, edits);
  const persistence = createPersistence(access, edits, subscribe);
  let request = 0;

  const fromScore = (media: Media, demo = false) =>
    startProject(media, { ...empty, visual: edits.committed().visual }, demo);

  // 所有替换工程的入口共用这个提交点。允许耗时加载被更新的请求抢占，失败不动当前文档和历史。
  async function change(load?: Loader, keepGroup?: string) {
    const ticket = ++request;
    const api = desktop();
    const { projectId } = get();
    const revision = edits.committed();
    const current = () => ticket === request && projectId === get().projectId &&
      revision === edits.committed() && !edits.isDragging();
    if (edits.isDragging()) {
      set({ loadError: '请先结束当前拖动。' });
      return false;
    }
    try {
      const writing = persistence.writing();
      if (writing && !await writing) return false;
      if (!current()) return false;
      const previous = get();
      // 撤销回存档点后不会再弹出确认框，仍要在成功离开时清掉本次会话的过期副本。
      let shouldCleanup = !previous.isDirty && persistence.hasRecovery();
      if (previous.isDirty && api?.confirmChange) {
        const choice = await api.confirmChange(projectName(previous));
        if (!current() || choice === 'cancel') return false;
        if (choice === 'save' && !await persistence.actions.saveProjectToDisk(false, keepGroup)) return false;
        shouldCleanup = choice === 'discard';
        if (!current()) return false;
      }
      const cleanup = () => persistence.cleanup(projectId, previous.recoveryOrigin, keepGroup);
      if (!load) {
        if (shouldCleanup) await cleanup();
        return current();
      }
      const pending = load(current);
      const project = pending instanceof Promise ? await pending : pending;
      if (!project || !current()) return false;
      // 等待读取期间刚好触发的自动恢复，再清理已放弃的副本。
      const recovery = persistence.writing();
      if (recovery) await recovery;
      if (!current()) return false;
      install(project);
      invalidateAudio();
      if (shouldCleanup) await cleanup();
      if (project.savedProject?.filePath) await persistence.remember(project.savedProject.filePath);
      return true;
    } catch (error) {
      if (current()) set({ loadError: error instanceof Error ? error.message : '工程加载失败。' });
      return false;
    }
  }

  function openDocument(select: () => Promise<Media | LoadedProjectPayload | null>) {
    return change(async current => {
      const result = await select();
      if (!result || !current()) return null;
      if ('bytes' in result) return fromScore(result);
      const { contentJson, ...target } = result;
      return restoreProject(contentJson, target, null, current);
    });
  }

  function openProjectFromDisk(filePath?: string) {
    return openDocument(() => {
      const api = desktop();
      if (!api) throw new Error('当前环境未挂载桌面文件 API，无法打开 .s2v 工程。');
      return api.openProjectDialog(filePath);
    });
  }

  function recoverProject(copy: RecoveryCopy) {
    return change(async current => {
      const content = await desktop()!.readRecovery(copy);
      if (!current()) return null;
      return restoreProject(content, null, copy, current);
    }, copy.projectId);
  }

  async function pickMedia(kind: 'score' | 'scoreOrProject' | 'audio') {
    if (kind === 'audio') return importAudio(() => selectMedia(kind));
    const api = desktop();
    await openDocument(() => kind === 'scoreOrProject' && api ? api.openScoreOrProjectDialog() : selectMedia('score'));
  }

  async function importDroppedFile(file: File, offset?: number) {
    const filePath = desktop()?.getPathForFile(file) || null;
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (extension === 's2v') {
      if (filePath) await openProjectFromDisk(filePath);
      else set({ loadError: '无法取得工程文件路径，请使用“打开”。' });
    } else if (AUDIO_EXTENSIONS.includes(extension)) {
      await importAudio(() => droppedMedia(file, filePath), offset);
    } else {
      await change(async current => {
        const media = await droppedMedia(file, filePath);
        return current() ? fromScore(media) : null;
      });
    }
  }

  const actions = {
    ...persistence.actions,
    saveProjectToDisk: (saveAs?: boolean) => {
      request++;
      return persistence.actions.saveProjectToDisk(saveAs);
    },
    pickMedia, importDroppedFile, openProjectFromDisk, recoverProject, reconnectRecording,
    newProject: () => change(() => emptyProject(empty)),
    requestClose: () => change(),
    loadDemoScore: () => change(() => fromScore(demoMedia(), true)),
    loadScoreBytes: (bytes: Uint8Array, fileName: string, filePath: string | null = null) =>
      change(() => fromScore({ bytes, fileName, filePath })),
    importExternalAudioBytes: (bytes: Uint8Array, fileName: string, filePath: string | null = null, offset?: number) =>
      importAudio(() => ({ bytes, fileName, filePath }), offset)
  };
  return { actions, invalidateAudio };
}
