import { createHash } from 'node:crypto';
import fs, { type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import type { BankInfo, Preset } from '@core/audio/mixSettings';

export type FontMetadata = Omit<BankInfo, 'source' | 'path' | 'error'>;
export const isFont = (file: string) => /\.sf[23]$/i.test(file);

function text(bytes: Buffer): string {
  const end = bytes.indexOf(0);
  const content = end < 0 ? bytes : bytes.subarray(0, end);
  const utf8 = content.toString('utf8');
  return (utf8.includes('�') ? content.toString('latin1') : utf8).trim();
}

// RIFF 子块长度不含块头和奇数字节后的填充。只取目录，不将 smpl 采样区读入内存。
async function metadata(file: FileHandle, size: number, filename: string) {
  const incomplete = new Error('音源文件不完整，可能正在写入');
  async function read(offset: number, length: number) {
    const bytes = Buffer.alloc(length);
    const { bytesRead } = await file.read(bytes, 0, length, offset);
    if (bytesRead !== length) throw incomplete;
    return bytes;
  }

  const header = await read(0, 12);
  if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8) !== 'sfbk') {
    throw new Error('不是有效的 SoundFont 音源');
  }
  const end = header.readUInt32LE(4) + 8;
  if (end > size) throw incomplete;

  let name = path.basename(filename);
  let version: string | undefined;
  let author: string | undefined;
  const presets: Preset[] = [];
  let hasSamples = false;
  let hasSampleHeaders = false;
  let chunks = 0;
  async function visit(start: number, limit: number, section = ''): Promise<void> {
    for (let pos = start; pos < limit;) {
      if (pos + 8 > limit || ++chunks > 4096) throw incomplete;
      const chunk = await read(pos, 8);
      const tag = chunk.toString('ascii', 0, 4);
      const length = chunk.readUInt32LE(4);
      const data = pos + 8;
      if (data + length > limit) throw incomplete;
      pos = data + length + (length % 2);
      if (!section && tag === 'LIST' && length >= 4) {
        const kind = (await read(data, 4)).toString('ascii');
        if (['INFO', 'pdta', 'sdta'].includes(kind)) await visit(data + 4, data + length, kind);
      } else if (section === 'INFO') {
        if (tag === 'ifil' && length === 4) {
          const bytes = await read(data, length);
          version = `${bytes.readUInt16LE(0)}.${bytes.readUInt16LE(2)}`;
        }
        if (tag === 'INAM') name = text(await read(data, Math.min(256, length))) || name;
        if (tag === 'IENG') author = text(await read(data, Math.min(256, length))) || undefined;
      } else if (section === 'sdta' && tag === 'smpl') {
        hasSamples = length > 0;
      } else if (section === 'pdta' && tag === 'shdr') {
        hasSampleHeaders = length >= 92 && length % 46 === 0;
      } else if (section === 'pdta' && tag === 'phdr') {
        // 每条 38 字节，最后一条是结束标记，部分 SF3 不写 "EOP" 名称。
        if (length % 38 !== 0 || length < 76 || length > 65536 * 38 || presets.length) {
          throw new Error('音色表长度异常');
        }
        const table = await read(data, length);
        for (let i = 0; i < length - 38; i += 38) {
          const program = table.readUInt16LE(i + 20);
          const bank = table.readUInt16LE(i + 22);
          if (program > 127) continue;
          const title = text(table.subarray(i, i + 20));
          presets.push({ name: title || `音色 ${bank}/${program}`, program, bank });
        }
      }
    }
  }
  await visit(12, end);
  if (!hasSamples || !hasSampleHeaders || !presets.length) throw new Error('音源缺少采样或音色表');
  presets.sort((a, b) => a.bank - b.bank || a.program - b.program);
  return { name, version, author, presets };
}

export async function inspectFont(filename: string): Promise<FontMetadata> {
  if (!isFont(filename)) throw new Error('仅支持 .sf2 或 .sf3 音源');
  const file = await fs.open(filename, 'r');
  try {
    const before = await file.stat();
    if (!before.isFile()) throw new Error('不是音源文件');
    const info = await metadata(file, before.size, filename);
    const hash = createHash('sha256');
    const stream = file.createReadStream({ start: 0, autoClose: false, highWaterMark: 512 * 1024 });
    for await (const part of stream) hash.update(part);
    const after = await file.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
      throw new Error('音源正在写入，请稍后重试');
    }
    return { ...info, id: hash.digest('hex'), size: before.size };
  } finally {
    await file.close();
  }
}
