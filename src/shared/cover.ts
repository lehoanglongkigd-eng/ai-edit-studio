/**
 * (0.17) ẢNH BÌA lấy ngay từ dự án vừa xếp, không cần đợi xuất video: những giây nào đáng xem, khung nào đẹp nhất, và khối tít của chính
 * video đó phóng to lên. Hàm thuần; phần đọc hình và ghi file ở `main/render/cover.ts`.
 */
import type { Project, TextClip, VisualClip } from './schema/project'
import { shownText, type Box } from './templates/sticker-plan'
import { createTrack } from './timeline/factory'
import { layersAt } from './timeline/view'

export interface CoverSpot {
  /** giây trên video */
  sec: number
  /** file gốc và giây trong file: hai video cùng lượt không lấy trùng một hình */
  path: string
  at: number
  /** cảnh đầu tiên = 2, cảnh khác trong mấy giây mở đầu = 1: kịch bản đã chọn những cảnh này để kéo người xem */
  open: 0 | 1 | 2
}

const HOOK_SEC = 4
/** giữa mỗi cảnh đang thấy (cảnh dài thì ba chỗ); nhiều quá thì giữ cảnh mở đầu và rải đều phần còn lại */
export function coverSpots(p: Project, n = 12): CoverSpot[] {
  const out: CoverSpot[] = []
  for (const c of p.tracks.filter((t) => t.type === 'video' && !t.hidden).flatMap((t) => t.clips.filter((x): x is VisualClip => (x.type === 'video' || x.type === 'image') && x.enabled))) {
    const len = c.duration / 1e6
    if (len < 0.4) continue
    for (const q of c.type === 'video' && len > 3 ? [0.2, 0.5, 0.8] : [0.5]) {
      const sec = Math.round((c.start / 1e6 + len * q) * 100) / 100
      const top = layersAt(p, sec).at(-1)
      if (top?.clipId === c.id) out.push({ sec, path: top.asset.path, at: Math.round(top.sec * 10) / 10, open: c.start < 1e5 ? 2 : sec < HOOK_SEC ? 1 : 0 })
    }
  }
  out.sort((a, b) => a.sec - b.sec)
  if (out.length <= n) return out
  const open = out.filter((x) => x.open).slice(0, Math.ceil(n / 3))
  const rest = out.filter((x) => !open.includes(x))
  const m = n - open.length
  return [...open, ...Array.from({ length: m }, (_, i) => rest[Math.floor(((i + 0.5) * rest.length) / m)])]
}

/** một khung hình đã đo; các số đều 0–1 */
export interface FrameLook {
  sharp: number
  /** sáng tối trung bình */
  light: number
  colour: number
  contrast: number
  /** phần điểm ảnh màu da (mặt, tay đang làm) */
  skin: number
}
/** đo phần hình không bị khối tít che */
export function readFrame(o: { w: number; h: number; data: Uint8Array }, title: Box | null): FrameLook {
  const { w, h, data } = o
  let [n, sum, sq, edge, sat, skin] = [0, 0, 0, 0, 0, 0]
  const lum = (i: number): number => 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      if (title && x / w > title.x0 && x / w < title.x1 && y / h > title.y0 && y / h < title.y1) continue
      const i = (y * w + x) * 3
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
      const v = lum(i)
      n++
      sum += v
      sq += v * v
      edge += Math.abs(4 * v - lum(i - 3) - lum(i + 3) - lum(i - w * 3) - lum(i + w * 3))
      const max = Math.max(r, g, b)
      sat += max ? (max - Math.min(r, g, b)) / max : 0
      const [cb, cr] = [128 - 0.169 * r - 0.331 * g + 0.5 * b, 128 + 0.5 * r - 0.419 * g - 0.081 * b]
      if (r > 80 && r > b && cb > 77 && cb < 127 && cr > 135 && cr < 175) skin++
    }
  if (!n) return { sharp: 0, light: 0, colour: 0, contrast: 0, skin: 0 }
  const mean = sum / n
  return { sharp: Math.min(1, edge / n / 40), light: mean / 255, colour: sat / n, contrast: Math.min(1, Math.sqrt(Math.max(0, sq / n - mean * mean)) / 80), skin: skin / n }
}

