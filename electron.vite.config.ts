import path from 'node:path';
import { createRequire } from 'node:module';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { alphaTab } from '@coderline/alphatab-vite';

const { appInfo } = createRequire(path.join(__dirname, 'package.json'))('./scripts/resources.cjs');

// electron-vite 主配置：统一主进程、预加载脚本与渲染进程的构建规则
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['spessasynth_core', 'fflate'] })],
    build: {
      rollupOptions: { input: {
        index: path.resolve(__dirname, 'src/main/index.ts'),
        exportWorker: path.resolve(__dirname, 'src/main/export/worker.ts'),
        rasterWorker: path.resolve(__dirname, 'src/main/export/rasterWorker.ts')
      } }
    },
    resolve: {
      alias: {
        '@core': path.resolve(__dirname, 'src/core'),
        '@shared': path.resolve(__dirname, 'src/shared')
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': path.resolve(__dirname, 'src/shared')
      }
    }
  },
  renderer: {
    root: path.resolve(__dirname, 'src/renderer'),
    // 桌面生产页由 file:// 加载。显式标记 Vite 环境，让 alphaTab 使用构建好的模块 Worker。
    define: {
      __BASE__: JSON.stringify('./'), __ALPHATAB_VITE__: 'true',
      __S2V_INFO__: JSON.stringify(appInfo())
    },
    // 合成器只在 Worker 中引用。启动时预构建，避免首次演奏时 Vite 重载整个编辑器。
    optimizeDeps: { include: ['spessasynth_core'] },
    server: {
      // 让 Vite 与 Electron 使用同一本机地址，避免 Windows 上仅监听了不可达的 ::1。
      host: '127.0.0.1',
      // 启动时 alphaTab 覆写这两个生成目录，Windows 同时打开文件监听可能报 EBUSY。
      watch: { ignored: ['**/public/font/**', '**/public/soundfont/**'] }
    },
    resolve: {
      alias: {
        '@core': path.resolve(__dirname, 'src/core'),
        '@shared': path.resolve(__dirname, 'src/shared'),
        '@renderer': path.resolve(__dirname, 'src/renderer/src')
      }
    },
    plugins: [
      react(),
      // 显式指定 alphaTab dist 目录，避免渲染进程根目录切换导致找不到 Bravura 字体与 Worker
      alphaTab({
        alphaTabSourceDir: path.resolve(__dirname, 'node_modules/@coderline/alphatab/dist')
      })
    ]
  }
});
