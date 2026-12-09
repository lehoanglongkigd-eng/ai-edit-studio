/**
 * PHÔNG GOOGLE FONTS (giấy phép SIL OFL — dùng thương mại, nhúng vào video được) — chỉ tải khi người dùng đồng ý:
 *  - hỏi CSS2 API với UA trình duyệt (mới trả woff2 chia theo bộ chữ), chỉ lấy bộ vietnamese / latin / latin-ext;
 *  - phông KHÔNG có bộ vietnamese → từ chối (chữ có dấu sẽ lẫn phông khác, xấu) → app dùng phông gần nhất có sẵn;
 *  - tải từng file woff2 (chỉ từ fonts.gstatic.com, giới hạn dung lượng) vào thư mục tạm rồi đổi tên một lần
 *    → `<dir>/<tên>/` + `font.json` (họ phông, giấy phép, từng mặt chữ + unicode-range để renderer đăng ký FontFace).
 * Phần đọc CSS + danh sách là hàm thuần / nhận fetch giả (test không gọi mạng).
 */
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { GoogleFontFace } from '@shared/ipc'

const CSS_API = 'https://fonts.googleapis.com/css2'
/** UA trình duyệt chung (không thông tin cá nhân) — UA lạ thì Google trả ttf một khối, không chia bộ chữ */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const SUBSETS = new Set(['vietnamese', 'latin', 'latin-ext'])
const MAX_FILE = 3 * 1024 * 1024
const MAX_TOTAL = 12 * 1024 * 1024
const MAX_FACES = 30

export interface GoogleFace {
  /** tên file trong thư mục phông (f0.woff2…) */
  file: string
  weight: string
  style: 'normal' | 'italic'
  unicodeRange?: string
  subset: string
}

export interface GoogleFontManifest {
  v: 1
  family: string
  source: 'Google Fonts'
  license: 'SIL OFL'
  url: string
  downloadedAt: string
  faces: GoogleFace[]
}


/** tên họ phông hợp lệ trên Google Fonts (chữ Latin, số, dấu cách) */
export const validFamily = (f: string): boolean => /^[A-Za-z0-9][A-Za-z0-9 ]{1,59}$/.test(f.trim())
export const fontSlug = (family: string): string => family.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export interface CssFace {
  subset: string
  family: string
  style: 'normal' | 'italic'
  weight: string
  url: string
  unicodeRange?: string
}

