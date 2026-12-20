import fs from 'node:fs/promises';
import path from 'node:path';
import { inspectFont, isFont, type FontMetadata } from './soundFont';

interface Entry {
  stamp: string;
  info: FontMetadata;
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// 仅缓存目录与指纹。采样由实际用到该音源的播放或试听请求单独读取。
export class FontIndex {
  private readonly entries = new Map<string, Entry>();
  private readonly file: string;
  private dirty = false;
  private initialized = false;
  directory: string;

  constructor(private readonly fallback: string, preferences: string) {
    this.directory = fallback;
    this.file = path.join(preferences, 'soundfonts-v1.json');
  }

  async load() {
    if (this.initialized) return;
    this.initialized = true;
    try {
      const saved = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (typeof saved.directory === 'string' && path.isAbsolute(saved.directory)) {
        this.directory = saved.directory;
      }
      for (const [filename, entry] of saved.entries) {
        if (typeof filename === 'string' && isFont(filename) && path.isAbsolute(filename) &&
            /^[a-f0-9]{64}$/.test(entry?.info?.id) && Array.isArray(entry.info.presets) &&
            entry.info.presets.length && entry.info.presets.every((p: FontMetadata['presets'][number]) =>
              typeof p?.name === 'string' && Number.isInteger(p.bank) && Number.isInteger(p.program))) {
          this.entries.set(filename, entry);
        }
      }
    } catch {
      // 缓存不存在或损坏时，在扫描中重建。
      this.dirty = true;
    }
  }

  async save(directory = this.directory) {
    if (!this.dirty && this.directory === directory) return;
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const next = this.file + '.' + process.pid + '.tmp';
    // 默认目录由当前安装位置决定，只有手动指定的目录才跟随偏好设置。
    const settings = { directory: directory === this.fallback ? undefined : directory, entries: [...this.entries] };
    await fs.writeFile(next, JSON.stringify(settings), 'utf8');
    await fs.rename(next, this.file);
    this.directory = directory;
    this.dirty = false;
  }

  *locations(id: string) {
    for (const [file, entry] of this.entries) {
      if (entry.info.id === id) yield file;
    }
  }

  async inspect(file: string): Promise<FontMetadata> {
    if (!path.isAbsolute(file) || !isFont(file)) throw new Error('请指定 .sf2 或 .sf3 音源文件');
    const stat = await fs.stat(file);
    if (!stat.isFile()) throw new Error('不是音源文件');
    const stamp = [stat.size, stat.ino, stat.mtimeMs, stat.ctimeMs].join('/');
    const cached = this.entries.get(file);
    if (cached?.stamp === stamp) return cached.info;
    const info = await inspectFont(file);
    this.entries.set(file, { info, stamp });
    this.dirty = true;
    return info;
  }
}

// 不跟随目录链接，避免循环扫描或意外越过所选目录。
export async function* listFonts(root: string, deep: boolean, warnings: string[]): AsyncGenerator<string> {
  try {
    const files = await fs.readdir(root, { withFileTypes: true });
    for (const file of files) {
      const item = path.join(root, file.name);
      if (file.isFile() && isFont(file.name)) yield item;
      if (deep && file.isDirectory()) yield* listFonts(item, true, warnings);
    }
  } catch (error) {
    warnings.push(`无法读取目录 ${root} · ${message(error)}`);
  }
}
