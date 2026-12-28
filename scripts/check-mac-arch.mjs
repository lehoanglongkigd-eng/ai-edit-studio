// @ts-check
/**
 * Kiểm tra app Mac đã đóng gói chạy được trên kiến trúc đích — mọi file chạy đều đúng kiến trúc và có quyền chạy:
 * Electron, FFmpeg, ffprobe, Mắt Thần. Dùng sau khi đóng gói, nhất là khi build chéo (vd. bản Intel build trên máy chip Apple).
 *   node scripts/check-mac-arch.mjs <arm64|x64> [thư-mục-release]
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const arch = process.argv[2]
const root = process.argv[3] ?? 'release'
if (arch !== 'arm64' && arch !== 'x64') {
  console.error('Cách dùng: node scripts/check-mac-arch.mjs <arm64|x64> [thư-mục-release]')
  process.exit(1)
}
const want = arch === 'arm64' ? 'arm64' : 'x86_64'

/** Tìm các .app trong release/<phiên bản>/mac*\/ (electron-builder: "mac" = x64, "mac-arm64" = arm64) */
function findApps() {
  /** @type {string[]} */
  const out = []
  for (const ver of existsSync(root) ? readdirSync(root) : []) {
    const vdir = join(root, ver)
    if (!statSync(vdir).isDirectory()) continue
    for (const d of readdirSync(vdir)) {
      if (!/^mac(-|$)/.test(d)) continue
      const dir = join(vdir, d)
      if (!statSync(dir).isDirectory()) continue
      for (const a of readdirSync(dir)) if (a.endsWith('.app')) out.push(join(dir, a))
    }
  }
  return out
}

/** @param {string} file */
const archsOf = (file) => execFileSync('lipo', ['-archs', file], { encoding: 'utf8' }).trim().split(/\s+/)

const apps = findApps().filter((app) => {
  const exeDir = join(app, 'Contents', 'MacOS')
  const exe = readdirSync(exeDir)[0]
  return exe && archsOf(join(exeDir, exe)).includes(want)
})
if (apps.length !== 1) {
  console.error(`[check-mac-arch] cần đúng 1 app ${want} trong ${root}/*/mac*/ — tìm thấy ${apps.length}`)
  process.exit(1)
}
const app = apps[0]
const res = join(app, 'Contents', 'Resources')
const unpacked = join(res, 'app.asar.unpacked', 'node_modules')
const exeDir = join(app, 'Contents', 'MacOS')
const checks = [
  ['Electron', join(exeDir, readdirSync(exeDir)[0])],
  ['Electron Framework', join(app, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Electron Framework')],
  ['FFmpeg', join(unpacked, 'ffmpeg-static', 'ffmpeg')],
  ['ffprobe', join(unpacked, '@ffprobe-installer', `darwin-${arch}`, 'ffprobe')],
  ['Mắt Thần', join(res, 'vision', 'aies-vision')],
]
let ok = true
for (const [name, file] of checks) {
  if (!existsSync(file)) {
    console.error(`✗ ${name}: thiếu ${file}`)
    ok = false
    continue
  }
  const archs = archsOf(file)
  // quyền chạy (x) cho mọi người dùng — thiếu thì app không gọi được (vd ffprobe 644 ở bản 0.9.1)
  const exec = (statSync(file).mode & 0o111) === 0o111
  const good = archs.includes(want) && exec
  console.log(`${good ? '✓' : '✗'} ${name}: ${archs.join(' ')}${exec ? '' : ' — THIẾU quyền chạy (chmod +x)'}`)
  if (!good) ok = false
}
if (!ok) {
  console.error(`[check-mac-arch] ${app} KHÔNG chạy được trên ${want} — dừng phát hành`)
  process.exit(1)
}
console.log(`[check-mac-arch] ${app}: mọi file chạy đều là ${want}`)
