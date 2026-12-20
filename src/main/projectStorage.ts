import fs from 'node:fs/promises';
import path from 'node:path';
import {
  RECOVERY_INTERVALS, type LoadedProjectPayload, type ProjectList, type RecoveryCopy,
  type RecoveryRequest, type SavedProjectInfo, type SaveProjectRequest
} from '@shared/ipcTypes';
import { checkProject, isMissing, pathKey, readProject, replaceProject, writeAtomic } from './projectWrites';

const validProjectId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const validCopyId = /^\d{13}$/;

async function entries(folder: string) {
  return fs.readdir(folder).catch(error => {
    if (!isMissing(error)) throw error;
    return [];
  });
}

function checkInterval(seconds: number) {
  if (!RECOVERY_INTERVALS.some(value => seconds === value)) throw new Error('无效的自动恢复间隔。');
}

// 同一个队列负责正式写入、恢复与偏好。读取排在此前的写入之后，单次失败不能阻塞后续操作。
export class ProjectStorage {
  private queue = Promise.resolve();
  private readonly opened = new Set<string>();
  private readonly preferences: string;
  private readonly recoveries: string;

  constructor(private root: string) {
    this.preferences = path.join(root, 'projects.json');
    this.recoveries = path.join(root, 'recoveries');
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.queue.then(operation);
    this.queue = pending.then(() => {}, () => {});
    return pending;
  }

  open(filePath: string): Promise<LoadedProjectPayload> {
    return this.run(async () => {
      const key = pathKey(filePath);
      const { data, revision, modifiedAt } = await readProject(filePath);
      this.opened.add(key);
      return { filePath, fileName: path.basename(filePath), contentJson: data.toString(), revision, modifiedAt };
    });
  }

  // selected 只能由主进程的原生保存对话框提供，工程 JSON 中的路径永远不授予写权限。
  save({ contentJson, target }: SaveProjectRequest, selected?: string): Promise<SavedProjectInfo> {
    return this.run(async () => {
      const file = selected ?? target?.filePath;
      if (!file || (!selected && !this.opened.has(pathKey(file)))) {
        throw new Error('请先选择工程保存位置。');
      }
      const key = pathKey(file);
      const sameFile = target && pathKey(target.filePath) === key;
      if (sameFile && !target.revision) throw new Error('未知工程版本，请另存为新文件。');
      const result = await replaceProject(file, contentJson, sameFile ? target.revision : undefined);
      this.opened.add(key);
      return result;
    });
  }

  private async settings(): Promise<Pick<ProjectList, 'recent' | 'interval'>> {
    try {
      const { recent, interval } = JSON.parse(await fs.readFile(this.preferences, 'utf8'));
      checkInterval(interval);
      if (!Array.isArray(recent)) throw new Error();
      return { recent: recent.filter(file => typeof file === 'string'), interval };
    } catch (error) {
      if (!isMissing(error)) throw new Error('无法读取工程偏好设置。');
      return { recent: [], interval: 60 };
    }
  }

  private async storeSettings(settings: Pick<ProjectList, 'recent' | 'interval'>) {
    await fs.mkdir(this.root, { recursive: true });
    await writeAtomic(this.preferences, JSON.stringify(settings));
  }

  remember(file: string) {
    return this.run(async () => {
      const key = pathKey(file);
      if (!this.opened.has(key)) throw new Error('未知工程路径。');
      const { recent, interval } = await this.settings();
      const files = [file, ...recent.filter(item => pathKey(item) !== key)].slice(0, 12);
      await this.storeSettings({ recent: files, interval });
    });
  }

  setInterval(interval: number) {
    return this.run(async () => {
      checkInterval(interval);
      await this.storeSettings({ ...await this.settings(), interval });
    });
  }

  private folder(projectId: string) {
    if (!validProjectId.test(projectId)) throw new Error('无效的工程编号。');
    return path.join(this.recoveries, projectId);
  }

  private copyPath(projectId: string, id: string) {
    if (!validCopyId.test(id)) throw new Error('无效的副本编号。');
    return path.join(this.folder(projectId), id + '.recovery');
  }

  private async copyIds(projectId: string) {
    return (await entries(this.folder(projectId))).filter(name => /^\d{13}\.recovery$/.test(name))
      .map(name => name.slice(0, 13)).sort().reverse();
  }

  writeRecovery({ projectId, title, target, contentJson }: RecoveryRequest) {
    return this.run(async () => {
      checkProject(contentJson);
      const folder = this.folder(projectId);
      await fs.mkdir(folder, { recursive: true });
      const ids = await this.copyIds(projectId);
      const id = String(Math.max(Date.now(), Number(ids[0] ?? 0) + 1));
      const metadata = JSON.stringify({ title, target, createdAt: new Date().toISOString() });
      if (Buffer.byteLength(metadata) >= 65536) throw new Error('恢复信息过长。');
      await writeAtomic(this.copyPath(projectId, id), metadata + '\n' + contentJson);
      // 新副本落盘后才淘汰旧副本。每份独立包含全部工程，不依赖原件。
      for (const old of ids.slice(4)) await fs.unlink(this.copyPath(projectId, old));
    });
  }

  private async readHeader(projectId: string, id: string): Promise<RecoveryCopy> {
    // 启动时只读第一行，避免把所有工程的内嵌曲谱载入内存。
    const handle = await fs.open(this.copyPath(projectId, id), 'r');
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(65536));
      const newline = buffer.subarray(0, bytesRead).indexOf(10);
      if (newline < 0) throw new Error('恢复副本头损坏。');
      const { title, target, createdAt } = JSON.parse(buffer.toString('utf8', 0, newline));
      if (typeof title !== 'string' || typeof createdAt !== 'string') throw new Error('无效的恢复信息。');
      return { id, projectId, title, target, createdAt };
    } finally {
      await handle.close();
    }
  }

  list(): Promise<ProjectList> {
    return this.run(async () => {
      const recoveries: RecoveryCopy[] = [];
      let warning: string | undefined;
      for (const projectId of await entries(this.recoveries)) {
        if (!validProjectId.test(projectId)) continue;
        for (const id of await this.copyIds(projectId)) {
          try {
            recoveries.push(await this.readHeader(projectId, id));
          } catch {
            warning = '部分恢复副本无法读取，已保留在磁盘上。';
          }
        }
      }
      const settings = await this.settings().catch(() => {
        warning = '无法读取工程偏好设置，暂用默认恢复间隔。';
        return { recent: [], interval: 60 };
      });
      return { ...settings, recoveries: recoveries.sort((a, b) => b.id.localeCompare(a.id)), warning };
    });
  }

  readRecovery({ projectId, id }: RecoveryCopy) {
    return this.run(async () => {
      const raw = await fs.readFile(this.copyPath(projectId, id), 'utf8');
      const content = raw.slice(raw.indexOf('\n') + 1);
      checkProject(content);
      return content;
    });
  }

  discard(projectId: string, throughId?: string) {
    return this.run(async () => {
      if (throughId !== undefined && !validCopyId.test(throughId)) throw new Error('无效的副本编号。');
      for (const id of await this.copyIds(projectId)) {
        if (!throughId || id <= throughId) await fs.unlink(this.copyPath(projectId, id));
      }
      if (!(await entries(this.folder(projectId))).length) {
        await fs.rmdir(this.folder(projectId)).catch(error => {
          if (!isMissing(error)) throw error;
        });
      }
    });
  }
}
