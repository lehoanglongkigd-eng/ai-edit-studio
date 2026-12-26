/**
 * (0.10) PHÔNG CHO CAPCUT — CapCut cần file .ttf / .otf thật trên máy; phông đóng gói trong app là woff2 cắt nhỏ, không dùng
 * được. Tìm phông CÙNG HỌ đã cài trong Windows (hoặc phông của Bộ thương hiệu), không có thì dùng Segoe UI / Arial và báo lại.
 * Đọc thẳng bảng của file phông (name, OS/2, cmap, hmtx) để đo bề rộng chữ và biết phông có đủ dấu tiếng Việt không.
 */
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs'
import { join } from 'node:path'

export interface FontFile {
  path: string
  /** mọi tên họ phông ghi trong file */
  families: string[]
  weight: number
  italic: boolean
  /** phông biến thiên: CapCut chỉ dùng độ đậm mặc định */
  variable: boolean
}

export interface FontMetrics {
  /** bề rộng (em) của chuỗi */
  width(text: string): number
  /** đủ hình cho mọi ký tự */
  covers(text: string): boolean
  /** (0.13) chiều cao một dòng (em) theo số đo của phông: CapCut xếp dòng theo số này */
  line?: number
}

export interface DraftFont extends FontMetrics {
  path: string
  /** tên họ phông trong app khi phải thay phông khác */
  replaced?: string
}

type Tables = Map<string, { off: number; len: number }>

function tablesOf(head: Buffer): Tables | null {
  const tag = head.length >= 12 ? head.toString('latin1', 0, 4) : ''
  // bỏ .ttc (gộp nhiều phông) và file không phải phông
  if (tag !== 'OTTO' && tag !== 'true' && head.readUInt32BE(0) !== 0x00010000) return null
  const out: Tables = new Map()
  for (let i = 0; i < head.readUInt16BE(4); i++) {
    const at = 12 + i * 16
    if (at + 16 > head.length) break
    out.set(head.toString('latin1', at, at + 4), { off: head.readUInt32BE(at + 8), len: head.readUInt32BE(at + 12) })
  }
  return out
}

function namesOf(b: Buffer): string[] {
  const n = b.readUInt16BE(2)
  const base = b.readUInt16BE(4)
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    const at = 6 + i * 12
    const id = b.readUInt16BE(at + 6)
    if (id !== 1 && id !== 16) continue
    const raw = b.subarray(base + b.readUInt16BE(at + 10), base + b.readUInt16BE(at + 10) + b.readUInt16BE(at + 8))
    const wide = b.readUInt16BE(at) !== 1
    out.push(wide ? Buffer.from(raw.subarray(0, raw.length & ~1)).swap16().toString('utf16le') : raw.toString('latin1'))
  }
  return [...new Set(out.map((x) => x.trim()).filter(Boolean))]
}

