/**
 * LẤP CẢNH THIẾU BẰNG AI — chính sách «luôn tạo bằng AI» (0.9) dùng chung cho Edit theo mẫu + chủ đề, Mẫu nhanh
 * (ghi chú «khúc này thiếu cảnh, tìm và chèn») và các luồng dựng mới:
 *  - chỉ nguồn AI: video (Seedance trước, rồi Replicate / ComfyUI / lệnh riêng) → ảnh (OpenAI gpt-image-2…, app thêm
 *    Ken Burns). KHÔNG dùng kho stock (Pexels / Pixabay) — người dùng đã chọn tạo bằng AI;
 *  - mô tả tiếng Anh: dùng `promptEn` có sẵn, thiếu thì nhờ `writePrompts` (Claude, rẻ) viết một lượt;
 *  - trần `maxAi` cảnh mỗi lần dựng (ngoài trần riêng của từng nguồn) — trước khi dựng giao diện báo «tạo tối đa N cảnh AI»;
 *  - cảnh nào mọi nguồn đều lỗi → để trống + ghi lỗi (luồng dựng dùng lại hình khác), không dừng cả video.
 */
import type { FootageClient, FootageRequest, GeneratedFootage } from './providers/types'
import type { AspectRatio } from '@shared/schema/project'
import { ASPECT_PRESETS } from '@shared/aspect'

export interface MissingShot {
  id: string
  /** mô tả cảnh (tiếng Việt) */
  prompt: string
  promptEn?: string
  /** 'video' = muốn video (thiếu nguồn video thì nhận ảnh), 'image' = chỉ ảnh */
  kind: 'video' | 'image'
  /** số giây cảnh cần */
  sec: number
  refImage?: FootageRequest['refImage']
}

export interface FillMissingDeps {
  footage: FootageClient[]
  outDir: string
  aspect: AspectRatio
  stylePrompt: string
  /** trần số cảnh AI mỗi lần dựng */
  maxAi: number
  /** viết mô tả tiếng Anh cho các cảnh thiếu `promptEn` (Claude) — không có / lỗi → dùng mô tả gốc */
  writePrompts?(items: { sceneId: string; brief: string }[]): Promise<Map<string, string>>
  signal?: AbortSignal
  say?(message: string): void
}

export interface FilledShot {
  id: string
  footage: GeneratedFootage | null
  /** nguồn đã thử theo thứ tự */
  tried: string[]
  errors: string[]
}

export interface FillMissingResult {
  shots: FilledShot[]
  /** số cảnh có hình AI */
  made: number
  /** cảnh bỏ qua vì đã chạm trần maxAi */
  skipped: string[]
  tokens: number
  /** credit Seevio đã dùng */
  credits?: number
  usd?: number
}

/** chỉ nguồn AI, theo thứ tự: Seedance → video AI khác → ảnh AI (OpenAI trước) (hàm thuần) */
export function aiOnlySources(clients: FootageClient[]): FootageClient[] {
  const rank = (c: FootageClient): number =>
    c.source === 'ai-video' ? (c.id.startsWith('seedance:') ? 0 : 1) : c.source === 'ai-image' ? (c.id.startsWith('ai-image:') ? 2 : 3) : 99
  return clients.filter((c) => c.source === 'ai-video' || c.source === 'ai-image').sort((a, b) => rank(a) - rank(b))
}

/** câu báo trước khi dựng: «sẽ tạo tối đa N cảnh AI bằng Seedance, ảnh gpt-image-2» (hàm thuần) */
export function aiFillPlan(clients: FootageClient[], wanted: number, maxAi: number): { count: number; sources: string[]; text: string } {
  const src = aiOnlySources(clients)
  const sources = [...new Set(src.map((c) => (c.id.startsWith('seedance:') ? 'Seedance' : c.id.startsWith('ai-image:') ? `ảnh ${c.id.slice(9)}` : c.id.split(':')[0])))]
  const count = src.length ? Math.min(wanted, maxAi) : 0
  const text = !wanted
    ? 'Không thiếu cảnh nào'
    : !src.length
      ? `Thiếu ${wanted} cảnh nhưng chưa bật nguồn AI nào (Seedance / ảnh OpenAI ở Cài đặt → Nguồn media) — dùng lại hình có sẵn`
      : `Sẽ tạo tối đa ${count} cảnh AI bằng ${sources.join(', ')}${wanted > count ? ` (thiếu ${wanted}, giới hạn ${maxAi} / lần dựng)` : ''}`
  return { count, sources, text }
}

export async function fillMissing(shots: MissingShot[], d: FillMissingDeps): Promise<FillMissingResult> {
  const clients = aiOnlySources(d.footage)
  const out: FillMissingResult = { shots: [], made: 0, skipped: [], tokens: 0 }
  if (!shots.length) return out
  if (!clients.length) {
    out.shots = shots.map((s) => ({ id: s.id, footage: null, tried: [], errors: ['Chưa bật nguồn AI nào'] }))
    return out
  }
  const need = shots.filter((s) => !s.promptEn && s.prompt.trim())
  const en = need.length && d.writePrompts ? await d.writePrompts(need.map((s) => ({ sceneId: s.id, brief: s.prompt }))).catch(() => new Map<string, string>()) : new Map<string, string>()
  const { width, height } = ASPECT_PRESETS[d.aspect]
  let usd = 0
  let variant = 0
  for (const s of shots) {
    if (d.signal?.aborted) throw new Error('Đã huỷ')
    if (out.made >= d.maxAi) {
      out.skipped.push(s.id)
      out.shots.push({ id: s.id, footage: null, tried: [], errors: [`Đã đủ ${d.maxAi} cảnh AI cho lần dựng này`] })
      continue
    }
    const promptEn = s.promptEn ?? en.get(s.id)
    const req: FootageRequest = {
      prompt: s.prompt,
      ...(promptEn ? { promptEn } : {}),
      keywords: s.prompt.split(/\s+/).slice(0, 6),
      kind: s.kind,
      width,
      height,
      aspect: d.aspect,
      durationSec: Math.max(1, s.sec),
      outDir: d.outDir,
      variant: variant++,
      stylePrompt: d.stylePrompt,
      ...(s.refImage ? { refImage: s.refImage } : {}),
    }
    const row: FilledShot = { id: s.id, footage: null, tried: [], errors: [] }
    for (const c of clients) {
      const asVideo = s.kind === 'video' && c.supports('video')
      if (!asVideo && !c.supports('image')) continue
      row.tried.push(c.id)
      try {
        d.say?.(`Cảnh ${s.id}: ${c.id.startsWith('seedance:') ? 'Seedance tạo video' : c.source === 'ai-image' ? 'AI vẽ ảnh' : `${c.id.split(':')[0]} tạo hình`}…`)
        const got = await c.generate(asVideo ? req : { ...req, kind: 'image' }, d.signal)
        if (got) {
          row.footage = got
          out.tokens += got.usage?.tokens ?? 0
          if (got.usage?.credits) out.credits = (out.credits ?? 0) + got.usage.credits
          usd += got.usage?.usd ?? 0
          break
        }
        row.errors.push(`${c.id.split(':')[0]}: đã đủ số clip tối đa của nguồn này`)
      } catch (e) {
        if (d.signal?.aborted) throw e
        row.errors.push(`${c.id.split(':')[0]}: ${(e as Error).message.split('\n')[0].slice(0, 180)}`)
      }
    }
    if (row.footage) out.made++
    out.shots.push(row)
  }
  if (usd > 0) out.usd = Math.round(usd * 1e4) / 1e4
  return out
}
