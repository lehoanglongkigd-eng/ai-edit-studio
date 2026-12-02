/**
 * Chạy RIÊNG giao diện trên trình duyệt (không cần Electron) với API giả lập —
 * tiện phát triển UI nhanh: `npm run dev:web` → http://localhost:5199
 */
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: 'src/renderer',
  resolve: { alias: { '@shared': resolve('src/shared') } },
  plugins: [react()],
  server: { port: 5199, strictPort: true },
})
