// @ts-check
/**
 * Gom file build từ các máy CI thành 1 bộ phát hành (chạy ở job "publish" của .github/workflows/build.yml):
 *   node scripts/prepare-release.mjs <thư-mục-artifact> <thư-mục-ra> <tag>
 *
 * - Gộp latest-mac.yml của bản Apple Silicon (arm64) và Intel (x64) thành MỘT file
 *   (electron-updater trên Mac đọc 1 file rồi tự chọn đúng kiến trúc).
 * - Chép bộ cài (.dmg .zip .exe), .blockmap (tải phần chênh lệch) và latest.yml (Windows).
 * - Lấy ghi chú phát hành từ CHANGELOG.md → release-notes.md.
 * Không cần npm install — chỉ dùng Node.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Gộp nhiều latest-mac.yml (định dạng do electron-builder sinh) — giữ phần đầu/cuối của file đầu tiên,
 * hợp nhất danh sách `files:` theo url.
 * @param {string[]} texts
 * @returns {string}
 */
export function mergeMacUpdateInfo(texts) {
  if (!texts.length) throw new Error('Không có latest-mac.yml nào để gộp')
  /** @type {Map<string, string[]>} */
  const entries = new Map()
  /** @type {string | null} */
  let version = null
  /** @type {{ head: string[]; tail: string[] } | null} */
  let frame = null
  for (const text of texts) {
    const lines = text.replace(/\r\n/g, '\n').split('\n')
    const v = lines.find((l) => l.startsWith('version:'))?.slice(8).trim().replace(/^['"]|['"]$/g, '')
    if (!v) throw new Error('latest-mac.yml thiếu "version"')
    if (version && v !== version) throw new Error(`Phiên bản không khớp giữa các bản Mac: ${version} ≠ ${v}`)
    version = v
    const start = lines.indexOf('files:')
    if (start < 0) throw new Error('latest-mac.yml thiếu "files:"')
    let end = start + 1
    while (end < lines.length && lines[end].startsWith(' ')) end++
    /** @type {string[] | null} */
    let cur = null
    for (const line of lines.slice(start + 1, end)) {
      if (line.startsWith('  - ')) {
        cur = [line]
        const url = /^ {2}- url:\s*(.+)$/.exec(line)?.[1]?.trim()
        if (!url) throw new Error(`Mục files không có url: ${line}`)
        if (!entries.has(url)) entries.set(url, cur)
        else cur = null // trùng → bỏ
      } else if (cur) cur.push(line)
    }
    if (!frame) frame = { head: lines.slice(0, start + 1), tail: lines.slice(end) }
  }
  if (!frame) throw new Error('Không đọc được latest-mac.yml')
  return [...frame.head, ...[...entries.values()].flat(), ...frame.tail].join('\n')
}

/**
 * Lấy đoạn ghi chú của một phiên bản trong CHANGELOG.md (tiêu đề "## [x.y.z]" hoặc "## x.y.z")
 * @param {string} changelog
 * @param {string} version
 * @returns {string | null}
 */
export function releaseNotesFor(changelog, version) {
  const lines = changelog.replace(/\r\n/g, '\n').split('\n')
  const esc = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const head = new RegExp(`^##\\s+\\[?v?${esc}\\]?(\\s|$)`)
  const i = lines.findIndex((l) => head.test(l))
  if (i < 0) return null
  let j = i + 1
  while (j < lines.length && !/^##\s/.test(lines[j])) j++
  const body = lines.slice(i + 1, j).join('\n').trim()
  return body || null
}

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

function main() {
  const [artifacts, out, tag] = process.argv.slice(2)
  if (!artifacts || !out || !tag) {
    console.error('Cách dùng: node scripts/prepare-release.mjs <thư-mục-artifact> <thư-mục-ra> <tag>')
    process.exit(2)
  }
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const version = tag.replace(/^v/, '')
  if (version !== pkg.version) {
    throw new Error(`Tag ${tag} không khớp phiên bản trong package.json (${pkg.version}) — chạy "npm version" để tăng phiên bản rồi đẩy tag mới.`)
  }
  mkdirSync(out, { recursive: true })
  const files = walk(artifacts)
  const macYml = files.filter((f) => basename(f) === 'latest-mac.yml')
  const copied = []
  for (const f of files) {
    const name = basename(f)
    if (name === 'latest-mac.yml') continue
    if (/\.(dmg|zip|exe|blockmap)$/.test(name) || name === 'latest.yml') {
      if (!name.includes(version) && name !== 'latest.yml') continue // bỏ file của phiên bản khác
      copyFileSync(f, join(out, name))
      copied.push(name)
    }
  }
  if (macYml.length) {
    writeFileSync(join(out, 'latest-mac.yml'), mergeMacUpdateInfo(macYml.map((f) => readFileSync(f, 'utf8'))))
    copied.push(`latest-mac.yml (gộp ${macYml.length})`)
  }
  if (!copied.some((n) => n.startsWith('latest'))) throw new Error('Không thấy latest*.yml — bản build thiếu cấu hình publish (UPDATE_REPO/UPDATE_URL)?')
  const changelog = existsSync('CHANGELOG.md') ? readFileSync('CHANGELOG.md', 'utf8') : ''
  const notes = releaseNotesFor(changelog, version)
  if (!notes) console.warn(`⚠ CHANGELOG.md chưa có mục "## [${version}]" — dùng ghi chú mặc định.`)
  writeFileSync('release-notes.md', notes ?? `Bản cập nhật ${version}.`)
  console.log(`✓ ${tag}: ${copied.length} file → ${out}\n  ${copied.join('\n  ')}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main()
  } catch (e) {
    console.error(`✗ ${e instanceof Error ? e.message : e}`)
    process.exit(1)
  }
}
