/**
 * (0.18) KHO MẪU TRÊN MẠNG: đọc trang công khai `capcut.com/explore/<chủ đề>` và `youtube.com/hashtag/<thẻ>/shorts` như một trình duyệt bình
 * thường, mỗi lần người dùng mở một chủ đề là một lượt đọc, nhớ lại 20 phút. Không đăng nhập, không gửi gì của người dùng ngoài chữ họ gõ tìm.
 * Trang đổi cách viết thì danh sách rỗng chứ không hỏng app; dán link và thả clip vẫn dùng như cũ. Phần đọc trang là hàm thuần.
 */
import { randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import { CAPCUT_LINK, fromHost, GALLERY_HOSTS, GALLERY_THEMES, type GalleryAsk, type GalleryItem, tagOf } from '@shared/gallery'
import type { LinkProgress } from './ytdlp'

export interface GalleryDeps {
  fetch(url: string, init: { signal: AbortSignal; headers: Record<string, string> }): Promise<Response>
  now?(): number
}

const HEADERS = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 'Accept-Language': 'vi,en;q=0.5' }
const PAGE_MS = 15_000
const KEEP_MS = 20 * 60_000
const MAX_MB = 150
/** một trang danh sách chừng 1 đến 3 MB; nặng hơn hẳn là có gì đó sai */
const PAGE_MB = 20

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)
const web = (v: unknown): string => (/^https:\/\//.test(str(v)) ? str(v) : '')
const clean = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** cắt đúng một khối `{…}` hoặc `[…]` bắt đầu ở vị trí `at` rồi đọc; hỏng → null (hàm thuần) */
export function blockAt(s: string, at: number): unknown {
  let depth = 0
  let quoted = false
  for (let i = at; i >= 0 && i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '\\') i++
      else if (c === '"') quoted = false
    } else if (c === '"') quoted = true
    else if (c === '{' || c === '[') depth++
    else if ((c === '}' || c === ']') && --depth === 0) {
      try {
        return JSON.parse(s.slice(at, i + 1))
      } catch {
        return null
      }
    }
  }
  return null
}

/** trang chủ đề của CapCut → các mẫu dọc, từ hai cảnh trở lên (một cảnh thì không có nhịp cắt để học) (hàm thuần) */
export function parseExplore(html: string): GalleryItem[] {
  const key = html.indexOf('"videoTemplates":[')
  const list = key < 0 ? null : blockAt(html, html.indexOf('[', key))
  if (!Array.isArray(list)) return []
  return list.flatMap((raw): GalleryItem[] => {
    const x = obj(raw)
    const more = obj(x.structuredData)
    const id = str(x.templateId)
    const sec = Math.round(num(x.templateDuration) / 100) / 10
    const clips = num(more.clipsCount)
    const [cover, video] = [web(x.coverUrl), web(x.videoUrl)]
    const tall = num(x.coverHeight) >= num(x.coverWidth) * 1.3
    if (!/^\d+$/.test(id) || !fromHost(cover, GALLERY_HOSTS.pictures) || !fromHost(video, GALLERY_HOSTS.clips) || !tall || clips < 2 || sec < 4 || sec > 90) return []
    const page = web(more.url)
    return [{ id, site: 'capcut', title: clean(str(x.title)), uses: num(x.useCount), sec, clips, cover, video, link: CAPCUT_LINK.test(page) ? page : `https://www.capcut.com/template-detail/x/${id}` }]
  })
}

/** «413 nghìn lượt xem», «1,2 triệu lượt xem», «1.2M views» → số (hàm thuần) */
export function viewsOf(text: string): number {
  const m = /([\d.,]+)\s*(nghìn|triệu|tỷ|tỉ|tr|n|k|m|b)?\s*(?:lượt xem|views?)/iu.exec(text)
  if (!m) return 0
  const unit = { nghìn: 1e3, n: 1e3, k: 1e3, triệu: 1e6, tr: 1e6, m: 1e6, tỷ: 1e9, tỉ: 1e9, b: 1e9 }[(m[2] ?? '').toLowerCase()]
  // có đơn vị thì dấu phẩy, dấu chấm là phần lẻ; không có thì là dấu ngăn hàng nghìn
  return unit ? Math.round(Number(m[1].replace(',', '.')) * unit) || 0 : Number(m[1].replace(/[.,]/g, '')) || 0
}

