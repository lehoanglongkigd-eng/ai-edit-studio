// @ts-check
/**
 * Gom file build từ các máy CI thành 1 bộ phát hành (chạy ở job "publish" của .github/workflows/build.yml):
 *   node scripts/prepare-release.mjs <thư-mục-artifact> <thư-mục-ra> <tag>
 *
 * - Gộp latest-mac.yml của bản Apple Silicon (arm64) và Intel (x64) thành MỘT file
 *   (electron-updater trên Mac đọc 1 file rồi tự chọn đúng kiến trúc).
 * - Chép bộ cài (.dmg .zip .exe), .blockmap (tải phần chênh lệch) và latest.yml (Windows).
 * - (0.17.1) Trang tải trên GitHub: mô tả app gọn lấy trong README.md → release-notes.md.
 *   Có gì mới của bản lấy trong CHANGELOG.md, ghi vào latest*.yml để app hiện ở mục «Có gì mới».
 * Chỉ sửa lại mô tả của bản đã đăng: node scripts/prepare-release.mjs --notes <tag>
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

/**
 * (0.17.1) Mô tả app: đúng đoạn nằm giữa hai dòng đánh dấu trong README, để trang tải và trang giới thiệu luôn giống nhau
 * @param {string} readme
 * @returns {string | null}
 */
export function introFrom(readme) {
  const m = /<!-- mô tả:[^\n]*-->\n([\s\S]*?)<!-- hết mô tả -->/.exec(readme.replace(/\r\n/g, '\n'))
  return m?.[1].trim() || null
}

/**
 * Nội dung trang tải: mô tả app + link xem có gì mới của đúng bản đó
 * @param {string} intro
 * @param {string} tag
 * @param {string | undefined} repo kho mã nguồn «chủ/tên»
 */
export function releasePage(intro, tag, repo) {
  return repo ? `${intro}\n\n[Có gì mới / What's new](https://github.com/${repo}/blob/${tag}/CHANGELOG.md)\n` : `${intro}\n`
}

/**
 * Ghi chú của bản → chữ trơn cho mục «Có gì mới» trong app (app không hiểu ** và gạch đầu dòng)
 * @param {string} md
 */
export function plainChanges(md) {
  return md
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*|`/g, '')
    .replace(/^(\s*)- /gm, '$1• ')
    .trim()
}

/**
 * Thêm `releaseNotes` vào latest*.yml: app đọc «Có gì mới» ở đây. Không có thì app lấy nội dung trang tải.
 * @param {string} yml
 * @param {string} notes chữ trơn
 */
export function withNotes(yml, notes) {
  const body = yml.replace(/\r\n/g, '\n').replace(/\n+$/, '')
  if (/^releaseNotes:/m.test(body)) return `${body}\n`
  return `${body}\nreleaseNotes: |-\n${notes.split('\n').map((l) => (l.trim() ? `  ${l}` : '')).join('\n')}\n`
}

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

/** @param {string} file */
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '')

/** @param {string} tag @param {string | null} changes */
function writePage(tag, changes) {
  const intro = introFrom(read('README.md'))
  if (!intro) console.warn('⚠ README.md thiếu đoạn mô tả giữa hai dòng đánh dấu — dùng ghi chú trong CHANGELOG.')
  writeFileSync('release-notes.md', intro ? releasePage(intro, tag, process.env.GITHUB_REPOSITORY) : (changes ?? `Bản cập nhật ${tag}.`))
}

function main() {
  if (process.argv[2] === '--notes') {
    const tag = process.argv[3]
    if (!tag) throw new Error('Thiếu tag của bản cần sửa mô tả')
    writePage(tag, null)
    console.log(`✓ ${tag}: mô tả → release-notes.md`)
    return
  }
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
  const changes = releaseNotesFor(read('CHANGELOG.md'), version)
  if (!changes) console.warn(`⚠ CHANGELOG.md chưa có mục "## [${version}]" — app sẽ không có «Có gì mới».`)
  const news = plainChanges(changes ?? `Bản cập nhật ${version}.`)
  mkdirSync(out, { recursive: true })
  const files = walk(artifacts)
  const macYml = files.filter((f) => basename(f) === 'latest-mac.yml')
  const copied = []
  for (const f of files) {
    const name = basename(f)
    if (name === 'latest-mac.yml') continue
    if (/\.(dmg|zip|exe|blockmap)$/.test(name) || name === 'latest.yml') {
      if (!name.includes(version) && name !== 'latest.yml') continue // bỏ file của phiên bản khác
      if (name === 'latest.yml') writeFileSync(join(out, name), withNotes(readFileSync(f, 'utf8'), news))
      else copyFileSync(f, join(out, name))
      copied.push(name)
    }
  }
  if (macYml.length) {
    writeFileSync(join(out, 'latest-mac.yml'), withNotes(mergeMacUpdateInfo(macYml.map((f) => readFileSync(f, 'utf8'))), news))
    copied.push(`latest-mac.yml (gộp ${macYml.length})`)
  }
  if (!copied.some((n) => n.startsWith('latest'))) throw new Error('Không thấy latest*.yml — bản build thiếu cấu hình publish (UPDATE_REPO/UPDATE_URL)?')
  writePage(tag, changes)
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
