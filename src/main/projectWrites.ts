import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseS2vProject, S2V_PROJECT_FORMAT, S2V_PROJECT_VERSION } from '@core/project/s2vProjectFile';
import type { SavedProjectInfo } from '@shared/ipcTypes';

export function pathKey(file: string): string {
  if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.s2v') {
    throw new Error('请选择本地 .s2v 工程文件。');
  }
  const absolute = path.resolve(file);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

export function isMissing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

export function checkProject(content: string) {
  const { scoreSource } = parseS2vProject(content);
  if (!scoreSource.embedded) throw new Error('缺少内嵌曲谱，已取消写入。');
}

function digest(data: Buffer) {
  return createHash('sha256').update(data).digest('hex');
}

export async function readProject(file: string) {
  const handle = await fs.open(file, 'r');
  try {
    const data = await handle.readFile();
    const { mtime } = await handle.stat();
    return { data, revision: digest(data), modifiedAt: mtime.toISOString() };
  } finally {
    await handle.close();
  }
}

// 临时文件与目标同目录，保证最终改名不会跨卷。落盘后回读并逐字节比对。
async function prepare(file: string, data: Buffer) {
  const temp = path.join(path.dirname(file), '.' + randomUUID() + '.tmp');
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (!(await fs.readFile(temp)).equals(data)) throw new Error('写入校验不一致。');
    return temp;
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
}

export async function writeAtomic(file: string, content: string) {
  const temp = await prepare(file, Buffer.from(content));
  try {
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

async function keepLegacy(file: string, data: Buffer) {
  let previous;
  try {
    previous = JSON.parse(data.toString());
  } catch {
    return;
  }
  if (previous?.format !== S2V_PROJECT_FORMAT || !Number.isInteger(previous.version) ||
      previous.version < 1 || previous.version >= S2V_PROJECT_VERSION) return;
  // 不覆盖旧版留档，即使用户之后又用旧软件重新编辑过该工程。
  const suffix = '.v' + previous.version + '.s2v';
  const legacy = file + suffix;
  const existing = await fs.readFile(legacy).catch(error => {
    if (!isMissing(error)) throw error;
    return null;
  });
  if (existing?.equals(data)) return;
  const destination = existing ? file + '.' + randomUUID() + suffix : legacy;
  await writeAtomic(destination, data.toString());
}

async function readExisting(file: string) {
  try {
    return await readProject(file);
  } catch (error) {
    if (!isMissing(error)) throw error;
    return null;
  }
}

export async function replaceProject(
  file: string, content: string, expected?: string
): Promise<SavedProjectInfo> {
  checkProject(content);
  const previous = await readExisting(file);
  const conflict = new Error('工程在外部被修改或删除，请另存为新文件或重新打开。');
  if (expected !== undefined && previous?.revision !== expected) throw conflict;
  const data = Buffer.from(content);
  const temp = await prepare(file, data);
  let backup: string | undefined;
  try {
    if (previous) {
      backup = await prepare(file, previous.data);
      await keepLegacy(file, previous.data);
    }
    const { mtime } = await fs.stat(temp);
    if ((await readExisting(file))?.revision !== previous?.revision) throw conflict;
    await fs.rename(temp, file);
    const saved: SavedProjectInfo = {
      filePath: file, fileName: path.basename(file), revision: digest(data), modifiedAt: mtime.toISOString()
    };
    if (backup) {
      // 正式替换失败时，原件和旧 .bak 都不动。替换已成功时务必返回新版本号。
      try {
        await fs.rename(backup, file + '.bak');
      } catch {
        saved.warning = '工程已保存，但无法更新 .bak，上一版保存在 ' + backup;
      }
      backup = undefined;
    }
    return saved;
  } finally {
    await fs.rm(temp, { force: true });
    if (backup) await fs.rm(backup, { force: true });
  }
}
