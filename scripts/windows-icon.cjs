const fs = require('node:fs/promises');
const { createCanvas, loadImage } = require('@napi-rs/canvas');

// Windows 图标由多份独立的 PNG 和一张偏移表组成，任务栏和资源管理器共用应用标志。
module.exports = async function windowsIcon(svg, target) {
  const image = await loadImage(await fs.readFile(svg));
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  const images = sizes.map((size, i) => {
    const canvas = createCanvas(size, size);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, size, size);
    const data = canvas.toBuffer('image/png');
    const start = 6 + 16 * i;
    header[start] = header[start + 1] = size % 256;
    header.writeUInt16LE(1, start + 4);
    header.writeUInt16LE(32, start + 6);
    header.writeUInt32LE(data.length, start + 8);
    header.writeUInt32LE(offset, start + 12);
    offset += data.length;
    return data;
  });
  await fs.writeFile(target, Buffer.concat([header, ...images]));
};
