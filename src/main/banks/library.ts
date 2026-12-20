import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BUILTIN, type BankInfo, type BankRef } from '@core/audio/mixSettings';
import type { BankCatalog, BankDestination, BankResult } from '@shared/banks';
import { FontIndex, listFonts, message } from './fontIndex';
import { isFont, type FontMetadata } from './soundFont';

export function defaultLibraryPath(local: string, portable?: string): string {
  return path.join(portable || path.join(local, 'Score2Video'), 'SoundFonts');
}

function reference(info: BankRef): BankRef {
  return info.id === BUILTIN.id ? BUILTIN : { id: info.id, name: info.name, path: info.path };
}

function failure(ref: BankRef, source: BankInfo['source'], error: string): BankInfo {
  return { ...ref, source, error, presets: [], size: 0 };
}

const changed = '文件内容已变化，请重新定位原音源或手动改选';
const missing = '找不到音源，请重新定位';

export class BankLibrary {
  private readonly index: FontIndex;
  private all = new Map<string, BankInfo>();
  private builtinHash?: string;

  constructor(private readonly builtin: string, fallback: string, preferences: string) {
    this.index = new FontIndex(fallback, preferences);
  }

  async setDirectory(directory: string) {
    if (!path.isAbsolute(directory)) throw new Error('请选择音源库目录');
    await this.index.load();
    await fs.mkdir(directory, { recursive: true });
    await this.index.save(directory);
  }

  // 按内容识别。文件名、文件路径、音源自带名称均不能作为自动绑定的依据。
  private async reconnect(ref: BankRef): Promise<BankInfo> {
    const paths = new Set(this.index.locations(ref.id));
    let reason = missing;
    const test = async (file: string): Promise<BankInfo | undefined> => {
      try {
        const info = await this.index.inspect(file);
        if (info.id === ref.id) return { ...info, path: file, source: 'temporary' };
        if (file === ref.path) reason = changed;
      } catch (error) {
        if (file === ref.path && (error as NodeJS.ErrnoException).code !== 'ENOENT') reason = message(error);
      }
    };

    if (ref.path && path.isAbsolute(ref.path) && isFont(ref.path)) paths.add(ref.path);
    for (const file of paths) {
      const match = await test(file);
      if (match) return match;
    }
    // 临时文件改名仅在原目录查找。更远的位置由用户主动选定，避免不受控地遍历磁盘。
    for (const folder of new Set([...paths].map(file => path.dirname(file)))) {
      for await (const file of listFonts(folder, false, [])) {
        if (paths.has(file)) continue;
        const match = await test(file);
        if (match) return match;
      }
    }
    return failure(ref, 'temporary', reason);
  }

  async scan(refs: BankRef[] = []): Promise<BankCatalog> {
    await this.index.load();
    const { directory } = this.index;
    const warnings: string[] = [];
    const entries = new Map<string, BankInfo>();
    let builtinHash: string | undefined;
    try {
      const info = await this.index.inspect(this.builtin);
      builtinHash = info.id;
      const name = info.name.replaceAll('_', ' ');
      entries.set(BUILTIN.id, { ...info, name, id: BUILTIN.id, path: this.builtin, source: 'builtin' });
    } catch (error) {
      entries.set(BUILTIN.id, failure({ ...BUILTIN, path: this.builtin }, 'builtin', message(error)));
    }
    try {
      await fs.mkdir(directory, { recursive: true });
      for await (const file of listFonts(directory, true, warnings)) {
        try {
          const info = await this.index.inspect(file);
          if (!entries.has(info.id) && info.id !== builtinHash) {
            entries.set(info.id, { ...info, path: file, source: 'library' });
          }
        } catch (error) {
          const ref = { id: 'error:' + file, path: file, name: path.basename(file) };
          entries.set(ref.id, failure(ref, 'library', message(error)));
        }
      }
    } catch (error) {
      warnings.push(`音源库不可用 · ${message(error)}`);
    }

    for (const ref of refs) {
      if (!entries.has(ref.id) && /^[a-f0-9]{64}$/.test(ref.id)) {
        entries.set(ref.id, await this.reconnect(reference(ref)));
      }
    }
    this.all = entries;
    this.builtinHash = builtinHash;
    await this.index.save().catch(error => warnings.push('音源索引无法保存 · ' + message(error)));
    return { directory, banks: [...entries.values()], warnings };
  }

