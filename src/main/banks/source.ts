import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export const changed = '文件内容已变化，请重新定位原音源或手动改选';
export interface BankSource { id: string; path: string; fingerprint: string }

// 播放与导出都按已经建立的目录索引读取，不能直接信任工程里写的音源路径。
export async function readBank(source: BankSource, signal?: AbortSignal) {
  const bytes = await readFile(source.path, { signal });
  if (createHash('sha256').update(bytes).digest('hex') !== source.fingerprint) throw new Error(changed);
  return bytes;
}
