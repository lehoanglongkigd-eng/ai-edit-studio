/**
 * TÌM SHOT B-ROLL/ẢNH SP theo mã sản phẩm, loại shot, từ khoá mô tả — dùng chung cho bộ não offline
 * và công cụ `find_shots` của agent Claude.
 */
import { normCode } from '@shared/brain/codes'
import type { MediaEntry, MediaIndex, Shot, ShotType } from '@shared/brain/media-index'

export interface ShotQuery {
  /** từ khoá tiếng Việt (so với mô tả shot) */
  query?: string
  codes?: string[]
  types?: ShotType[]
  /** bỏ shot đã dùng (id shot) */
  exclude?: Set<string>
  /** độ dài tối thiểu đoạn dùng được (giây) */
  minLen?: number
  /** cho phép ảnh tĩnh (ảnh SP sạch) */
  images?: boolean
  /** khung dựng (px) — ảnh nhỏ phải phóng to nhiều sẽ bị trừ điểm */
  canvas?: { w: number; h: number }
  limit?: number
}

export interface ShotHit {
  media: MediaEntry
  shot: Shot
  /** đoạn dùng được tốt nhất [in, out] (ảnh: [0, 0]) */
  range: [number, number]
  score: number
  why: string
}

const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()

const TYPE_W: Partial<Record<ShotType, number>> = { 'product-closeup': 1.5, 'hands-demo': 1.3, packaging: 1.0, lifestyle: 0.8, other: 0.3 }
const NEVER: ShotType[] = ['slate', 'screen-grab']

/** Ảnh phải phóng to bao nhiêu lần để phủ kín khung (cover) */
export function upscale(m: MediaEntry, canvas?: { w: number; h: number }): number {
  if (!canvas || !m.width || !m.height) return 1
  return Math.max(canvas.w / m.width, canvas.h / m.height)
}

export function findShots(idx: MediaIndex, q: ShotQuery): ShotHit[] {
  const minLen = q.minLen ?? 1.2
  const codes = (q.codes ?? []).map(normCode).filter(Boolean)
  const qtok = q.query ? fold(q.query).split(/[^a-z0-9]+/).filter((t) => t.length >= 3) : []
  const hits: ShotHit[] = []
  for (const m of idx.media) {
    if (m.kind === 'audio' || m.role === 'music' || m.role === 'sfx' || m.role === 'voice' || m.role === 'reference' || m.role === 'unknown') continue
    if (m.kind === 'image' && !q.images) continue
    for (const s of m.shots ?? []) {
      if (q.exclude?.has(s.id)) continue
      if (NEVER.includes(s.type) && !q.types?.includes(s.type)) continue
      if (q.types?.length && !q.types.includes(s.type)) continue
      // file host: chỉ lấy shot không phải người nói (vd cầm SP cận cảnh)
      if (m.role === 'host' && (s.type === 'host' || s.people) && !q.types?.includes('host')) continue
      if (m.kind === 'image' && s.people) continue
      let range: [number, number]
      if (m.kind === 'image') range = [0, 0]
      else {
        const best = [...s.usable].sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0]
        if (!best || best[1] - best[0] < minLen) continue
        range = best
      }
      const why: string[] = []
      let score = s.quality.score
      const own = [...s.codes, ...m.codes].map(normCode)
      if (codes.length) {
        if (codes.some((c) => own.includes(c))) {
          score += 3
          why.push(`đúng mã ${q.codes!.join('/')}`)
        } else if (own.length) score -= 0.5 // shot của sản phẩm KHÁC
      }
      const tw = TYPE_W[s.type] ?? 0
      score += tw
      if (tw >= 1) why.push(s.type)
      if (qtok.length) {
        const st = fold(`${s.summary} ${m.name} ${m.description ?? ''}`)
        const n = qtok.filter((t) => st.includes(t)).length
        score += 0.5 * n
        if (n) why.push(`khớp "${q.query}"`)
      }
      if (m.kind === 'image') {
        score -= 1 // "clip là clip, hình là hình": ưu tiên video hơn ảnh tĩnh
        // ảnh thiết kế sẵn (thumbnail, banner có chữ) chỉ dùng khi đúng mã SP
        if (s.type === 'graphic' && !why.some((w) => w.startsWith('đúng mã'))) score -= 1.2
        const up = upscale(m, q.canvas)
        if (up > 1.6) {
          score -= up > 2.2 ? 2 : 1
          why.push('ảnh nhỏ')
        }
      }
      if (m.role === 'broll') score += 0.4
      hits.push({ media: m, shot: s, range, score: Math.round(score * 1000) / 1000, why: why.join(', ') || s.type })
    }
  }
  hits.sort((a, b) => b.score - a.score)
  return hits.slice(0, q.limit ?? 20)
}
