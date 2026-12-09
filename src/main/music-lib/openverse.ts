/**
 * NHẠC ONLINE khi kho thiếu mood: tìm trên Openverse (api.openverse.org) bài được dùng THƯƠNG MẠI và được CHỈNH SỬA
 * (chỉ giữ CC0, Public Domain Mark, CC BY — bỏ NC/ND/sampling… và cả BY-SA: ghép nhạc vào video bị tính là tác phẩm
 * phái sinh nên cả video phải chia sẻ theo BY-SA, không hợp video quảng cáo), tải về kho nhạc kèm file giấy phép
 * `<file>.license.json` để ghi công (attribution.txt) khi xuất video.
 */
import { existsSync } from 'node:fs'
import { mkdir, open, rm, stat, writeFile } from 'node:fs/promises'
import { renameRetry } from '../fs-retry'
import { extname, join } from 'node:path'
import { MOOD_QUERIES, type LibTrack, type MusicMood, type TrackLicense } from '@shared/music-mood'

const API = 'https://api.openverse.org/v1/audio/'
/** UA chung, không kèm thông tin cá nhân */
const UA = 'NSV-Edit/0.6'
/** giấy phép nhận khi tìm online (hỏi thẳng API bằng tham số `license`, lọc lại lần nữa ở đây) */
const KEEP = new Set<TrackLicense['code']>(['cc0', 'pdm', 'by'])
const LABEL: Record<TrackLicense['code'], string> = { cc0: 'CC0', pdm: 'Public Domain Mark', by: 'CC BY', 'by-sa': 'CC BY-SA' }
const AUDIO_EXT = new Set(['.mp3', '.m4a', '.wav', '.aac', '.flac', '.ogg'])

export interface OpenverseTrack {
  id: string
  title: string
  creator?: string
  url: string
  durationSec?: number
  license: TrackLicense
  filetype?: string
  landingUrl?: string
  /** thể loại + thẻ của Openverse (chữ thường, ≤ 12) — Claude đọc khi chọn nhạc */
  tags?: string[]
}

/** một kết quả thô của API (chỉ các trường dùng tới) */
interface OvResult {
  id?: string
  title?: string | null
  creator?: string | null
  url?: string | null
  foreign_landing_url?: string | null
  license?: string | null
  license_version?: string | null
  license_url?: string | null
  attribution?: string | null
  duration?: number | null
  filetype?: string | null
  mature?: boolean | null
  category?: string | null
  genres?: string[] | null
  tags?: { name?: string | null }[] | null
}

/** CC BY/BY-SA cần ghi công; CC0/PDM không bắt buộc */
export const needsAttribution = (l: TrackLicense | undefined): boolean => !!l && (l.code === 'by' || l.code === 'by-sa')

function buildAttribution(code: TrackLicense['code'], title: string, creator: string | undefined, version: string | undefined, url: string | undefined): string {
  const who = creator ? ` by ${creator}` : ''
  const lic = `${LABEL[code]}${version && code !== 'pdm' ? ` ${version}` : code === 'pdm' ? ' 1.0' : ''}`
  if (code === 'cc0' || code === 'pdm') return `"${title}"${who} is marked with ${lic}.${url ? ` ${url}` : ''}`
  return `"${title}"${who} is licensed under ${lic}.${url ? ` ${url}` : ''}`
}

/** Chuyển một kết quả API → bài dùng được (null nếu giấy phép không cho dùng thương mại + chỉnh sửa, thiếu link…) */
export function toOpenverseTrack(r: OvResult, category: 'music' | 'sound_effect' = 'music'): OpenverseTrack | null {
  const code = (r.license ?? '').toLowerCase() as TrackLicense['code']
  if (!KEEP.has(code) || !r.id || !r.url || !/^https?:\/\//i.test(r.url) || r.mature) return null
  if (r.category && r.category !== category) return null
  const title = (r.title ?? '').trim() || `Openverse ${r.id.slice(0, 8)}`
  const creator = r.creator?.trim() || undefined
  const landingUrl = r.foreign_landing_url || undefined
  const attribution = r.attribution?.trim() || buildAttribution(code, title, creator, r.license_version ?? undefined, r.license_url ?? undefined)
  const license: TrackLicense = { code, url: r.license_url || undefined, creator, title, sourceUrl: landingUrl, attribution }
  const durationSec = typeof r.duration === 'number' && r.duration > 0 ? Math.round(r.duration / 10) / 100 : undefined
  const tags = [...new Set([...(Array.isArray(r.genres) ? r.genres : []), ...(Array.isArray(r.tags) ? r.tags.map((x) => x?.name ?? '') : [])].map((x) => String(x).trim().toLowerCase()).filter((x) => x && x.length <= 40))].slice(0, 12)
  return { id: r.id, title, creator, url: r.url, durationSec, license, filetype: r.filetype || undefined, landingUrl, ...(tags.length ? { tags } : {}) }
}

function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const t = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, t]) : t
}