/** đọc phần đầu file phông (không nạp cả file) */
export function readFontInfo(path: string): FontFile | null {
  let fd: number | null = null
  try {
    fd = openSync(path, 'r')
    const f = fd
    const read = (off: number, len: number): Buffer => {
      const b = Buffer.alloc(len)
      return b.subarray(0, readSync(f, b, 0, len, off))
    }
    const t = tablesOf(read(0, 12 + 64 * 16))
    const name = t?.get('name')
    const os2 = t?.get('OS/2')
    if (!t || !name || !os2) return null
    const o = read(os2.off, 64)
    return { path, families: namesOf(read(name.off, Math.min(name.len, 200_000))), weight: o.readUInt16BE(4), italic: Boolean(o.readUInt16BE(62) & 1), variable: t.has('fvar') }
  } catch {
    return null
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

/** bảng ký tự → số hình (cmap dạng 4 và 12) */
function glyphMap(b: Buffer): (cp: number) => number {
  const n = b.readUInt16BE(2)
  let best = -1
  let bestFmt = 0
  for (let i = 0; i < n; i++) {
    const off = b.readUInt32BE(4 + i * 8 + 4)
    const fmt = b.readUInt16BE(off)
    if ((fmt === 4 || fmt === 12) && fmt > bestFmt) {
      best = off
      bestFmt = fmt
    }
  }
  if (bestFmt === 12) {
    const count = b.readUInt32BE(best + 12)
    return (cp) => {
      for (let i = 0; i < count; i++) {
        const at = best + 16 + i * 12
        if (cp < b.readUInt32BE(at)) return 0
        if (cp <= b.readUInt32BE(at + 4)) return b.readUInt32BE(at + 8) + cp - b.readUInt32BE(at)
      }
      return 0
    }
  }
  if (bestFmt !== 4) return () => 0
  const seg = b.readUInt16BE(best + 6) / 2
  const ends = best + 14
  const starts = ends + seg * 2 + 2
  const deltas = starts + seg * 2
  const ranges = deltas + seg * 2
  return (cp) => {
    for (let i = 0; i < seg; i++) {
      if (cp > b.readUInt16BE(ends + i * 2)) continue
      const start = b.readUInt16BE(starts + i * 2)
      if (cp < start) return 0
      const delta = b.readUInt16BE(deltas + i * 2)
      const ro = b.readUInt16BE(ranges + i * 2)
      if (!ro) return (cp + delta) & 0xffff
      const at = ranges + i * 2 + ro + (cp - start) * 2
      const g = at + 2 <= b.length ? b.readUInt16BE(at) : 0
      return g ? (g + delta) & 0xffff : 0
    }
    return 0
  }
}

export function readMetrics(path: string): FontMetrics {
  const b = readFileSync(path)
  const t = tablesOf(b)
  const need = (k: string): Buffer => {
    const x = t?.get(k)
    if (!x) throw new Error(`Phông hỏng: ${path}`)
    return b.subarray(x.off, x.off + x.len)
  }
  const em = need('head').readUInt16BE(18)
  const hhea = need('hhea')
  const wide = hhea.readUInt16BE(34)
  const hmtx = need('hmtx')
  const glyph = glyphMap(need('cmap'))
  const adv = (g: number): number => hmtx.readUInt16BE(Math.min(g, wide - 1) * 4) / em
  const chars = (s: string): number[] => [...s.normalize('NFC')].filter((c) => c !== '\n').map((c) => c.codePointAt(0)!)
  return {
    width: (s) => chars(s).reduce((a, c) => a + adv(glyph(c)), 0),
    covers: (s) => chars(s).every((c) => glyph(c) > 0),
    line: (hhea.readInt16BE(4) - hhea.readInt16BE(6) + hhea.readInt16BE(8)) / em,
  }
}

/** «SVN-Montserrat Black» → «montserrat»: bỏ tiền tố bản Việt hoá, dấu cách, tên độ đậm (hàm thuần) */
export function familyKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/^(?:svn|utm|fz|uvn|1ftv(?:[- ]vip)?)[- ]?/, '')
    .replace(/\b(?:thin|extra ?light|ultra ?light|light|regular|medium|semi ?bold|demi ?bold|bold|extra ?bold|ultra ?bold|black|heavy)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
}

const firstFamily = (css: string): string => css.split(',')[0].trim().replace(/^["']|["']$/g, '')

export interface FontBook {
  pick(css: string, weight: number, text: string): DraftFont
  /** đúng file này; null = không đọc được hoặc thiếu chữ tiếng Việt cần dùng */
  file?(path: string, text: string): DraftFont | null
}

/** thư mục phông của Windows (hệ thống + riêng người dùng) */
export function windowsFontDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  return [join(env.WINDIR ?? 'C:\\Windows', 'Fonts'), ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts')] : [])]
}

/** (0.13) phông CapCut đã tải về máy (Cache/effect/<mã>/<bản>/*.ttf): đủ độ đậm hơn phông cài trong Windows */
export function capcutFontFiles(env: NodeJS.ProcessEnv = process.env): string[] {
  if (!env.LOCALAPPDATA) return []
  const root = join(env.LOCALAPPDATA, 'CapCut', 'User Data', 'Cache', 'effect')
  const list = (d: string): string[] => {
    try {
      return readdirSync(d)
    } catch {
      return []
    }
  }
  return list(root).flatMap((a) => list(join(root, a)).flatMap((b) => list(join(root, a, b)).filter((f) => /\.(ttf|otf)$/i.test(f)).map((f) => join(root, a, b, f))))
}

/**
 * `liked` = file phông người dùng hay dùng trong CapCut: thêm vào danh sách, và thay thế khi máy thiếu phông app cần.
 * `more` = nơi tìm thêm khi các phông trên không có đúng họ, đúng độ đậm (chỉ gọi khi cần, một lần)
 */
export function fontBook(dirs: string[], brand: { name: string; path: string }[] = [], liked: string[] = [], more?: () => string[]): FontBook {
  const files = dirs.flatMap((d) => (existsSync(d) ? readdirSync(d).filter((f) => /\.(ttf|otf)$/i.test(f)).map((f) => join(d, f)) : []))
  const all = [...new Set([...files, ...liked])].map(readFontInfo).filter((x): x is FontFile => x !== null && !x.italic)
  let extra: FontFile[] | null = null
  const metrics = new Map<string, FontMetrics | null>()
  const load = (path: string): FontMetrics | null => {
    if (!metrics.has(path)) {
      try {
        metrics.set(path, readMetrics(path))
      } catch {
        metrics.set(path, null)
      }
    }
    return metrics.get(path) ?? null
  }
  const memo = new Map<string, DraftFont>()
  const system = (file: string): string | undefined => files.find((f) => f.toLowerCase().endsWith(`\\${file}`) || f.toLowerCase().endsWith(`/${file}`))
  return {
    file(path, text) {
      const m = load(path)
      return m?.covers(text) ? { path: path.replace(/\\/g, '/'), ...m } : null
    },
    pick(css, weight, text) {
      const name = firstFamily(css)
      const memoKey = `${name}|${weight}`
      const cached = memo.get(memoKey)
      if (cached?.covers(text)) return cached
      const want = familyKey(name)
      const own = brand.filter((f) => f.name === name && /\.(ttf|otf)$/i.test(f.path)).map((f) => f.path)
      const off = (f: FontFile): number => Math.abs(f.weight - weight)
      // lệch quá 200 bậc (VD cần siêu đậm mà chỉ có bản mảnh) thì phông thay thế còn giống hơn
      const kin = (xs: FontFile[]): FontFile[] => xs.filter((f) => !f.variable && off(f) <= 200 && f.families.some((x) => familyKey(x) === want))
      let near = kin(all)
      if (more && !near.some((f) => off(f) <= 50)) {
        extra ??= more().filter((x) => !all.some((f) => f.path === x)).map(readFontInfo).filter((x): x is FontFile => x !== null && !x.italic)
        near = [...near, ...kin(extra)]
      }
      const same = near.sort((a, b) => off(a) - off(b)).map((f) => f.path)
      const spare = (weight >= 800 ? ['seguibl.ttf', 'segoeuib.ttf', 'arialbd.ttf'] : weight >= 600 ? ['segoeuib.ttf', 'arialbd.ttf'] : ['segoeui.ttf', 'arial.ttf']).map(system).filter((x): x is string => !!x)
      const taste = liked.filter((x) => all.some((f) => f.path === x && !f.variable && f.weight >= 600)).slice(0, 4)
      for (const [path, exact] of [...[...own, ...same].map((x) => [x, true] as const), ...(weight >= 600 ? taste : []).map((x) => [x, false] as const), ...spare.map((x) => [x, false] as const)]) {
        const m = load(path)
        if (!m?.covers(text)) continue
        const r: DraftFont = { path: path.replace(/\\/g, '/'), ...m, ...(exact ? {} : { replaced: name }) }
        memo.set(memoKey, r)
        return r
      }
      // chữ có ký tự lạ (emoji…) → vẫn dùng phông thay thế, ký tự đó CapCut tự lo
      const path = spare.find((x) => load(x))
      if (!path) throw new Error('Không tìm thấy phông chữ nào của Windows để dùng cho CapCut.')
      return { path: path.replace(/\\/g, '/'), ...load(path)!, replaced: name }
    },
  }
}
