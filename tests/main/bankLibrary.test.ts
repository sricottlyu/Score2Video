import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BankRef } from '@core/audio/mixSettings';
import { BankLibrary, defaultLibraryPath } from '../../src/main/banks/library';
import * as parser from '../../src/main/banks/soundFont';

const builtin = path.resolve('node_modules/@coderline/alphatab/dist/soundfont/sonivox.sf2');
const compressed = builtin.replace(/2$/, '3');
let base: string;
let library: string;
let external: string;
let banks: BankLibrary;
const open = () => new BankLibrary(builtin, library, path.join(base, 'prefs'));

beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 's2v-banks-'));
  library = path.join(base, 'library');
  external = path.join(base, 'temporary.SF3');
  await fs.copyFile(compressed, external);
  banks = open();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(base, { recursive: true, force: true });
});

describe('本地音源目录', () => {
  it('安装版与便携版目录互不干扰', () => {
    expect(defaultLibraryPath(base)).toBe(path.join(base, 'Score2Video', 'SoundFonts'));
    expect(defaultLibraryPath(base, library)).toBe(path.join(library, 'SoundFonts'));
  });

  it('绿色版迁移时默认音源库跟随新目录，保留用户手动选择的库', async () => {
    await banks.scan();
    const moved = path.join(base, 'new-program', 'SoundFonts');
    const next = new BankLibrary(builtin, moved, path.join(base, 'prefs'));
    expect((await next.scan()).directory).toBe(moved);
    await next.setDirectory(library);
    const again = new BankLibrary(builtin, moved, path.join(base, 'prefs'));
    expect((await again.scan()).directory).toBe(library);
  });

  it('初始只有独立内置音源，扫描子目录、忽略非音源、隔离损坏文件并按内容去重', async () => {
    const initial = await banks.scan();
    expect(initial.banks.map(b => b.id)).toEqual(['builtin']);
    const sub = path.join(library, '更多');
    await fs.mkdir(sub);
    await fs.copyFile(external, path.join(sub, 'test.SF3'));
    await fs.copyFile(external, path.join(library, 'renamed.sf3'));
    await fs.writeFile(path.join(library, 'noise.mp3'), '');
    const bad = path.join(library, 'writing.sf2');
    await fs.writeFile(bad, 'RIFF');
    const { banks: results } = await banks.scan();
    expect(results).toHaveLength(3);
    expect(results.filter(b => b.error)).toMatchObject([{ path: bad, error: expect.stringContaining('写入') }]);
    await fs.copyFile(builtin, bad);
    expect((await banks.scan()).banks.filter(b => b.error)).toEqual([]);
  });

  it('目录缓存跨重启复用，改动后仅重建变化的文件，旧引用不跟随同路径的新内容', async () => {
    const spy = vi.spyOn(parser, 'inspectFont');
    await fs.mkdir(library);
    const target = path.join(library, 'copy.sf3');
    await fs.copyFile(external, target);
    const ref = (await banks.scan()).banks[1];
    expect(spy).toHaveBeenCalledTimes(2);
    await open().scan([ref]);
    expect(spy).toHaveBeenCalledTimes(2);
    const changed = await fs.readFile(target);
    changed.write('Other Bass', changed.indexOf('DistortionGt'));
    await fs.writeFile(target, changed);
    await expect(banks.bytes(ref.id)).rejects.toThrow(/变化/);
    const { banks: list } = await banks.scan([ref]);
    expect(spy).toHaveBeenCalledTimes(3);
    expect(list.find(b => b.id === ref.id)?.error).toMatch(/变化/);
    expect(list.find(b => b.source === 'library' && !b.error)?.id).not.toBe(ref.id);
    await expect(banks.bytes(ref.id)).rejects.toThrow();
    await expect(banks.bytes('../test')).rejects.toThrow();
  });

  it('临时音源重开、同目录改名、查找后按内容重连，不能按文件名猜', async () => {
    const { refs: [ref] } = await banks.add([external], 'temporary');
    expect(ref).toEqual({ id: expect.stringMatching(/^[\da-f]{64}$/), path: external, name: expect.any(String) });
    expect((await open().scan([ref])).banks[1].source).toBe('temporary');
    const renamed = path.join(base, '重新命名.sf3');
    await fs.rename(external, renamed);
    expect((await banks.scan([ref])).banks[1]).toMatchObject({ id: ref.id, path: renamed });
    const root = path.join(base, 'new');
    await fs.mkdir(path.join(root, 'deep'), { recursive: true });
    const actual = path.join(root, 'deep', '真实文件.sf3');
    await fs.rename(renamed, actual);
    await fs.copyFile(builtin, external);
    expect((await banks.scan([ref])).banks.find(b => b.id === ref.id)?.error).toBeTruthy();
    expect((await banks.locate([ref.id], external, false)).refs).toEqual([]);
    expect((await banks.locate([ref.id], actual, false)).refs).toEqual([{ ...ref, path: actual }]);
    expect((await banks.locate([ref.id], root, true)).refs).toEqual([{ ...ref, path: actual }]);
    expect((await open().scan([ref])).banks[1].id).toBe(ref.id);
    expect((await banks.scan()).banks).toHaveLength(1);
  });

  it('临时复制、批量添加保护同名不同内容的原件，重命名与迁移后仍可用', async () => {
    const { refs: [temp] } = await banks.add([external], 'temporary');
    await banks.scan([temp]);
    const existing = path.join(library, path.basename(external));
    await fs.copyFile(builtin, existing);
    const promoted = await banks.promote(temp.id);
    expect(promoted.path).not.toBe(existing);
    expect(promoted.id).toBe(temp.id);
    expect(Buffer.compare(await fs.readFile(existing), await fs.readFile(builtin))).toBe(0);
    const { errors, refs } = await banks.add([external, existing, external, path.join(base, 'none.sf2')], 'library');
    expect(errors).toHaveLength(1);
    expect(new Set(refs.map(r => r.id))).toHaveLength(2);
    expect(await fs.readdir(library)).toHaveLength(2);
    const other = path.join(base, 'alt');
    await fs.mkdir(other);
    await fs.rename(promoted.path!, path.join(other, 'moved.sf3'));
    await banks.setDirectory(other);
    const fresh = open();
    const next = await fresh.scan([temp]);
    expect(next.directory).toBe(other);
    expect(next.banks).toHaveLength(2);
    expect(next.banks[1]).toMatchObject({ id: temp.id, source: 'library' });
    expect(Buffer.compare(await fresh.bytes(temp.id), await fs.readFile(external))).toBe(0);
  });

  it('添加或复制其他文件时，仍能从当前工程的临时音源读取采样', async () => {
    const { refs: [temporary] } = await banks.add([external], 'temporary');
    await banks.scan([temporary]);
    await banks.add([builtin], 'library');
    expect(await banks.location(temporary.id)).toBe(external);
    expect(await banks.location()).toBe(library);
    expect(Buffer.compare(await banks.bytes(temporary.id), await fs.readFile(external))).toBe(0);
    await expect(banks.location(external)).rejects.toThrow();
  });

  it('缺失、篡改与非音源路径只保留告警，不自动替换或返回任意字节', async () => {
    const refs: BankRef[] = [
      { id: 'a'.repeat(64), path: path.join(base, 'none.sf2'), name: '缺失' },
      { id: 'b'.repeat(64), path: external, name: '篡改' },
      { id: 'c'.repeat(64), path: path.join(base, 'other.txt'), name: '非音源' }
    ];
    const results = await banks.scan(refs);
    expect(results.banks.map(b => b.id)).toEqual(['builtin', ...refs.map(r => r.id)]);
    expect(results.banks.filter(b => b.error)).toHaveLength(3);
    for (const ref of refs) await expect(banks.bytes(ref.id)).rejects.toThrow();
  });
});