/** Đọc CSS của CSS2 API: mỗi khối `/* subset *\/ @font-face {…}` → một mặt chữ (chỉ URL fonts.gstatic.com) */
export function parseGoogleCss(css: string): CssFace[] {
  const out: CssFace[] = []
  const re = /\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g
  for (const m of css.matchAll(re)) {
    const body = m[2]
    const get = (k: string): string | undefined => new RegExp(`${k}\\s*:\\s*([^;]+);`).exec(body)?.[1]?.trim()
    const url = /url\((https:\/\/fonts\.gstatic\.com\/[^)\s'"]+)\)/.exec(body)?.[1]
    const family = get('font-family')?.replace(/^['"]|['"]$/g, '')
    if (!url || !family) continue
    out.push({
      subset: m[1],
      family,
      style: get('font-style') === 'italic' ? 'italic' : 'normal',
      weight: get('font-weight') ?? '400',
      url,
      ...(get('unicode-range') ? { unicodeRange: get('unicode-range') } : {}),
    })
  }
  return out
}

export interface GoogleFontDeps {
  /** thư mục gốc phông Google (userData/library/fonts/google) */
  dir: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}

const timeout = (signal: AbortSignal | undefined, ms: number): AbortSignal => (signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms))

/** CSS của một họ phông: thử đậm nhạt 400/700/900 → 400/700 → mặc định (họ phông thiếu độ đậm thì API báo 400) */
async function fetchCss(family: string, d: GoogleFontDeps): Promise<string> {
  const doFetch = d.fetchImpl ?? fetch
  const name = family.trim().replace(/ /g, '+')
  let last = 0
  for (const axis of [':wght@400;700;900', ':wght@400;700', '']) {
    const res = await doFetch(`${CSS_API}?family=${name}${axis}&display=swap`, { headers: { 'User-Agent': UA, Accept: 'text/css,*/*;q=0.1' }, signal: timeout(d.signal, 20000) })
    if (res.ok) return await res.text()
    last = res.status
    if (res.status !== 400) break
  }
  throw new Error(last === 400 ? `Google Fonts không có phông «${family}»` : `Google Fonts lỗi HTTP ${last}`)
}

async function readManifest(folder: string): Promise<GoogleFontManifest | null> {
  try {
    const m = JSON.parse(await readFile(join(folder, 'font.json'), 'utf8')) as GoogleFontManifest
    if (m?.v !== 1 || typeof m.family !== 'string' || !Array.isArray(m.faces)) return null
    const faces = m.faces.filter((f) => typeof f?.file === 'string' && /^f\d+\.woff2$/.test(f.file) && existsSync(join(folder, f.file)))
    return faces.length ? { ...m, faces } : null
  } catch {
    return null
  }
}

/**
 * Tải một họ phông Google về `<dir>/<slug>/`. Đã có → dùng lại. Lỗi rõ ràng: không có phông / không có tiếng Việt /
 * file quá lớn. Trả manifest.
 */
export async function downloadGoogleFont(family: string, d: GoogleFontDeps): Promise<GoogleFontManifest> {
  const fam = family.trim()
  if (!validFamily(fam)) throw new Error(`Tên phông không hợp lệ: «${family}»`)
  const folder = join(d.dir, fontSlug(fam))
  const have = await readManifest(folder)
  if (have) return have
  const faces = parseGoogleCss(await fetchCss(fam, d)).filter((f) => SUBSETS.has(f.subset))
  if (!faces.some((f) => f.subset === 'vietnamese')) throw new Error(`Phông «${fam}» không có dấu tiếng Việt — dùng phông gần nhất có sẵn`)
  if (faces.length > MAX_FACES) faces.length = MAX_FACES
  await mkdir(d.dir, { recursive: true })
  const tmp = join(d.dir, `.${fontSlug(fam)}.${process.pid}.${Math.random().toString(36).slice(2)}.part`)
  await mkdir(tmp, { recursive: true })
  try {
    const doFetch = d.fetchImpl ?? fetch
    const byUrl = new Map<string, string>()
    const out: GoogleFace[] = []
    let total = 0
    for (const f of faces) {
      if (d.signal?.aborted) throw new Error('Đã huỷ')
      let file = byUrl.get(f.url) // phông biến thiên: nhiều độ đậm chung một file
      if (!file) {
        const res = await doFetch(f.url, { headers: { 'User-Agent': UA }, signal: timeout(d.signal, 30000) })
        if (!res.ok) throw new Error(`Tải phông lỗi HTTP ${res.status}`)
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.length > MAX_FILE) throw new Error(`File phông quá lớn (${Math.round(buf.length / 1024)} KB)`)
        total += buf.length
        if (total > MAX_TOTAL) throw new Error('Phông quá lớn (> 12 MB)')
        file = `f${byUrl.size}.woff2`
        await writeFile(join(tmp, file), buf)
        byUrl.set(f.url, file)
      }
      out.push({ file, weight: f.weight, style: f.style, subset: f.subset, ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}) })
    }
    const manifest: GoogleFontManifest = {
      v: 1,
      family: faces[0]?.family || fam,
      source: 'Google Fonts',
      license: 'SIL OFL',
      url: `https://fonts.google.com/specimen/${fam.replace(/ /g, '+')}`,
      downloadedAt: new Date().toISOString(),
      faces: out,
    }
    await writeFile(join(tmp, 'font.json'), JSON.stringify(manifest, null, 2))
    if (existsSync(folder)) {
      const again = await readManifest(folder) // tải song song cùng phông → dùng bản đã có
      if (again) return again
      await rm(folder, { recursive: true, force: true })
    }
    await rename(tmp, folder)
    return manifest
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Mọi mặt chữ Google đã tải (cho renderer đăng ký FontFace) */
export async function listGoogleFonts(dir: string): Promise<GoogleFontFace[]> {
  const names = await readdir(dir).catch(() => [] as string[])
  const out: GoogleFontFace[] = []
  for (const n of names.sort()) {
    if (n.startsWith('.')) continue
    const folder = join(dir, n)
    const m = await readManifest(folder)
    if (!m) continue
    for (const f of m.faces) out.push({ family: m.family, path: join(folder, f.file), weight: f.weight, style: f.style, ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}) })
  }
  return out
}

/** CSS font-family có phông Google đứng đầu (không thêm trùng) */
export function withGoogleFamily(css: string, family: string): string {
  const rest = css
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x && x.replace(/^['"]|['"]$/g, '').toLowerCase() !== family.toLowerCase())
  return [`'${family}'`, ...rest].join(', ')
}
