/**
 * (0.9.3) NHẠC ĐÃ NHẬP: nhạc nền người dùng đưa vào dự án được chép vào Kho nhạc của app
 * (userData/library/music/Nhạc đã nhập) → mở dự án khác vẫn có, Mẫu nhanh cũng chọn được.
 * Trùng (cùng tên + cùng dung lượng) thì không chép lại; file đã nằm trong kho thì bỏ qua.
 */
import { copyFile, mkdir, readdir, stat } from 'node:fs/promises'
import { basename, extname, join, relative, resolve, sep } from 'node:path'

export const IMPORTED_FOLDER = 'Nhạc đã nhập'
const AUDIO_EXT = new Set(['.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg', '.opus'])

export const insideDir = (file: string, dir: string): boolean => {
  const r = relative(resolve(dir), resolve(file))
  return r !== '' && !r.startsWith('..') && !r.startsWith(sep) && !/^[a-zA-Z]:/.test(r)
}

function freeName(taken: Set<string>, name: string): string {
  const clean = name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'nhac.mp3'
  const ext = extname(clean)
  const stem = clean.slice(0, clean.length - ext.length).slice(0, 80)
  let out = `${stem}${ext}`
  for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${stem} (${i})${ext}`
  return out
}

export interface SaveResult {
  /** file mới chép vào kho */
  saved: string[]
  /** đã có sẵn trong kho (trùng hoặc vốn nằm trong kho) */
  known: string[]
}

/**
 * Chép các file nhạc vào `libRoot/Nhạc đã nhập`. `libRoot` = thư mục kho nhạc của app (file đã nằm trong đó thì bỏ qua).
 */
export async function copyIntoLibrary(files: string[], libRoot: string): Promise<SaveResult> {
  const dest = join(libRoot, IMPORTED_FOLDER)
  const out: SaveResult = { saved: [], known: [] }
  const wanted = [...new Set(files.map((f) => resolve(f)))].filter((f) => AUDIO_EXT.has(extname(f).toLowerCase()))
  if (!wanted.length) return out
  await mkdir(dest, { recursive: true })
  // tên (chữ thường) + dung lượng của file đang có → nhận ra bài đã lưu
  const have = new Map<string, { name: string; size: number }>()
  for (const n of await readdir(dest).catch(() => [] as string[])) {
    const st = await stat(join(dest, n)).catch(() => null)
    if (st?.isFile()) have.set(n.toLowerCase(), { name: n, size: st.size })
  }
  for (const f of wanted) {
    if (insideDir(f, libRoot)) {
      out.known.push(f)
      continue
    }
    const st = await stat(f).catch(() => null)
    if (!st?.isFile()) continue
    const name = basename(f)
    const lower = name.toLowerCase()
    const same = [...have.entries()].find(([n, h]) => h.size === st.size && (n === lower || n.replace(/ \(\d+\)(\.[^.]+)$/, '$1') === lower))
    if (same) {
      out.known.push(join(dest, same[1].name))
      continue
    }
    const target = freeName(new Set(have.keys()), name)
    await copyFile(f, join(dest, target))
    have.set(target.toLowerCase(), { name: target, size: st.size })
    out.saved.push(join(dest, target))
  }
  return out
}
