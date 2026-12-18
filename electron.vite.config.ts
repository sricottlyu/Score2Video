import path from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { alphaTab } from '@coderline/alphatab-vite';

// electron-vite 主配置：统一主进程、预加载脚本与渲染进程的构建规则
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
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
    // 让 Vite 与 Electron 使用同一本机地址，避免 Windows 上仅监听了不可达的 ::1。
    server: { host: '127.0.0.1' },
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
