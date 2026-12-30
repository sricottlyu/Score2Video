import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import type { BinaryFilePayload } from '@shared/ipcTypes';

export const AUDIO_EXTENSIONS = ['wav', 'mp3', 'flac', 'ogg', 'aac', 'm4a'];

export async function recordingHash(file: string, signal?: AbortSignal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk);
  return hash.digest('hex');
}

export async function readBinaryFile(filePath: string, extensions: string[]): Promise<BinaryFilePayload> {
  if (!extensions.includes(path.extname(filePath).slice(1).toLowerCase())) {
    throw new Error('不支持的文件类型。');
  }
  return { filePath, fileName: path.basename(filePath), bytes: await fs.readFile(filePath) };
}

// 逐个流式匹配，只有命中的文件才整份传给渲染进程。跳过链接，避免循环或离开所选目录。
export async function findRecording(root: string, fingerprint: string): Promise<BinaryFilePayload | null> {
  if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error('缺少有效的录音指纹，请手动选择文件。');
  const directories = [root];
  while (directories.length) {
    const directory = directories.pop()!;
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(error => {
      if (directory === root) throw error;
      return [];
    });
    for (const entry of entries) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) directories.push(file);
      if (!entry.isFile() || !AUDIO_EXTENSIONS.includes(path.extname(file).slice(1).toLowerCase())) continue;
      try {
        if (await recordingHash(file) === fingerprint) return await readBinaryFile(file, AUDIO_EXTENSIONS);
      } catch {
        // 其余文件仍可能命中。
      }
    }
  }
  return null;
}
