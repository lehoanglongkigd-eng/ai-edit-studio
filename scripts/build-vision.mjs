/**
 * Biên dịch "Mắt Thần" (native/vision/main.swift → resources/vision/aies-vision) — chỉ trên macOS.
 * Máy khác (Windows/Linux) bỏ qua: app tự chạy không có Mắt Thần (dùng tên file + tiếng nói).
 *   npm run build:vision
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
if (process.platform !== 'darwin') {
  console.log('[build-vision] không phải macOS → bỏ qua')
  process.exit(0)
}
const out = join(root, 'resources', 'vision', 'aies-vision')
mkdirSync(dirname(out), { recursive: true })
// đích macOS 12 = mức tối thiểu của Electron; kiến trúc = của máy build, hoặc npm_config_arch khi build chéo
// (vd. bản Apple Silicon build trên máy CI Intel)
const arch = (process.env.npm_config_arch || process.arch) === 'arm64' ? 'arm64' : 'x86_64'
execFileSync('xcrun', ['swiftc', '-O', '-target', `${arch}-apple-macos12.0`, join(root, 'native', 'vision', 'main.swift'), '-o', out], { stdio: 'inherit' })
console.log(`[build-vision] ${out}`)
