/**
 * HỌC KHI SỬA (0.9.4) — người dùng sửa video Mẫu nhanh (bỏ / thay clip, chèn clip khác, đổi cảnh mở đầu) rồi lưu hoặc
 * xuất → so với bản AI dựng gốc (project.ai-original.json cạnh project.json) → nhớ theo TỪNG THƯ MỤC SOURCE:
 *   clip bị bỏ / bị thay → trừ điểm · clip được chèn thêm / dùng nhiều hơn → cộng điểm ·
 *   cảnh mở đầu giữ nguyên → cộng điểm mở đầu · đổi mở đầu → clip cũ trừ, clip mới cộng.
 * Lần sau dựng từ thư mục đó: chọn cảnh (grid) và Claude (chọn cảnh mở đầu, đọc ghi chú) dùng điểm này.
 * Lưu: userData/learn/source-prefs.json (vài KB). Lưu / xuất lại CÙNG dự án nhiều lần không cộng dồn — mỗi dự án chỉ
 * giữ phần đóng góp mới nhất. Bổ sung cho «Bộ não Kiểu Edit» (học nhịp cắt / chữ / lỗi chính tả theo kiểu edit —
 * phía giao diện), không thay thế.
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { Project } from '@shared/schema/project'
import { paths } from '../store'

export interface ClipPref {
  /** điểm chọn cảnh (+ thích, − hay bỏ) */
  s: number
  /** điểm làm cảnh mở đầu */
  h: number
}

interface PrefsFile {
  v: 1
  folders: Record<string, { files: Record<string, ClipPref>; edits: number; at: number }>
  /** phần đóng góp gần nhất của từng dự án (theo đường dẫn project.json) — lưu lại không cộng dồn */
  projects: Record<string, { at: number; c: Record<string, ClipPref> }>
}

const MAX_S = 3
const MAX_H = 2
const clamp = (v: number, m: number): number => Math.max(-m, Math.min(m, Math.round(v * 100) / 100))
const nfc = (p: string): string => p.normalize('NFC')

/** Giây dùng của từng file nguồn trên các track hình + file làm cảnh mở đầu (hàm thuần) */
function usage(p: Project): { use: Map<string, number>; hook: string | null } {
  const pathOf = new Map(p.assets.filter((a) => a.origin.type === 'local' && isAbsolute(a.path) && a.kind !== 'audio').map((a) => [a.id, nfc(a.path)]))
  const use = new Map<string, number>()
  let hook: { start: number; path: string; main: boolean } | null = null
  for (const t of p.tracks) {
    if (t.type !== 'video') continue
    for (const c of t.clips) {
      if ((c.type !== 'video' && c.type !== 'image') || !c.enabled) continue
      const path = pathOf.get(c.assetId)
      if (!path) continue
      use.set(path, (use.get(path) ?? 0) + c.duration / 1e6)
      const main = t.role === 'main'
      if (!hook || (main && !hook.main) || (main === hook.main && c.start < hook.start)) hook = { start: c.start, path, main }
    }
  }
  return { use, hook: hook?.path ?? null }
}

/**
 * Tín hiệu học từ một lần sửa (hàm thuần): bản AI dựng → bản người dùng sửa. Khoá = đường dẫn file nguồn.
 * Không sửa gì ở phần hình → rỗng (chưa xem lại thì chưa học).
 */
export function editSignals(orig: Project, edited: Project): Map<string, ClipPref> {
  const a = usage(orig)
  const b = usage(edited)
  const out = new Map<string, ClipPref>()
  const add = (k: string, s: number, h: number): void => {
    const cur = out.get(k) ?? { s: 0, h: 0 }
    out.set(k, { s: cur.s + s, h: cur.h + h })
  }
  let changed = a.hook !== b.hook
  for (const k of new Set([...a.use.keys(), ...b.use.keys()])) {
    const o = a.use.get(k) ?? 0
    const e = b.use.get(k) ?? 0
    if (o > 0 && e === 0) add(k, -1, 0)
    else if (o === 0 && e > 0) add(k, 1, 0)
    else if (e < o * 0.6) add(k, -0.4, 0)
    else if (e > o * 1.5 + 0.3) add(k, 0.4, 0)
    else continue
    changed = true
  }
  if (!changed) return new Map()
  if (a.hook && a.hook === b.hook) add(a.hook, 0, 0.5)
  else {
    if (a.hook) add(a.hook, 0, -1)
    if (b.hook) add(b.hook, 0, 1)
  }
  for (const [k, v] of out) if (!v.s && !v.h) out.delete(k)
  return out
}

