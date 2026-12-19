import { unzipSync } from 'fflate';
import { SaxesParser } from 'saxes';

const text = new TextDecoder();
const limit = 64 * 1024 * 1024;

// 压缩谱只读取乐器声明所在的文档，避免解开附带的图片、伴奏和其他谱。
function zipEntry(bytes: Uint8Array, name: string): string | undefined {
  const entries = unzipSync(bytes, { filter: f => f.name === name && f.originalSize <= limit });
  if (entries[name]) return text.decode(entries[name]);
}

function xmlFromZip(bytes: Uint8Array): string | undefined {
  const gpif = zipEntry(bytes, 'Content/score.gpif');
  if (gpif) return gpif;
  const manifest = zipEntry(bytes, 'META-INF/container.xml');
  if (!manifest) return;
  let name: string | undefined;
  const parser = new SaxesParser();
  parser.on('opentag', tag => {
    if (tag.name === 'rootfile') name ??= tag.attributes['full-path'];
  });
  parser.write(manifest).close();
  return name ? zipEntry(bytes, name) : undefined;
}

// GP6 的 BCFZ 数据流由原始字节和向前引用的短串构成。长度和偏移字段低位在前。
function expandGpx(bytes: Uint8Array): Uint8Array {
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
  if (size > limit) throw new RangeError();
  const output = new Uint8Array(size);
  let pos = 0, bit = 64;
  function take(width: number, reversed = false) {
    if (bit + width > bytes.length * 8) throw new RangeError();
    let value = 0;
    for (let i = 0; i < width; i++, bit++) {
      const flag = (bytes[bit >> 3] >> (7 - bit % 8)) & 1;
      value |= flag << (reversed ? i : width - 1 - i);
    }
    return value;
  }
  while (pos < size) {
    if (take(1)) {
      const width = take(4), distance = take(width, true);
      const length = Math.min(distance, take(width, true), size - pos);
      if (distance > pos) throw new RangeError();
      output.copyWithin(pos, pos - distance, pos - distance + length);
      pos += length;
    } else {
      const length = take(2, true);
      for (let i = 0; i < length; ++i) output[pos++] = take(8);
    }
  }
  return output;
}

function gpxDocument(bytes: Uint8Array) {
  const fs = bytes.subarray(4);
  const view = new DataView(fs.buffer, fs.byteOffset, fs.length);
  const uint = (offset: number) => view.getUint32(offset, true);
  const block = 4096;
  for (let i = block; i + 152 <= fs.length; i += block) {
    if (uint(i) !== 2 || text.decode(fs.subarray(i + 4, i + 15)) !== 'score.gpif\0') continue;
    const size = uint(i + 140);
    if (size > Math.min(fs.length, limit)) return;
    const result = new Uint8Array(size);
    for (let j = 0; j * block < size; j++) {
      const start = uint(i + 148 + 4 * j) * block;
      const end = start + Math.min(block, size - j * block);
      if (!start || end > fs.length) return;
      result.set(fs.subarray(start, end), j * block);
    }
    return text.decode(result);
  }
}

export function readScoreText(bytes: Uint8Array) {
  const header = text.decode(bytes.subarray(0, 4));
  if (header.startsWith('PK')) return xmlFromZip(bytes);
  if (header === 'BCFZ') return gpxDocument(expandGpx(bytes));
  if (header === 'BCFS') return gpxDocument(bytes);
  return text.decode(bytes);
}
