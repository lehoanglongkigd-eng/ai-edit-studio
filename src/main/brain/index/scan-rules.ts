/**
 * LUẬT QUÉT MEDIA — bỏ rác trước khi AI nhìn thấy:
 *  - thư mục phần mềm dựng (Premiere/AE/Resolve/FCP): auto-save, cache, preview, render, proxy
 *  - thư mục "workspace" chứa file dự án (.prproj/.aep/.drp…): bỏ thư mục con và ảnh (khung hình chụp,
 *    ảnh review) — chỉ giữ video/âm thanh ngang cấp
 *  - thư mục dự án cũ của chính app (project.json + project.ai-original.json), thư mục `_NSV`
 *  - ảnh chụp khung hình / ảnh review (f_001.png, frame_17s.jpg, review_sheet.jpg…)
 *  - file trùng (cùng tên + cùng dung lượng)
 */
import { readdir, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type { IgnoredFile } from '@shared/brain/media-index'

export const NLE_PROJECT_EXTS = new Set(['.prproj', '.aep', '.aepx', '.drp', '.drt', '.fcpbundle', '.fcpxml', '.prin', '.mogrt', '.veg', '.kdenlive', '.ccproj', '.draft'])

const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim()

/** Thư mục rác của phần mềm dựng / bộ nhớ đệm → bỏ cả cây */
const JUNK_DIRS: { match: RegExp; reason: string }[] = [
  { match: /auto[- ]?save/, reason: 'Thư mục tự lưu của phần mềm dựng' },
  { match: /^(media cache( files)?|cache|cachedclip|cacheclip|optimized media|transcoded media|gallery)$/, reason: 'Bộ nhớ đệm của phần mềm dựng' },
  { match: /^(previews?|preview files|render files|renderfiles|rendered|\.prv|proxies|proxy|proxy media)$/, reason: 'File xem trước/render/proxy của phần mềm dựng' },
  { match: /^motion graphics template media$/, reason: 'Tài nguyên mẫu đồ hoạ của Premiere' },
  { match: /^(_nsv|__macosx|\$recycle\.bin|node_modules)$/, reason: 'Thư mục của app/hệ thống' },
]

/** Tên ảnh chụp khung hình / ảnh review / ảnh test → không phải tư liệu quay */
const FRAME_GRAB = /^(f|g|frame|frames|tpl|grab|still|review|contact|sheet|test|thumb|screenshot|screen shot|anh man hinh|capture|snapshot)([_\- .]?(sheet|brand|small|\d))/

export interface ScanOptions {
  maxDepth?: number
}

export interface ScanResult {
  files: string[]
  ignored: IgnoredFile[]
}

export function junkDirReason(name: string): string | null {
  const n = fold(name)
  return JUNK_DIRS.find((d) => d.match.test(n))?.reason ?? null
}

export function frameGrabReason(file: string): string | null {
  const n = fold(basename(file, extname(file)))
  if (FRAME_GRAB.test(n)) return 'Ảnh chụp khung hình / ảnh review — không phải tư liệu quay'
  if (/_small$|_thumb$|_preview$/.test(n)) return 'Ảnh thu nhỏ / ảnh xem trước'
  return null
}

/**
 * Quét đệ quy có luật bỏ rác. `kindOf` trả về loại media theo đuôi file (null = không phải media).
 */
export async function scanWithRules(
  folder: string,
  kindOf: (path: string) => 'video' | 'image' | 'audio' | null,
  opts: ScanOptions = {},
): Promise<ScanResult> {
  const maxDepth = opts.maxDepth ?? 5
  const files: string[] = []
  const ignored: IgnoredFile[] = []
  const seen = new Map<string, string>()
  // (0.17) chọn thẳng một file, VD một bản ghi livestream: source chỉ có file đó
  if ((await stat(folder).catch(() => null))?.isFile()) return { files: kindOf(folder) ? [folder] : [], ignored }

  async function walk(dir: string, depth: number): Promise<void> {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    const names = entries.map((e) => e.name)
    // thư mục dự án cũ của app (bản dựng trước) → bỏ cả cây
    if (depth > 0 && names.includes('project.json') && names.includes('project.ai-original.json')) {
      ignored.push({ path: dir, reason: 'Thư mục bản dựng cũ của app' })
      return
    }
    const workspace = entries.some((e) => e.isFile() && NLE_PROJECT_EXTS.has(extname(e.name).toLowerCase()))
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      const full = join(dir, e.name)
      if (e.isDirectory()) {
        const junk = junkDirReason(e.name)
        if (junk) {
          ignored.push({ path: full, reason: junk })
          continue
        }
        if (workspace) {
          ignored.push({ path: full, reason: 'Nằm trong thư mục dự án của phần mềm dựng (Premiere/AE…)' })
          continue
        }
        if (depth < maxDepth) await walk(full, depth + 1)
        continue
      }
      const kind = kindOf(e.name)
      if (!kind) continue
      if (kind === 'image') {
        if (workspace) {
          ignored.push({ path: full, reason: 'Ảnh trong thư mục dự án của phần mềm dựng' })
          continue
        }
        const grab = frameGrabReason(e.name)
        if (grab) {
          ignored.push({ path: full, reason: grab })
          continue
        }
      }
      let size = -1
      try {
        size = (await stat(full)).size
      } catch {
        continue
      }
      if (size === 0) {
        ignored.push({ path: full, reason: 'File rỗng' })
        continue
      }
      const key = `${fold(e.name)}|${size}`
      const dup = seen.get(key)
      if (dup) {
        ignored.push({ path: full, reason: `Trùng với ${basename(dup)}` })
        continue
      }
      seen.set(key, full)
      files.push(full)
    }
  }

  const st = await stat(folder)
  if (st.isDirectory()) await walk(folder, 0)
  files.sort((x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' }))
  return { files, ignored }
}