/**
 * Tìm nhạc theo mood (thử lần lượt các câu trong MOOD_QUERIES tới khi đủ) hoặc theo câu tìm cho sẵn (Claude viết từ
 * hook). Chỉ giữ CC0/PDM/BY, bỏ bài ngắn hơn minSec.
 */
export async function searchOpenverse(
  what: MusicMood | { queries: string[] },
  opts: { fetchImpl?: typeof fetch; minSec?: number; maxSec?: number; pageSize?: number; signal?: AbortSignal; category?: 'music' | 'sound_effect' } = {},
): Promise<OpenverseTrack[]> {
  const doFetch = opts.fetchImpl ?? fetch
  const pageSize = Math.max(1, Math.min(20, Math.round(opts.pageSize ?? 20)))
  const minSec = opts.minSec ?? 0
  const category = opts.category ?? 'music'
  const out: OpenverseTrack[] = []
  const seen = new Set<string>()
  const queries = typeof what === 'string' ? MOOD_QUERIES[what].slice(0, 2) : what.queries.map((q) => q.trim()).filter(Boolean).slice(0, 3)
  for (const q of queries) {
    // SFX: Freesound trên Openverse để trống `category` → lọc theo nguồn thay vì category (lọc category thì ra rỗng)
    const filter: Record<string, string> = category === 'sound_effect' ? { source: 'freesound' } : { category }
    const url = `${API}?${new URLSearchParams({ q, license: [...KEEP].join(','), license_type: 'commercial', ...filter, page_size: String(pageSize) })}`
    const res = await doFetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: withTimeout(opts.signal, 20000) })
    if (res.status === 429) throw new Error('Openverse đang giới hạn lượt tìm — thử lại sau ít phút')
    if (!res.ok) throw new Error(`Openverse lỗi HTTP ${res.status}`)
    const j = (await res.json()) as { results?: OvResult[] }
    for (const r of j.results ?? []) {
      const t = toOpenverseTrack(r, category)
      if (!t || seen.has(t.id)) continue
      if (minSec > 0 && t.durationSec !== undefined && t.durationSec < minSec) continue
      if (opts.maxSec && t.durationSec !== undefined && t.durationSec > opts.maxSec) continue
      seen.add(t.id)
      out.push(t)
    }
    if (out.length >= pageSize) break
  }
  return out
}

/** tên file an toàn từ tiêu đề (bỏ ký tự cấm, giữ chữ Việt) */
export function safeFileStem(title: string, id: string): string {
  const stem = title
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s]+$/g, '')
    .slice(0, 80)
    .trim()
  return `${stem || 'openverse'} [ov-${id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)}]`
}

function extFor(t: OpenverseTrack, contentType: string): string {
  const ft = (t.filetype ?? '').toLowerCase().replace(/^\./, '')
  if (/^mp3\d*$|^mpeg$/.test(ft)) return '.mp3'
  if (AUDIO_EXT.has(`.${ft}`)) return `.${ft}`
  const ct = contentType.toLowerCase()
  if (ct.includes('mpeg') || ct.includes('mp3')) return '.mp3'
  if (ct.includes('ogg') || ct.includes('vorbis') || ct.includes('opus')) return '.ogg'
  if (ct.includes('flac')) return '.flac'
  if (ct.includes('wav') || ct.includes('wave')) return '.wav'
  if (ct.includes('mp4') || ct.includes('m4a')) return '.m4a'
  if (ct.includes('aac')) return '.aac'
  try {
    const e = extname(new URL(t.url).pathname).toLowerCase()
    if (AUDIO_EXT.has(e)) return e
  } catch {
    // link lạ → mặc định mp3
  }
  return '.mp3'
}

