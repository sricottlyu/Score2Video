import { on } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { rasterizeTiles, type Tile } from './raster';

const port = parentPort!;
const source = rasterizeTiles(workerData as Tile[]);

async function run() {
  // 一次只展开一张位图。逐次回到事件循环，让原生库及时释放临时像素和已用完的图像。
  for await (const [key] of on(port, 'message')) {
    const ink = await source.read(key);
    // 直接移交压缩后的两段内存，避免跨线程复制整幅图。
    port.postMessage({ key, ink }, [ink.colors.buffer as ArrayBuffer, ink.runs.buffer as ArrayBuffer]);
    await setImmediate();
  }
}

run().catch(error => {
  port.postMessage({ error: error instanceof Error ? error.message : String(error) });
});
