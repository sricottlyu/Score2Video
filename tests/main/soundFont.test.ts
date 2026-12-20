import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectFont } from '../../src/main/banks/soundFont';

const folder = path.resolve('node_modules/@coderline/alphatab/dist/soundfont');
const copies: string[] = [];

afterEach(async () => {
  for (const file of copies.splice(0)) await fs.unlink(file);
});

describe('SoundFont 音色表与内容指纹', () => {
  it('实际内置文件按库号和音色编号排序，旋律和鼓组各自保留', async () => {
    const info = await inspectFont(path.resolve('src/renderer/public/builtin/MuseScore_General.sf3'));
    expect(info.presets).toHaveLength(309);
    expect(info.presets.filter(p => p.bank === 128)).toHaveLength(37);
    expect(info.presets.slice(0, 128).map(p => p.program)).toEqual(Array.from({ length: 128 }, (_, i) => i));
    expect(info.presets[30]).toEqual({ name: 'Distortion Guitar', bank: 0, program: 30 });
    expect(info.presets.at(-1)?.bank).toBe(128);
  });

  it.each(['sf2', 'sf3'])('读取真实 %s，跳过末条占位记录并保留鼓组', async ext => {
    const file = path.join(folder, 'sonivox.' + ext);
    const info = await inspectFont(file);
    expect(info.id).toBe(createHash('sha256').update(await fs.readFile(file)).digest('hex'));
    expect(info).toMatchObject({
      name: 'SONiVOX EAS GM Wavetable', author: 'Sonic Network, Inc.',
      version: ext === 'sf2' ? '2.1' : '3.0', size: (await fs.stat(file)).size
    });
    expect(info.presets).toHaveLength(132);
    expect(info.presets).toContainEqual({ name: 'DistortionGt', bank: 0, program: 30 });
    expect(info.presets).toContainEqual({ name: 'Standard', bank: 128, program: 0 });
    expect(info.presets.every(p => p.name && p.program <= 127)).toBe(true);
  });

  it.each(['容器错误', '尚未写完', '长度越界', '音色表缺失', '音色表残缺'])('拒绝异常文件 · %s', async issue => {
    const bytes = await fs.readFile(path.join(folder, 'sonivox.sf2'));
    switch (issue) {
      case '容器错误': bytes.write('WAVE', 8); break;
      case '尚未写完': bytes.writeUInt32LE(bytes.length, 4); break;
      case '长度越界': bytes.writeUInt32LE(0xffffffff, bytes.indexOf('INAM') + 4); break;
      case '音色表缺失': bytes.write('----', bytes.indexOf('phdr')); break;
      case '音色表残缺': bytes.writeUInt32LE(1, bytes.indexOf('phdr') + 4); break;
    }
    const file = path.join(os.tmpdir(), `s2v-${process.pid}-${issue}.sf2`);
    await fs.writeFile(file, bytes, { flag: 'wx' });
    copies.push(file);
    await expect(inspectFont(file)).rejects.toThrow(/音源|音色|SoundFont/);
  });
});