async function writeAtomic(file: string, data: string): Promise<void> {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  await writeFile(tmp, data)
  await renameRetry(tmp, file)
}

/**
 * Tải bài về `destDir`: ghi luồng vào file tạm, chặn quá maxBytes (mặc định 25 MB), đổi tên nguyên tử, kèm
 * `<file>.license.json`. Bài đã tải trước đó (cùng id) → trả luôn đường dẫn cũ.
 */
export async function downloadOpenverseTrack(
  t: OpenverseTrack,
  destDir: string,
  opts: { fetchImpl?: typeof fetch; maxBytes?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const doFetch = opts.fetchImpl ?? fetch
  const maxBytes = opts.maxBytes ?? 25 * 1024 * 1024
  await mkdir(destDir, { recursive: true })
  const stem = safeFileStem(t.title, t.id)
  for (const e of AUDIO_EXT) {
    const prev = join(destDir, stem + e)
    if (existsSync(prev) && existsSync(`${prev}.license.json`) && (await stat(prev)).size > 0) return prev
  }
  const res = await doFetch(t.url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: withTimeout(opts.signal, 120000) })
  if (!res.ok || !res.body) throw new Error(`Tải nhạc Openverse lỗi HTTP ${res.status}`)
  const ct = res.headers.get('content-type') ?? ''
  if (/text\/html|application\/json/i.test(ct)) {
    await res.body.cancel().catch(() => undefined)
    throw new Error('Link nhạc Openverse không trả file âm thanh')
  }
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (declared > maxBytes) {
    await res.body.cancel().catch(() => undefined)
    throw new Error(`File nhạc quá lớn (${Math.round(declared / 1048576)} MB > ${Math.round(maxBytes / 1048576)} MB)`)
  }
  const file = join(destDir, stem + extFor(t, ct))
  const tmp = join(destDir, `.${stem}.${process.pid}.${Math.random().toString(36).slice(2)}.part`)
  const fh = await open(tmp, 'w')
  let ok = false
  try {
    const reader = res.body.getReader()
    let got = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      got += value.byteLength
      if (got > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new Error(`File nhạc vượt giới hạn ${Math.round(maxBytes / 1048576)} MB — đã dừng tải`)
      }
      await fh.write(value)
    }
    if (got === 0) throw new Error('File nhạc Openverse rỗng')
    ok = true
  } finally {
    await fh.close()
    if (!ok) await rm(tmp, { force: true })
  }
  const sidecar = {
    v: 1,
    source: 'openverse' as const,
    id: t.id,
    title: t.title,
    creator: t.creator,
    url: t.url,
    landingUrl: t.landingUrl,
    durationSec: t.durationSec,
    license: t.license,
    ...(t.tags?.length ? { tags: t.tags } : {}),
    downloadedAt: new Date().toISOString(),
  }
  // giấy phép ghi trước → file nhạc xuất hiện là đã có giấy phép kèm theo
  await writeAtomic(`${file}.license.json`, JSON.stringify(sidecar, null, 2))
  try {
    await renameRetry(tmp, file)
  } catch (e) {
    await rm(tmp, { force: true })
    throw e
  }
  return file
}

/** Dòng ghi công cho attribution.txt; '' nếu không bài nào cần (CC0/PDM) */
export function attributionText(tracks: Pick<LibTrack, 'title' | 'license'>[]): string {
  const lines: string[] = []
  for (const t of tracks) {
    const l = t.license
    if (!needsAttribution(l) || !l) continue
    let line = l.attribution?.trim() || buildAttribution(l.code, l.title ?? t.title, l.creator, undefined, l.url)
    if (l.sourceUrl && !line.includes(l.sourceUrl)) line += ` Source: ${l.sourceUrl}`
    if (!lines.includes(line)) lines.push(line)
  }
  return lines.join('\n')
}
