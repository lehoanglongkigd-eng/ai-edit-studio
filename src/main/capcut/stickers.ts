/**
 * (0.17) DÁN NHÃN DÁN vào dự án đã dựng xong. `sticker-plan.ts` nói lúc nào và những chỗ nào dán được; ở đây xem khung hình lúc đó để
 * tránh mặt người và chỗ rối, chọn nhãn trong kho CapCut của người dùng, tính cỡ theo phần hình nhìn thấy (nhiều nhãn chừa lề rất rộng).
 */
import { spawn } from 'node:child_process'
import { STICKER_BASE, type StickerRole } from '@shared/capcut-stickers'
import type { Project, StickerPlace } from '@shared/schema/project'
import { pickCues, seatsFor, shownText, stickerCues, type Box, type Seat } from '@shared/templates/sticker-plan'
import type { SfxTone } from '@shared/templates/sfx-plan'
import type { FfmpegBins } from '../media/ffmpeg'
import type { CapcutSticker } from './library'

/** ảnh RGB thô */
export interface Pixels {
  w: number
  h: number
  data: Uint8Array
}
/** phần nhìn thấy được của một nhãn: khung bao (0–1 trong hình gốc) và màu trung bình */
export interface StickerLook {
  box: Box
  rgb: [number, number, number]
  /** một màu (nét vẽ trắng, tim hồng): gặp nền cùng màu là chìm mất */
  flat: boolean
}

/** điểm ảnh màu da (mặt, tay): dán lên là hỏng cảnh */
const skin = (r: number, g: number, b: number): boolean => {
  const cb = 128 - 0.169 * r - 0.331 * g + 0.5 * b
  const cr = 128 + 0.5 * r - 0.419 * g - 0.081 * b
  return r > 80 && r > b && cb > 77 && cb < 127 && cr > 135 && cr < 175
}

/** chấm một vùng của khung hình: bao nhiêu da người, rối tới đâu, màu gì (hàm thuần) */
export function readArea(p: Pixels, b: Box): { skin: number; busy: number; rgb: [number, number, number] } {
  const [x0, x1] = [Math.max(0, Math.floor(b.x0 * p.w)), Math.min(p.w - 1, Math.ceil(b.x1 * p.w))]
  const [y0, y1] = [Math.max(0, Math.floor(b.y0 * p.h)), Math.min(p.h - 1, Math.ceil(b.y1 * p.h))]
  let [n, s, e, r, g, u] = [0, 0, 0, 0, 0, 0]
  const lum = (i: number): number => 0.299 * p.data[i] + 0.587 * p.data[i + 1] + 0.114 * p.data[i + 2]
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * p.w + x) * 3
      n++
      r += p.data[i]
      g += p.data[i + 1]
      u += p.data[i + 2]
      if (skin(p.data[i], p.data[i + 1], p.data[i + 2])) s++
      e += Math.abs(lum(i + 3) - lum(i)) + Math.abs(lum(i + p.w * 3) - lum(i))
    }
  if (!n) return { skin: 1, busy: 1, rgb: [0, 0, 0] }
  return { skin: s / n, busy: Math.min(1, e / n / 40), rgb: [r / n, g / n, u / n] }
}
const light = (c: number[]): number => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]
/** hai màu có tách nhau rõ không: trước hết là sáng tối, màu khác nhau chỉ đỡ được một phần */
const sinks = (a: number[], b: number[]): boolean => Math.max(Math.abs(light(a) - light(b)), Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 0.6) < 72
/** một nhãn dán quá hai lần là nhàm */
const REPEAT = 2

/** bề ngang nhìn thấy được, tính theo cạnh ngắn của khung */
const SIZE: Partial<Record<StickerRole, [number, number]>> = { emph: [0.13, 0.19], shine: [0.18, 0.3], love: [0.12, 0.2], sale: [0.11, 0.18], money: [0.18, 0.3], announce: [0.18, 0.28] }
const TALLEST = 0.3

