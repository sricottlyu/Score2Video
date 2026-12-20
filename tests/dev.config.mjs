import path from 'node:path';
import base from '../electron.vite.config';

// 每次都验证首次启用合成的路径，独立缓存不会让正在编辑的开发窗口被迫刷新。
export default {
  ...base,
  renderer: {
    ...base.renderer,
    cacheDir: path.resolve('node_modules/.vite-score2video-test'),
    optimizeDeps: { ...base.renderer.optimizeDeps, force: true }
  }
};
