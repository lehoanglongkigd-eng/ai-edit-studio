/**
 * MẮT THẦN CHO MẪU NHANH (0.9.4) — MỘT lượt Apple Vision cho cả thư mục source, cache theo từng file
 * (đường dẫn + cỡ + giờ sửa): mặt người, dáng người, chữ trên hình (phụ đề cháy sẵn → video đã dựng), quay màn hình,
 * nhãn nội dung, clip quay nghiêng. Chạy song song với đo chuyển động (Vision dùng Neural Engine, không tranh CPU).
 * Máy không có Mắt Thần (Windows) → bỏ qua, lọc source chỉ dựa trên đo hình + Claude.
 */
import { type EyeFrame, type EyeNativeResult, uprightFix } from '@shared/eye'
import { cacheGet, cacheSet, fileKey } from '../cache'
import { runVisionNative } from '../media/eye'

export interface ClipEye {
  v: 1
  /** số khung đã nhìn */
  frames: number
  /** tỉ lệ khung thấy rõ mặt người */
  face: number
  /** tỉ lệ khung có người (mặt hoặc dáng người) */
  people: number
  /** tỉ lệ khung có dòng chữ rộng kiểu phụ đề / tít dựng sẵn */
  captions: number
  /** số dòng chữ kiểu phụ đề KHÁC nhau (đổi theo thời gian → phụ đề cháy sẵn) */
  captionLines: number
  /** tỉ lệ khung đầy chữ (quay màn hình, tài liệu, ảnh chụp màn hình) */
  screen: number
  /** chữ đọc được (gộp trùng, nhiều nhất 8 dòng) */
  text: string[]
  /** nhãn nội dung Apple Vision (tiếng Anh) */
  labels: string[]
  upright?: 90 | -90 | 180
}

const realFace = (f: number[]): boolean => (f[4] ?? 1) >= 0.5 && f[2] * f[3] >= 0.002
const letters = (s: string): number => (s.match(/\p{L}/gu) ?? []).length
const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\d]+/gu, '')

/** Dòng chữ kiểu phụ đề / tít: chắc, rộng ≥ 30% khung, ≥ 6 chữ cái */
const captionLike = (t: EyeFrame['text'][number]): boolean => t.conf >= 0.5 && (t.box[2] ?? 0) >= 0.3 && letters(t.s) >= 6

/** Thời điểm nhìn một video: 3–6 khung rải đều (đủ cho lọc source, nhanh hơn 8 khung của Mắt Thần đầy đủ) */
export function clipEyeTimes(dur: number): number[] {
  if (!(dur > 0)) return [0.5]
  const n = Math.max(3, Math.min(6, Math.round(dur / 10) + 3))
  return Array.from({ length: n }, (_, k) => Math.round(((k + 0.5) / n) * dur * 100) / 100)
}

/** Gộp khung hình → ClipEye (hàm thuần) */
export function summarizeClipEye(r: EyeNativeResult | null | undefined): ClipEye | null {
  if (!r?.ok) return null
  const frames = r.frames ?? []
  const n = frames.length
  if (!n) return null
  const face = frames.filter((f) => f.faces.some(realFace)).length / n
  const people = frames.filter((f) => f.faces.some(realFace) || f.humans.some((h) => (h[4] ?? 1) >= 0.5 && h[2] * h[3] >= 0.02)).length / n
  const capFrames = frames.filter((f) => f.text.some(captionLike)).length
  const capLines = new Set(frames.flatMap((f) => f.text.filter(captionLike).map((t) => norm(t.s))).filter((s) => s.length >= 6))
  const screen = frames.filter((f) => f.text.filter((t) => t.conf >= 0.5 && letters(t.s) >= 3).length >= 6 || f.labels.some(([l, c]) => c >= 0.4 && /^(screenshot|document|website|web_site)$/.test(l))).length / n
  const count = new Map<string, { s: string; n: number }>()
  for (const f of frames)
    for (const t of f.text) {
      const s = t.s.replace(/\s+/g, ' ').trim()
      if (t.conf < 0.5 || letters(s) < 3) continue
      const k = s.toLowerCase()
      const cur = count.get(k)
      if (cur) cur.n++
      else count.set(k, { s, n: 1 })
    }
  const text = [...count.values()].sort((a, b) => b.n - a.n || b.s.length - a.s.length).slice(0, 8).map((x) => x.s)
  const labelSum = new Map<string, number>()
  for (const f of frames) for (const [id, c] of f.labels) labelSum.set(id, (labelSum.get(id) ?? 0) + c)
  const labels = [...labelSum.entries()]
    .map(([id, sum]) => [id, sum / n] as const)
    .filter(([, c]) => c >= 0.3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([id]) => id)
  const up = uprightFix(frames)
  const r3 = (v: number): number => Math.round(v * 1000) / 1000
  return { v: 1, frames: n, face: r3(face), people: r3(people), captions: r3(capFrames / n), captionLines: capLines.size, screen: r3(screen), text, labels, ...(up ? { upright: up } : {}) }
}

export interface EyeClip {
  id: string
  path: string
  kind: 'video' | 'image'
  durationSec: number
}

/**
 * Mắt Thần cho cả loạt clip: lấy cache trước, clip chưa nhìn → MỘT lượt công cụ native.
 * Lỗi / không có công cụ → Map rỗng cho clip đó (không chặn việc dựng).
 */
export async function lookClips(bin: string | null, clips: EyeClip[], o: { signal?: AbortSignal; onProgress?(done: number, total: number): void } = {}): Promise<Map<string, ClipEye>> {
  const out = new Map<string, ClipEye>()
  if (!bin || !clips.length) return out
  const keys = new Map<string, string>()
  await Promise.all(
    clips.map(async (c) => {
      const k = await fileKey(c.path, 'clipeye|v1').catch(() => '')
      if (!k) return
      keys.set(c.id, k)
      const hit = await cacheGet<ClipEye>('clipeye', k)
      if (hit?.v === 1) out.set(c.id, hit)
    }),
  )
  const todo = clips.filter((c) => !out.has(c.id) && keys.has(c.id))
  if (!todo.length) return out
  try {
    const res = await runVisionNative(
      bin,
      todo.map((c) => ({ id: c.id, path: c.path, kind: c.kind, ...(c.kind === 'video' ? { times: clipEyeTimes(c.durationSec) } : {}) })),
      { signal: o.signal, timeoutMs: 60_000 + todo.length * 6_000 },
    )
    for (const c of todo) {
      const e = summarizeClipEye(res.get(c.id))
      if (!e) continue
      out.set(c.id, e)
      await cacheSet('clipeye', keys.get(c.id)!, e)
    }
  } catch (e) {
    if (o.signal?.aborted) throw e
  }
  return out
}
