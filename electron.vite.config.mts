import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { build as esbuild } from 'esbuild'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import type { Plugin } from 'vite'
import { GALLERY_HOSTS } from './src/shared/gallery'

const alias = { '@shared': resolve('src/shared') }

/** CSP chặt cho bản build (dev cần script inline của React Refresh nên không gắn) */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // hình và clip xem thử của «Kho mẫu» nằm trên mạng, chỉ mở đúng những nơi đó
  `img-src 'self' data: blob: studio-media: ${GALLERY_HOSTS.pictures.join(' ')}`,
  `media-src 'self' blob: studio-media: ${GALLERY_HOSTS.clips.join(' ')}`,
  "connect-src 'self' studio-media:",
  // phông Brand kit + Google Fonts đã tải nằm trên ổ đĩa → nạp qua studio-media:
  "font-src 'self' data: studio-media:",
].join('; ')

const cspPlugin = (): Plugin => ({
  name: 'aies-csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
})

/**
 * Cầu MCP cho Claude Desktop / Claude Code: một file .cjs tự đủ (gồm zod) → out/mcp/nsv-mcp.cjs.
 * Chạy bằng chính file app ở chế độ node (ELECTRON_RUN_AS_NODE=1) — máy người dùng không cần cài Node.
 */
const mcpBridgePlugin = (): Plugin => ({
  name: 'nsv-mcp-bridge',
  apply: 'build',
  async closeBundle() {
    const version = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version
    await esbuild({
      entryPoints: ['src/mcp/bridge.ts'],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      outfile: 'out/mcp/nsv-mcp.cjs',
      alias: { '@shared': resolve('src/shared') },
      define: { __NSV_VERSION__: JSON.stringify(version) },
      legalComments: 'none',
      logLevel: 'warning',
    })
  },
})

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(), mcpBridgePlugin()],
    resolve: { alias },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias },
  },
  renderer: {
    root: 'src/renderer',
    resolve: { alias },
    plugins: [react(), cspPlugin()],
  },
})