/** hơn mức này là chỗ nào cũng vướng mặt người hoặc nhãn chìm vào nền: thôi không dán */
const TOO_BAD = 0.9

export interface StickerSight {
  /** khung hình thu nhỏ ở một giây; null = không lấy được */
  view(sec: number): Promise<Pixels | null>
  look(s: CapcutSticker): Promise<StickerLook | null>
}

interface Choice {
  s: CapcutSticker
  look: StickerLook
  seat: Seat
  /** phần nhìn thấy được so với khung hình */
  w: number
  cost: number
}

export async function placeStickers(p: Project, list: CapcutSticker[], o: { tone: SfxTone; seed: number }, d: StickerSight): Promise<StickerPlace[]> {
  const { width: W, height: H } = p.settings
  const short = Math.min(W, H)
  const by = new Map<StickerRole, CapcutSticker[]>()
  for (const s of list) by.set(s.role, [...(by.get(s.role) ?? []), s])
  const total = Math.max(0, ...p.tracks.flatMap((t) => (t.type === 'video' ? t.clips.map((c) => (c.start + c.duration) / 1e6) : [])))
  const out: StickerPlace[] = []
  let last: Seat['side'] | undefined = o.seed % 2 ? 'left' : 'right'
  for (const cue of pickCues(stickerCues(p, { tone: o.tone, has: (r) => by.has(r) }), { total, tone: o.tone, seed: o.seed })) {
    const [a, b] = await Promise.all([d.view(cue.at + 0.15), d.view(cue.until - 0.15)])
    const views = [a, b].filter((v): v is Pixels => !!v)
    const texts = shownText(p, cue.at, cue.until).map((x) => x.box)
    const kinds = by.get(cue.role)!
    // mỗi video bắt đầu từ một nhãn khác, trong một video thì dùng hết lượt rồi mới lặp
    const used = (s: CapcutSticker): number => out.filter((x) => x.id === s.id).length
    const order = kinds.filter((s) => used(s) < REPEAT).map((s, i) => ({ s, i: (i + kinds.length - (o.seed % kinds.length)) % kinds.length })).sort((x, y) => used(x.s) - used(y.s) || x.i - y.i)
    let best: Choice | null = null
    for (const [turn, { s }] of order.entries()) {
      const look = await d.look(s)
      if (!look) continue
      const part = { w: (look.box.x1 - look.box.x0) * s.width, h: (look.box.y1 - look.box.y0) * s.height }
      const [lo, hi] = SIZE[s.role] ?? [0.15, 0.24]
      let wide = Math.min(hi, Math.max(lo, (part.w * s.scale) / STICKER_BASE))
      // không phóng quá đà so với cỡ người dùng hay để
      wide = Math.min(wide, (part.w * s.scale * 1.6) / STICKER_BASE)
      wide *= Math.min(1, TALLEST / ((wide * part.h) / part.w))
      const [w, h] = [(wide * short) / W, (((wide * part.h) / part.w) * short) / H]
      const seats: Seat[] = seatsFor({ w, h, texts, portrait: H > W, role: s.role, last })
      for (const seat of seats) {
        const box = { x0: seat.x - w / 2, y0: seat.y - h / 2, x1: seat.x + w / 2, y1: seat.y + h / 2 }
        let cost = seat.cost + turn * 0.06
        for (const v of views) {
          const at = readArea(v, box)
          cost += (at.skin * 1.4 + at.busy * 0.5 + (look.flat && sinks(at.rgb, look.rgb) ? 1.2 : 0)) / views.length
        }
        if (!best || cost < best.cost) best = { s, look, seat, w, cost }
      }
    }
    if (!best || best.cost > TOO_BAD) continue
    const { s, look, seat, w }: Choice = best
    // nét nhấn toả ra ngoài khung chữ; loa, tay đưa tiền thì quay vào trong
    const want = s.role === 'emph' ? seat.side : seat.side === 'left' ? 'right' : 'left'
    const flip = Boolean(s.dir && s.dir !== want)
    const width = w / (look.box.x1 - look.box.x0)
    const height = (width * W * s.height) / s.width / H
    // tâm phần nhìn thấy → tâm cả hình
    const dx = ((look.box.x0 + look.box.x1) / 2 - 0.5) * (flip ? -1 : 1)
    const dy = (look.box.y0 + look.box.y1) / 2 - 0.5
    const tilt = s.role === 'emph' || s.role === 'warn' ? 0 : (seat.side === 'left' ? -1 : 1) * (4 + ((o.seed + out.length * 3) % 5))
    out.push({
      id: s.id,
      name: s.name,
      start: Math.round(cue.at * 1e6),
      duration: Math.round((cue.until - cue.at) * 1e6),
      x: r4(seat.x - dx * width),
      y: r4(seat.y - dy * height),
      width: r4(width),
      rotation: tilt,
      ...(flip ? { flip: true } : {}),
      why: cue.why,
    })
    last = seat.side
  }
  return out
}
const r4 = (v: number): number => Math.round(v * 1e4) / 1e4

