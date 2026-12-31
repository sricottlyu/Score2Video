import fs from 'node:fs/promises';
import path from 'node:path';
import type { ExportProfile } from '@core/video/exportProfile';

export interface StagingFiles { output: string; mix: string }
interface Destination { readonly file: string; readonly revision: string | null }

// 系统保存框确认的是当时的目标。连“不存在”也要记住，后续空间提示不能刷新这一版本。
export async function captureDestination(
  file: string, format: ExportProfile['format'], recording?: string | null
): Promise<Destination> {
  if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.' + format) {
    throw new Error('请指定扩展名为 .' + format + ' 的文件。');
  }
  if (recording && path.resolve(file).toLowerCase() === path.resolve(recording).toLowerCase()) {
    throw new Error('请使用新文件名，不能覆盖工程正在使用的录音。');
  }
  return { file, revision: await revision(file) };
}

export function checkSpace(free: number, p: Pick<ExportProfile, 'estimatedBytes' | 'scratchBytes'>) {
  const mib = 1024 * 1024;
  // 压缩码率只能预估。明显不足时阻止开始，可能不足时由保存窗口提示。
  if (free < p.scratchBytes + Math.min(64 * mib, p.estimatedBytes) + mib) {
    throw new Error('目标磁盘空间不足，请清理空间或更换保存位置。');
  }
  return free >= p.scratchBytes + p.estimatedBytes + mib;
}

async function revision(file: string) {
  const info = await fs.lstat(file, { bigint: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
  });
  if (!info) return null;
  if (!info.isFile()) throw new Error('导出目标须为普通文件。');
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join('-');
}

async function verifyDestination(target: Destination) {
  if (target.revision !== await revision(target.file)) {
    throw new Error('导出目标文件已变化，已停止导出。请另选位置。');
  }
}

// 父进程保管临时文件，即使绘制进程异常退出也能清理。文件始终在同一磁盘交付。
export async function withDelivery(
  target: Destination, signal: AbortSignal, render: (files: StagingFiles) => Promise<void>
) {
  signal.throwIfAborted();
  const { file } = target;
  const dir = await fs.mkdtemp(path.join(path.dirname(file), '.score2video-'));
  try {
    await verifyDestination(target);
    signal.throwIfAborted();
    const output = path.join(dir, 'render' + path.extname(file));
    await render({ output, mix: path.join(dir, 'mix.f32le') });
    signal.throwIfAborted();
    if (!(await fs.stat(output)).size) throw new Error('编码器没有写出内容。');
    await verifyDestination(target);
    signal.throwIfAborted();
    await fs.rename(output, file);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}
