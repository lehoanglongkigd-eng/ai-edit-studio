/**
 * VOICE AI — file giọng đọc app tạo từ kịch bản (TTS), lưu cạnh dự án: `03_Voice/AI/` + `voice-ai.json`.
 * Trang "Kịch bản & Voice" tạo trước; lúc dựng, bộ não dùng lại đúng câu đã tạo (khớp theo chữ),
 * chỉ tạo thêm câu còn thiếu. Dùng chung main ↔ renderer.
 */
import { z } from 'zod'
import { TtsProviderSchema } from '../schema/settings'
import { VoiceEmotionSchema } from '../tts-voices'

/** thư mục con chứa voice AI (trong thư mục voice của dự án, vd 03_Voice/AI) */
export const VOICE_AI_SUBDIR = 'AI'
export const VOICE_AI_MANIFEST = 'voice-ai.json'

export const VoiceAiWordSchema = z.object({ t: z.string(), s: z.number(), e: z.number() })

export const VoiceAiItemSchema = z.object({
  /** khoá so khớp = chữ đã chuẩn hoá (voiceKey) */
  key: z.string(),
  /** câu đã đọc (nguyên văn kịch bản) */
  text: z.string(),
  /** tên file trong thư mục voice AI */
  file: z.string(),
  durationSec: z.number(),
  /** đoạn có tiếng [đầu, cuối] (bỏ im lặng hai đầu file) */
  speech: z.tuple([z.number(), z.number()]).optional(),
  /** mốc từng chữ (giây) — từ TTS nếu có, không thì chia theo âm tiết */
  words: z.array(VoiceAiWordSchema).optional(),
  engine: z.string(),
  voice: z.string(),
  /** cảm xúc đã đọc (không có = đọc bình thường, file tạo trước 0.6) */
  emotion: VoiceEmotionSchema.optional(),
  /** cách đọc (model + cảm xúc + thông số giọng, xem TtsClient.style) — vào khoá cache; không có = không chỉ định cảm xúc */
  style: z.string().optional(),
  lineId: z.string().optional(),
  scene: z.string().optional(),
  createdAt: z.string(),
})
export type VoiceAiItem = z.infer<typeof VoiceAiItemSchema>

export const VoiceAiManifestSchema = z.object({
  v: z.literal(1),
  /** giọng dùng lần gần nhất (để lần dựng sau chọn sẵn đúng giọng) */
  engine: z.string().optional(),
  voice: z.string().optional(),
  /** cấu hình giọng đầy đủ lần gần nhất (để hộp Dựng / trang Kịch bản chọn sẵn đúng giọng) */
  tts: TtsProviderSchema.optional(),
  items: z.array(VoiceAiItemSchema),
})
export type VoiceAiManifest = z.infer<typeof VoiceAiManifestSchema>

/** Khoá so khớp câu: bỏ dấu câu, gộp khoảng trắng, chữ thường (giữ dấu tiếng Việt — khác dấu là khác chữ) */
export function voiceKey(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/**
 * Khoá cache của một bản voice: chữ + cách đọc. Không có style (không chỉ định cảm xúc) → đúng khoá cũ `key`
 * (dự án cũ dùng lại được, không tạo lại); có style → khoá mới, đổi cảm xúc / model / thông số giọng là tạo lại.
 */
export function voiceCacheKey(it: { key: string; style?: string }): string {
  return it.style ? `${it.key}#${it.style}` : it.key
}

/** Chia mốc từng chữ đều theo độ dài chữ trong đoạn [s0, s1] (khi TTS không trả mốc) */
export function spreadWords(text: string, s0: number, s1: number): { t: string; s: number; e: number }[] {
  const ws = text.split(/\s+/).filter(Boolean)
  if (!ws.length || s1 <= s0) return []
  const weight = ws.map((w) => 1 + Math.min(6, w.replace(/[^\p{L}\p{N}]/gu, '').length) * 0.15)
  const total = weight.reduce((a, b) => a + b, 0)
  const out: { t: string; s: number; e: number }[] = []
  let t = s0
  ws.forEach((w, i) => {
    const d = ((s1 - s0) * weight[i]) / total
    out.push({ t: w, s: Math.round(t * 1000) / 1000, e: Math.round((t + d * 0.92) * 1000) / 1000 })
    t += d
  })
  return out
}

/** Trạng thái voice của một câu trên trang Kịch bản & Voice */
export type VoiceLineState = 'none' | 'ready' | 'stale' | 'busy' | 'error'