/** xếp các khung từ đẹp tới xấu. `taken` = hình các video khác trong lượt đã lấy làm bìa */
export function rankSpots<T extends CoverSpot & { look: FrameLook }>(list: T[], taken: { path: string; at: number }[] = []): T[] {
  const best = Math.max(0.01, ...list.map((x) => x.look.sharp))
  const score = (x: T): number => {
    const k = x.look
    const dim = k.light < 0.25 ? (0.25 - k.light) * 5 : k.light > 0.85 ? (k.light - 0.85) * 5 : 0
    const people = k.skin > 0.03 ? (k.skin < 0.4 ? 0.35 : 0.15) : 0
    // nền một màu, khung mờ: không có gì để xem
    const empty = k.contrast < 0.18 ? 0.8 : 0
    const same = taken.some((t) => t.path === x.path && Math.abs(t.at - x.at) < 3) ? 2 : taken.some((t) => t.path === x.path) ? 0.4 : 0
    return (k.sharp / best) * 0.8 + k.colour * 0.5 + k.contrast * 0.4 + people + x.open * 0.3 - dim - empty - same
  }
  return [...list].sort((a, b) => score(b) - score(a))
}

/** lưới trang cá nhân TikTok, Reels cắt bìa dọc còn 3:4: khối tít phải nằm trong phần giữa đó */
const SAFE = { y0: 0.135, y1: 0.865 }
/** khối tít mở đầu của video (hộp và nhãn đè mép), phóng to vừa bề ngang; video không có tít mở đầu → null */
export function coverTitle(p: Project): { project: Project; box: Box } | null {
  const first = shownText(p, 0.9, 1.1).filter((x) => x.clip.kind !== 'subtitle' && x.clip.start < 1e6)
  if (!first.length) return null
  const all = joined(first.map((x) => x.box))
  const [w, h] = [all.x1 - all.x0, all.y1 - all.y0]
  const k = Math.min(1.22, 0.94 / w, 0.42 / h)
  const tall = p.settings.height > p.settings.width
  const [lo, hi] = tall ? [SAFE.y0, SAFE.y1] : [0.04, 0.96]
  const [cx, cy] = [(all.x0 + all.x1) / 2, (all.y0 + all.y1) / 2]
  const mid = Math.min(hi - (h * k) / 2, Math.max(lo + (h * k) / 2, cy))
  const clips = first.map(({ clip }): TextClip => {
    const { animationIn: _in, animationOut: _out, keyframes: _k, words: _w, reveal: _r, counter: _c, formatOverrides: _f, ...c } = clip
    return {
      ...c,
      start: 0,
      duration: 1_000_000,
      style: { ...c.style, maxWidth: Math.min(1, c.style.maxWidth * k) },
      transform: { ...c.transform, x: 0.5 + (c.transform.x - cx) * k, y: mid + (c.transform.y - cy) * k, scale: c.transform.scale * k },
    }
  })
  const t = createTrack('text', 'title', 'Tít bìa')
  t.clips = clips
  const { capcut: _cap, stickers: _st, ...rest } = p
  const [bw, bh] = [w * k, h * k]
  return { project: { ...rest, assets: [], scenes: [], markers: [], tracks: [t] }, box: { x0: 0.5 - bw / 2, x1: 0.5 + bw / 2, y0: mid - bh / 2, y1: mid + bh / 2 } }
}
const joined = (b: Box[]): Box => ({ x0: Math.min(...b.map((x) => x.x0)), y0: Math.min(...b.map((x) => x.y0)), x1: Math.max(...b.map((x) => x.x1)), y1: Math.max(...b.map((x) => x.y1)) })

/** «Ảnh bìa 2 - Nồi chiên này không cần trở mặt.jpg» */
export const coverName = (n: number, title: string): string =>
  `Ảnh bìa ${n}${title.trim() ? ` - ${title.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 70).replace(/[. ]+$/, '')}` : ''}.jpg`