/** trang thẻ # của YouTube → các video ngắn, giữ thứ tự của YouTube: xếp theo lượt xem thì video hài lạc thẻ lên đầu (hàm thuần) */
export function parseShorts(html: string): GalleryItem[] {
  const out = new Map<string, GalleryItem>()
  const key = '"shortsLockupViewModel":'
  for (let at = html.indexOf(key); at >= 0; at = html.indexOf(key, at + key.length)) {
    const x = obj(blockAt(html, at + key.length))
    const id = str(obj(obj(obj(x.onTap).innertubeCommand).reelWatchEndpoint).videoId)
    if (!/^[\w-]{6,20}$/.test(id) || out.has(id)) continue
    // «Tên video, 413 nghìn lượt xem – phát video ngắn»
    const say = str(x.accessibilityText)
    const cut = /,\s*[\d.,]+\s*\S*\s*(?:lượt xem|views?)[^,]*$/iu.exec(say)
    const title = clean((cut ? say.slice(0, cut.index) : '').replace(/#[\p{L}\p{N}_]+/gu, ' '))
    const pic = (n: number): string => `https://i.ytimg.com/vi/${id}/oar${n}.jpg`
    out.set(id, { id, site: 'youtube', title, uses: cut ? viewsOf(cut[0]) : 0, sec: 0, clips: 0, cover: pic(2), frames: [pic(1), pic(2), pic(3)], link: `https://www.youtube.com/shorts/${id}` })
  }
  return [...out.values()]
}

/** trang của một mẫu → tên, clip xem thử (hàm thuần) */
export function parseTemplatePage(html: string): { title: string; video: string } | null {
  const tag = (name: string): string => {
    const m = new RegExp(`<meta[^>]*property="${name}"[^>]*content="([^"]*)"`).exec(html)
    return (m?.[1] ?? '').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&')
  }
  const video = web(tag('og:video:secure_url')) || web(tag('og:video:url')) || web(tag('og:video'))
  // chỉ tải clip từ kho clip của CapCut
  return fromHost(video, GALLERY_HOSTS.clips) ? { video, title: clean(tag('og:title').replace(/^CapCut template:\s*/i, '')) } : null
}

async function page(url: string, d: GalleryDeps, signal?: AbortSignal): Promise<string> {
  const limit = AbortSignal.timeout(PAGE_MS)
  const r = await d.fetch(url, { signal: signal ? AbortSignal.any([signal, limit]) : limit, headers: HEADERS })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  const parts: Uint8Array[] = []
  let size = 0
  for await (const x of (r.body ?? []) as AsyncIterable<Uint8Array>) {
    if ((size += x.length) > PAGE_MB * 1048576) throw new Error('trang nặng bất thường')
    parts.push(x)
  }
  return Buffer.concat(parts).toString('utf8')
}

const seen = new Map<string, { at: number; items: GalleryItem[] }>()
/** mẫu đã liệt kê: bấm học thì dùng luôn clip xem thử, khỏi mở lại trang của mẫu */
const known = new Map<string, GalleryItem>()

/** danh sách mẫu của một chủ đề; hết mạng, trang nào cũng lỗi → báo lỗi, chỉ rỗng → [] */
export async function galleryList(q: GalleryAsk, d: GalleryDeps): Promise<GalleryItem[]> {
  const typed = tagOf(q.words ?? '')
  const shorts = q.site === 'youtube'
  const from = shorts && typed ? [typed] : (GALLERY_THEMES[q.site].find((t) => t.id === q.theme) ?? GALLERY_THEMES[q.site][0]).from
  const urls = from.map((x) => (shorts ? `https://www.youtube.com/hashtag/${x}/shorts?hl=vi&gl=VN` : `https://www.capcut.com/explore/${x}`))
  const key = urls.join(' ')
  const now = (d.now ?? Date.now)()
  const old = seen.get(key)
  if (old && now - old.at < KEEP_MS) return old.items
  const got = await Promise.allSettled(urls.map((u) => page(u, d)))
  if (got.every((x) => x.status === 'rejected')) throw new Error('Không mở được kho mẫu. Kiểm tra mạng rồi thử lại.')
  const lists = got.map((x) => (x.status === 'fulfilled' ? (shorts ? parseShorts : parseExplore)(x.value) : []))
  // hai trang cùng chủ đề thì xen kẽ, trang nào cũng có mặt ở hàng đầu
  const mixed = Array.from({ length: Math.max(0, ...lists.map((l) => l.length)) }, (_, i) => lists.flatMap((l) => (l[i] ? [l[i]] : []))).flat()
  const items = [...new Map(mixed.map((x) => [x.id, x])).values()].slice(0, 36)
  if (items.length) seen.set(key, { at: now, items })
  for (const x of items) known.set(x.link, x)
  return items
}

/** tải clip xem thử của một mẫu CapCut → file trong `outDir` */
export async function fetchCapcutClip(link: string, o: { deps: GalleryDeps; outDir: string; progress: LinkProgress; signal: AbortSignal }): Promise<{ path: string; title: string; durationSec: number; url: string }> {
  const url = /^https?:\/\//i.test(link.trim()) ? link.trim().replace(/^http:/i, 'https:') : `https://${link.trim()}`
  if (!CAPCUT_LINK.test(url)) throw new Error('Link này không phải mẫu CapCut.')
  o.progress({ stage: 'download', progress: 0, message: 'Đang mở mẫu CapCut…' })
  const item = known.get(url)
  const fresh = async (): Promise<{ title: string; video: string }> => {
    const p = parseTemplatePage(await page(url, o.deps, o.signal).catch(() => ''))
    if (!p) throw new Error('Không mở được mẫu CapCut này. Chọn mẫu khác, hoặc tải clip về máy rồi thả vào ô clip mẫu.')
    return p
  }
  let from = item?.video ? { title: item.title, video: item.video } : await fresh()
  const get = (u: string): Promise<Response> => o.deps.fetch(u, { signal: AbortSignal.any([o.signal, AbortSignal.timeout(120_000)]), headers: HEADERS })
  let r = await get(from.video)
  // link xem thử có hạn: hết hạn thì mở lại trang của mẫu lấy link mới
  if (!r.ok && item?.video) {
    from = { ...(await fresh()), title: from.title }
    r = await get(from.video)
  }
  const size = num(r.headers.get('content-length'))
  if (!r.ok || !r.body || /^(?:text|image)\//.test(r.headers.get('content-type') ?? '')) throw new Error('CapCut chưa cho tải clip xem thử của mẫu này. Chọn mẫu khác nhé.')
  if (size > MAX_MB * 1048576) throw new Error('Clip của mẫu này quá nặng. Chọn mẫu khác nhé.')
  await mkdir(o.outDir, { recursive: true })
  const id = /(\d{6,})/.exec(url)?.[1] ?? tagOf(url).slice(-20)
  // PC và điện thoại có thể học cùng một mẫu cùng lúc
  const path = join(o.outDir, `capcut-${id}-${randomBytes(3).toString('hex')}.mp4`)
  let got = 0
  const meter = new Transform({
    transform(chunk: Buffer, _e, done): void {
      got += chunk.length
      if (got > MAX_MB * 1048576) return done(new Error('Clip của mẫu này quá nặng. Chọn mẫu khác nhé.'))
      if (size) o.progress({ stage: 'download', progress: Math.min(1, got / size), message: 'Đang tải mẫu CapCut…' })
      done(null, chunk)
    },
  })
  try {
    await pipeline(Readable.fromWeb(r.body as ReadableStream<Uint8Array>), meter, createWriteStream(path), { signal: o.signal })
  } catch (e) {
    await rm(path, { force: true }).catch(() => undefined)
    throw o.signal.aborted ? new Error('Đã huỷ') : e
  }
  return { path, title: from.title || 'Mẫu CapCut', durationSec: item?.sec ?? 0, url }
}