/** Áp phần chênh của một dự án vào điểm theo thư mục (hàm thuần, sửa `f` tại chỗ) */
export function applySignals(f: PrefsFile, projectFile: string, sig: Map<string, ClipPref>, now = Date.now()): void {
  const prev = f.projects[projectFile]?.c ?? {}
  const first = !f.projects[projectFile]
  const touched = new Set<string>()
  for (const k of new Set([...Object.keys(prev), ...sig.keys()])) {
    const ds = (sig.get(k)?.s ?? 0) - (prev[k]?.s ?? 0)
    const dh = (sig.get(k)?.h ?? 0) - (prev[k]?.h ?? 0)
    if (!ds && !dh) continue
    const folder = dirname(k)
    const entry = (f.folders[folder] ??= { files: {}, edits: 0, at: now })
    const cur = entry.files[basename(k)] ?? { s: 0, h: 0 }
    const next = { s: clamp(cur.s + ds, MAX_S), h: clamp(cur.h + dh, MAX_H) }
    if (next.s || next.h) entry.files[basename(k)] = next
    else delete entry.files[basename(k)]
    entry.at = now
    touched.add(folder)
  }
  if (first) for (const d of touched) f.folders[d].edits++
  if (sig.size) f.projects[projectFile] = { at: now, c: Object.fromEntries(sig) }
  else delete f.projects[projectFile]
  // gọn file: giữ 300 dự án, 200 thư mục gần nhất
  const trim = <T extends { at: number }>(r: Record<string, T>, max: number): void => {
    const ks = Object.keys(r)
    if (ks.length <= max) return
    for (const k of ks.sort((x, y) => r[x].at - r[y].at).slice(0, ks.length - max)) delete r[k]
  }
  trim(f.projects, 300)
  trim(f.folders, 200)
}

const file = (): string => join(paths.userData, 'learn', 'source-prefs.json')
const empty = (): PrefsFile => ({ v: 1, folders: {}, projects: {} })

async function load(): Promise<PrefsFile> {
  try {
    const f = JSON.parse(await readFile(file(), 'utf8')) as PrefsFile
    return f?.v === 1 && f.folders && f.projects ? f : empty()
  } catch {
    return empty()
  }
}

let chain: Promise<unknown> = Promise.resolve()
/** ghi tuần tự (lưu và xuất gần nhau không ghi đè nhau) */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn)
  chain = p.catch(() => undefined)
  return p
}

/**
 * Gọi sau khi lưu / xuất một dự án: dự án Mẫu nhanh có bản AI gốc → học phần người dùng sửa.
 * Trả về số file nguồn có điểm thay đổi (0 = không học gì). Không bao giờ ném lỗi ra ngoài.
 */
export async function learnFromProject(projectFile: string, project: Project): Promise<number> {
  try {
    const origFile = join(dirname(projectFile), 'project.ai-original.json')
    if (!existsSync(origFile)) return 0
    // chỉ cần assets / tracks — không bắt cả schema (bản gốc của phiên bản app cũ vẫn học được)
    const orig = JSON.parse(await readFile(origFile, 'utf8')) as Project
    if (orig?.generation?.brain?.by !== 'template' || !Array.isArray(orig.assets) || !Array.isArray(orig.tracks)) return 0
    const sig = editSignals(orig, project)
    const key = nfc(projectFile)
    return await serial(async () => {
      const f = await load()
      if (!sig.size && !f.projects[key]) return 0
      applySignals(f, key, sig)
      await mkdir(dirname(file()), { recursive: true })
      const tmp = `${file()}.${process.pid}.tmp`
      await writeFile(tmp, JSON.stringify(f))
      await rename(tmp, file())
      return sig.size
    })
  } catch {
    return 0
  }
}

/** Điểm đã học cho các file nguồn (theo đường dẫn) */
export async function prefsFor(files: string[]): Promise<Map<string, ClipPref>> {
  const out = new Map<string, ClipPref>()
  if (!files.length || !existsSync(file())) return out
  const f = await load()
  for (const p of files) {
    const k = nfc(p)
    const hit = f.folders[dirname(k)]?.files[basename(k)]
    if (hit) out.set(p, hit)
  }
  return out
}
