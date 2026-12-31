import { mkdtemp, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { captureDestination, checkSpace, withDelivery } from '../../src/main/export/delivery';

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 's2v-delivery-'));
  file = path.join(dir, '我的合奏 01.mp4');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

it('目标必须来自本机，扩展名与选择一致，不能覆盖录音源文件', async () => {
  await expect(captureDestination('test.mp4', 'mp4')).rejects.toThrow();
  await expect(captureDestination(file + '.exe', 'mp4')).rejects.toThrow();
  await expect(captureDestination(file, 'mp4', file.toUpperCase())).rejects.toThrow(/录音/);
  await expect(captureDestination(file.toUpperCase(), 'mp4')).resolves.toHaveProperty('file', file.toUpperCase());
});

it('空间预算包含临时混音，同时保留容器写尾空间', () => {
  expect(() => checkSpace(100000, { estimatedBytes: 4096, scratchBytes: 200000 })).toThrow(/空间/);
  expect(() => checkSpace(10 ** 9, { estimatedBytes: 4096, scratchBytes: 200000 })).not.toThrow();
});

it.each(['新建', '改写', '删除'])('选定路径后、渲染开始前被外部%s，拒绝开工且保留现场', async change => {
  if (change !== '新建') await writeFile(file, 'old');
  const target = await captureDestination(file, 'mp4');
  if (change === '删除') await unlink(file);
  else await writeFile(file, 'changed');
  let rendered = false;
  await expect(withDelivery(target, new AbortController().signal, async () => {
    rendered = true;
  })).rejects.toThrow(/目标文件已变化/);
  expect(rendered).toBe(false);
  if (change !== '删除') expect(await readFile(file, 'utf8')).toBe('changed');
  expect(await readdir(dir)).toEqual(change === '删除' ? [] : [path.basename(file)]);
});

it('中文文件名在成功封装后一次替换，清理临时混音', async () => {
  await writeFile(file, 'old');
  const target = await captureDestination(file, 'mp4');
  await withDelivery(target, new AbortController().signal, async ({ output, mix }) => {
    await writeFile(mix, 'temporary');
    await writeFile(output, 'new');
    expect(await readFile(file, 'utf8')).toBe('old');
  });
  expect(await readFile(file, 'utf8')).toBe('new');
  expect(await readdir(dir)).toEqual([path.basename(file)]);
});

it.each(['cancel', 'error', 'external', 'empty', 'appeared'])('取消、失败、并发改写都不交付残片 · %s', async reason => {
  const controller = new AbortController();
  if (reason !== 'appeared') await writeFile(file, 'old');
  const target = await captureDestination(file, 'mp4');
  await expect(withDelivery(target, controller.signal, async ({ output, mix }) => {
    await writeFile(mix, 'partial');
    await writeFile(output, reason === 'empty' ? '' : 'new');
    if (reason === 'error') throw new Error('模拟编码失败');
    if (reason === 'cancel') controller.abort();
    if (reason === 'external' || reason === 'appeared') await writeFile(file, 'changed');
  })).rejects.toThrow();
  expect(await readFile(file, 'utf8')).toBe(['external', 'appeared'].includes(reason) ? 'changed' : 'old');
  expect(await readdir(dir)).toEqual([path.basename(file)]);
});
