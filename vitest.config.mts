import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 180_000,
    // bước chuẩn bị (tạo video/âm thanh mẫu bằng FFmpeg) chậm hơn nhiều trên máy build của GitHub
    hookTimeout: 180_000,
  },
})
