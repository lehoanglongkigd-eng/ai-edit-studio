// @ts-check
/**
 * Build chéo Mac (vd. bản Apple Silicon trên máy CI Intel): npm chỉ cài gói ffprobe của kiến trúc MÁY BUILD,
 * nên cài thêm gói @ffprobe-installer/darwin-<kiến trúc đích> (đúng phiên bản mà @ffprobe-installer/ffprobe khai báo).
 * FFmpeg (ffmpeg-static) và Mắt Thần lấy kiến trúc đích qua biến môi trường npm_config_arch.
 *   node scripts/cross-deps.mjs arm64
 */
import { execFileSync } from 'node:child_process'
import { chmodSync } from 'node:fs'
import { createRequire } from 'node:module'

const arch = process.argv[2]
if (arch !== 'arm64' && arch !== 'x64') {
  console.error('Cách dùng: node scripts/cross-deps.mjs <arm64|x64>')
  process.exit(1)
}
if (process.platform !== 'darwin') {
  console.log('[cross-deps] chỉ dùng cho macOS → bỏ qua')
  process.exit(0)
}
const require = createRequire(import.meta.url)
const pkg = `@ffprobe-installer/darwin-${arch}`
/** @type {Record<string, string>} */
const optional = require('@ffprobe-installer/ffprobe/package.json').optionalDependencies ?? {}
const version = optional[pkg]
if (!version) {
  console.error(`[cross-deps] @ffprobe-installer/ffprobe không có gói ${pkg}`)
  process.exit(1)
}
// --force: bỏ qua kiểm tra "cpu" của npm (gói dành cho kiến trúc khác máy build)
execFileSync('npm', ['install', '--no-save', '--force', '--ignore-scripts', `${pkg}@${version}`], { stdio: 'inherit' })
// --ignore-scripts bỏ luôn postinstall «chmod u+x ffprobe» của gói → file trong tarball chỉ có quyền 644,
// app đóng gói báo «Không tìm thấy FFmpeg» (lỗi 0.9.1 bản Apple Silicon). Tự đặt quyền chạy.
const bin = require.resolve(`${pkg}/ffprobe`)
chmodSync(bin, 0o755)
console.log(`[cross-deps] đã cài ${pkg}@${version} (${bin} → 755)`)
