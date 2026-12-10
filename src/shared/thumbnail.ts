/**
 * THUMBNAIL CHO NỀN TẢNG (0.9) — phần dùng chung renderer / main:
 *  - tên file: `<video>_thumb.jpg` cạnh MP4 (Mẫu nhanh: `_vN_thumb.jpg`, khác `_vN.jpg` là dải xem trước 3 khung);
 *  - tít trên ảnh do APP vẽ (bộ vẽ chữ của app, đúng dấu tiếng Việt) kiểu box tin tức — AI vẽ ảnh KHÔNG chèn chữ.
 */
import type { AspectRatio, Project } from './schema/project'
import { buildGraphic } from './brain/graphics'
import { createProject, createTrack } from './timeline/factory'

/** `/a/b/video.mp4` → `/a/b/video_thumb.jpg` (hàm thuần) */
export function thumbPath(video: string): string {
  return `${video.replace(/\.(mp4|mov|m4v|webm)$/i, '')}_thumb.jpg`
}

/** Dự án 1 khung chỉ có tít (box tin tức, đứng yên, nửa dưới khung) để vẽ bằng bộ vẽ chữ của app — tít rỗng → null */
export function thumbTitleProject(aspect: AspectRatio, title: string, kicker?: string, size?: { width: number; height: number }): Project | null {
  const headline = title.replace(/\s+/g, ' ').trim()
  if (!headline) return null
  const p = createProject({ aspectRatio: aspect, name: 'thumbnail' })
  if (size) {
    p.settings.width = size.width
    p.settings.height = size.height
  }
  p.tracks = []
  const clips = buildGraphic(
    { kind: 'newsbox', headline: headline.slice(0, 120), ...(kicker?.trim() ? { kicker: kicker.trim().slice(0, 30) } : {}) },
    { start: 0, duration: 1_000_000, aspect, slot: 'lower', idPrefix: 'thumb' },
  )
  for (const c of clips) {
    c.start = 0
    c.duration = 1_000_000
    delete c.animationIn
    delete c.animationOut
  }
  const t = createTrack('text', 'title', 'Tít thumbnail')
  t.clips = clips
  p.tracks.push(t)
  return p
}

/** Tít hook của dự án (hàm thuần): chữ tít / chú thích bật sớm nhất (bỏ phụ đề + nhãn ngắn) — để làm tít thumbnail */
export function projectHookTitle(p: Project): { title: string; hookSec: number } {
  let best: { text: string; start: number; end: number } | null = null
  for (const t of p.tracks) {
    if (t.type !== 'text' || t.hidden) continue
    for (const c of t.clips) {
      if (c.type !== 'text' || !c.enabled || c.kind === 'subtitle') continue
      const text = c.text.replace(/\s+/g, ' ').trim()
      if (text.split(' ').length < 3) continue // nhãn kiểu «CHẤN ĐỘNG» / số đếm
      if (!best || c.start < best.start) best = { text, start: c.start, end: c.start + c.duration }
    }
  }
  if (!best) return { title: '', hookSec: 3 }
  const hookSec = best.start < 1_000_000 ? Math.min(6, Math.max(1.5, (best.end - best.start) / 1e6)) : 3
  return { title: best.text, hookSec: Math.round(hookSec * 10) / 10 }
}