  // 文件对话框在主进程打开，只使用本次选择的路径，不接受来自网页的复制路径。
  async add(files: string[], destination: BankDestination): Promise<BankResult> {
    await this.scan([...this.all.values()].filter(bank => bank.source === 'temporary'));
    const results = new Map<string, BankRef>();
    const errors: string[] = [];
    for (const file of files) {
      try {
        const info = await this.index.inspect(file);
        const existing = this.all.get(info.id);
        if (info.id === this.builtinHash) results.set(BUILTIN.id, BUILTIN);
        else if (existing?.source === 'library') results.set(info.id, reference(existing));
        else if (!results.has(info.id)) {
          const target = destination === 'library' ? await this.copy(file, info) : file;
          results.set(info.id, { id: info.id, name: info.name, path: target });
        }
      } catch (error) {
        errors.push(`${path.basename(file)} · ${message(error)}`);
      }
    }
    await this.index.save().catch(error => errors.push(message(error)));
    return { refs: [...results.values()], errors };
  }

  private async copy(file: string, info: FontMetadata): Promise<string> {
    const { name, ext } = path.parse(file);
    for (let number = 1; ; number++) {
      const suffix = number === 1 ? '' : ` (${number})`;
      const target = path.join(this.index.directory, name + suffix + ext);
      try {
        await fs.copyFile(file, target, constants.COPYFILE_EXCL);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw error;
      }
      if ((await this.index.inspect(target)).id !== info.id) throw new Error(changed);
      return target;
    }
  }

  async promote(id: string): Promise<BankRef> {
    const bank = this.all.get(id);
    if (!bank || bank.error || !bank.path) throw new Error(missing);
    if (bank.source !== 'temporary') return reference(bank);
    const info = await this.index.inspect(bank.path);
    if (info.id !== id) throw new Error(changed);
    const { refs, errors } = await this.add([bank.path], 'library');
    if (!refs.length) throw new Error(errors.join('，'));
    if (refs[0].id !== id) throw new Error(changed);
    return refs[0];
  }

  async locate(ids: string[], selected: string, folder: boolean): Promise<BankResult> {
    await this.index.load();
    const pending = new Set(ids);
    const errors: string[] = [];
    const refs: BankRef[] = [];
    const files = folder ? listFonts(selected, true, errors) : [selected];
    for await (const file of files) {
      try {
        const info = await this.index.inspect(file);
        if (pending.delete(info.id)) refs.push({ id: info.id, path: file, name: info.name });
        if (!pending.size) break;
      } catch (error) {
        errors.push(`${path.basename(file)} · ${message(error)}`);
      }
    }
    if (pending.size) errors.push(`还有 ${pending.size} 个音源内容不匹配或未找到，已保留原引用`);
    await this.index.save().catch(error => errors.push(message(error)));
    return { refs, errors };
  }

  async location(id?: string): Promise<string> {
    await this.index.load();
    if (id === undefined) {
      await fs.mkdir(this.index.directory, { recursive: true });
      return this.index.directory;
    }
    const item = this.all.get(id);
    if (!item?.path || (item.error && item.source !== 'library')) throw new Error(missing);
    await fs.access(item.path);
    return item.path;
  }

  // 目录缓存只加快列表刷新。读取采样后再核对实际内容，拒绝扫描后被替换的文件。
  async bytes(id: string): Promise<Uint8Array> {
    const bank = this.all.get(id);
    if (!bank?.path || bank.error) throw new Error(bank?.error ?? missing);
    const expected = id === BUILTIN.id ? this.builtinHash : id;
    const bytes = await fs.readFile(bank.path);
    if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error(changed);
    return bytes;
  }
}