/** đủ mịn để không bỏ sót nét mảnh (lấp lánh, nét nhấn) */
const SIDE = 72
const looks = new Map<string, Promise<StickerLook | null>>()
/** đọc hình của nhãn dán: gộp mọi khung hình động để biết nó chiếm chỗ tới đâu */
export function stickerLook(bins: FfmpegBins, s: Pick<CapcutSticker, 'file' | 'width' | 'height'>): Promise<StickerLook | null> {
  let p = looks.get(s.file)
  if (!p) looks.set(s.file, (p = readLook(bins, s)))
  return p
}
function readLook(bins: FfmpegBins, s: Pick<CapcutSticker, 'file' | 'width' | 'height'>): Promise<StickerLook | null> {
  // ảnh ghép nhiều khung (SequenceMap) thì chỉ lấy ô đầu
  const cut = /SequenceMap/i.test(s.file) ? `crop=${s.width}:${s.height}:0:0,` : ''
  return new Promise((done) => {
    const child = spawn(bins.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', s.file, '-vf', `${cut}format=rgba,scale=${SIDE}:${SIDE}:flags=area`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { windowsHide: true })
    const out: Buffer[] = []
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.resume()
    child.on('error', () => done(null))
    child.on('close', () => done(lookOf(Buffer.concat(out))))
  })
}
/** các khung RGBA 72×72 nối nhau → khung bao và màu (hàm thuần) */
export function lookOf(b: Uint8Array): StickerLook | null {
  const size = SIDE * SIDE * 4
  const frames = Math.floor(b.length / size)
  let [x0, y0, x1, y1, n, r, g, u, l2] = [SIDE, SIDE, 0, 0, 0, 0, 0, 0, 0]
  for (let i = 0; i < frames * SIDE * SIDE; i++) {
    const a = b[i * 4 + 3]
    if (a < 40) continue
    const [x, y] = [i % SIDE, Math.floor(i / SIDE) % SIDE]
    x0 = Math.min(x0, x)
    y0 = Math.min(y0, y)
    x1 = Math.max(x1, x + 1)
    y1 = Math.max(y1, y + 1)
    n++
    r += b[i * 4]
    g += b[i * 4 + 1]
    u += b[i * 4 + 2]
    l2 += light([b[i * 4], b[i * 4 + 1], b[i * 4 + 2]]) ** 2
  }
  const rgb: [number, number, number] = [r / n, g / n, u / n]
  return n ? { box: { x0: x0 / SIDE, y0: y0 / SIDE, x1: x1 / SIDE, y1: y1 / SIDE }, rgb, flat: Math.sqrt(Math.max(0, l2 / n - light(rgb) ** 2)) < 45 } : null
}
