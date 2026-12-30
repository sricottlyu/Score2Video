import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { defaultSound } from '@core/audio/mixSettings';
import { ProjectStorage } from '../../src/main/projectStorage';
import { findRecording } from '../../src/main/recordings';

let root: string;
let file: string;
let storage: ProjectStorage;
const content = (revision: number, version = 6) => JSON.stringify({
  format: 'score2video-project', version,
  snapshot: { revision, sound: defaultSound(), measures: [{ numerator: 4, denominator: 4 }] },
  scoreSource: { fileName: 'demo', kind: 'demo', embedded: 'YWJj' }
});
const save = (revision: number) => storage.save({ contentJson: content(revision) }, file);
const read = (suffix = '') => fs.readFile(file + suffix, 'utf8');

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 's2v-'));
  file = path.join(root, 'test.s2v');
  storage = new ProjectStorage(path.join(root, 'data'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

describe('工程文件写入', () => {
  it('只允许选择器和本进程实际打开的工程作为目标，写入串行且核对磁盘内容', async () => {
    const target = await save(1);
    const other = new ProjectStorage(root);
    await expect(other.save({ target, contentJson: content(2) })).rejects.toThrow();
    await expect(storage.save({ target: { ...target, filePath: file + '.json' }, contentJson: content(2) })).rejects.toThrow();
    const { contentJson, ...opened } = await other.open(file);
    expect(contentJson).toEqual(content(1));
    const first = other.save({ target: opened, contentJson: content(2) });
    const second = other.save({ target: opened, contentJson: content(3) });
    await expect(first).resolves.toMatchObject({ filePath: file });
    await expect(second).rejects.toThrow(/外部/);
    expect(await read()).toEqual(content(2));
    expect(await read('.bak')).toEqual(content(1));
    await fs.writeFile(file, content(4));
    await expect(storage.save({ target, contentJson: content(5) })).rejects.toThrow(/外部/);
    expect(await read()).toEqual(content(4));
    expect(await read('.bak')).toEqual(content(1));
  });

  it('模拟提交时文件占用，原件和上一版备份不变，并能继续保存', async () => {
    await save(1);
    const target = await save(2);
    const rename = fs.rename.bind(fs);
    const busy = vi.spyOn(fs, 'rename').mockImplementation((source, dest) =>
      dest === file ? Promise.reject(new Error('EBUSY')) : rename(source, dest));
    await expect(storage.save({ target, contentJson: content(3) })).rejects.toThrow('EBUSY');
    busy.mockRestore();
    expect(await read()).toEqual(content(2));
    expect(await read('.bak')).toEqual(content(1));
    expect((await fs.readdir(root)).filter(f => f.endsWith('.tmp'))).toEqual([]);
    await expect(storage.save({ target, contentJson: 'invalid' })).rejects.toThrow();
    await storage.save({ target, contentJson: content(3) });
    expect(await read('.bak')).toEqual(content(2));
  });

  it('另存为选中同一路径也不能绕过外部修改保护，升级后旧文件仍可打开', async () => {
    await fs.writeFile(file, content(1, 2));
    const { contentJson, ...target } = await storage.open(file);
    const next = await storage.save({ target, contentJson: content(2) });
    await storage.save({ target: next, contentJson: content(3) });
    expect(await read('.v2.s2v')).toBe(contentJson);
    await expect(storage.save({ target, contentJson: content(4) }, file)).rejects.toThrow(/外部/);
    expect(await read()).toBe(content(3));
  });

  it.each([4, 5])('首次升级保留第 %i 版工程', async version => {
    await fs.writeFile(file, content(1, version));
    await save(2);
    expect(await read('.v' + version + '.s2v')).toBe(content(1, version));
  });

  it('校验不完整的工程、临时文件损坏和准备期间改写的原件，三者均不得提交', async () => {
    const target = await save(1);
    const write = () => storage.save({ target, contentJson: content(2) });
    const malformed = JSON.stringify({ ...JSON.parse(content(2)), snapshot: {} });
    await expect(storage.save({ target, contentJson: malformed })).rejects.toThrow();
    const realRead = fs.readFile.bind(fs);
    const damaged = vi.spyOn(fs, 'readFile').mockResolvedValueOnce(Buffer.from('partial'));
    await expect(write()).rejects.toThrow(/校验/);
    damaged.mockRestore();
    expect(await read()).toBe(content(1));
    const during = vi.spyOn(fs, 'readFile').mockImplementationOnce(async temp => {
      await fs.writeFile(file, content(9));
      return realRead(temp);
    });
    await expect(write()).rejects.toThrow(/外部/);
    during.mockRestore();
    expect(await read()).toBe(content(9));
    expect(await fs.readdir(root)).toEqual(['test.s2v']);
  });
});

describe('全局偏好和恢复副本', () => {
  it('未命名工程各保留最近五版，可延后、重启、恢复或只放弃指定的副本', async () => {
    const a = randomUUID(), b = randomUUID();
    expect(await storage.list()).toMatchObject({ interval: 60, recent: [], recoveries: [] });
    const store = (projectId: string, revision: number) =>
      storage.writeRecovery({ projectId, contentJson: content(revision), title: '未命名', target: null });
    for (let i = 0; i < 6; i++) await store(a, i);
    await store(b, 42);
    const fresh = new ProjectStorage(path.join(root, 'data'));
    const { recoveries } = await fresh.list();
    expect(recoveries).toHaveLength(6);
    const copies = recoveries.filter(c => c.projectId === a);
    expect(await Promise.all(copies.map(c => fresh.readRecovery(c)))).toEqual([5, 4, 3, 2, 1].map(n => content(n)));
    await fresh.discard(a, copies[2].id);
    expect((await fresh.list()).recoveries.filter(c => c.projectId === a)).toHaveLength(2);
    await fresh.discard(a);
    expect((await fresh.list()).recoveries.map(c => c.projectId)).toEqual([b]);
    await expect(storage.discard('../data')).rejects.toThrow();
    await expect(storage.readRecovery({ ...copies[0], id: '..' })).rejects.toThrow();
  });

  it('最近列表去重、全局间隔支持关闭并可持久化，自动恢复不写正式存档', async () => {
    const target = await save(1);
    await storage.remember(file);
    await storage.remember(file);
    for (const interval of [30, 60, 120, 300, 600, 900, 0]) await storage.setInterval(interval);
    await expect(storage.setInterval(-1)).rejects.toThrow();
    await storage.writeRecovery({ projectId: randomUUID(), title: 'test', target, contentJson: content(2) });
    const fresh = await new ProjectStorage(path.join(root, 'data')).list();
    expect(fresh).toMatchObject({ interval: 0, recent: [file], recoveries: [{ target }] });
    expect(await read()).toEqual(content(1));
  });

  it('损坏的副本或偏好设置不能阻挡其他工程恢复', async () => {
    const projectId = randomUUID();
    const write = (i: number) => storage.writeRecovery({ projectId, title: '未命名', target: null, contentJson: content(i) });
    await Promise.all([write(1), write(2)]);
    const [first] = (await storage.list()).recoveries;
    await fs.writeFile(path.join(root, 'data', 'recoveries', projectId, first.id + '.recovery'), 'broken');
    await fs.writeFile(path.join(root, 'data', 'projects.json'), 'broken');
    const { recoveries, warning } = await storage.list();
    expect(warning).toBeTruthy();
    expect(recoveries).toHaveLength(1);
    expect(await storage.readRecovery(recoveries[0])).toEqual(content(1));
  });
});

it('跨子目录按录音内容查找，忽略同名不同内容和不支持的文件', async () => {
  await fs.mkdir(path.join(root, 'takes'));
  await fs.writeFile(path.join(root, 'takes', 'new.MP3'), 'abc');
  await fs.writeFile(path.join(root, 'old.mp3'), 'xyz');
  await fs.writeFile(path.join(root, 'old.txt'), 'abc');
  const found = await findRecording(root, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  expect(found?.fileName).toBe('new.MP3');
  expect(await findRecording(root, '0'.repeat(64))).toBeNull();
});
