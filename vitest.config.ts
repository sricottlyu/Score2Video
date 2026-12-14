import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Vitest 单元测试配置：在无界面 Node 环境中验证核心数学与乐谱逻辑
export default defineConfig({
  resolve: {
    alias: {
      '@core': path.resolve(__dirname, 'src/core'),
      '@shared': path.resolve(__dirname, 'src/shared')
    }
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts']
  }
});
