/**
 * MEDIA INDEX — "trí nhớ" của app về toàn bộ source quay:
 * lời nói từng đoạn (có thời gian từng chữ, gắn cờ slate/lời ngoài lề/bịa), các shot (loại, mô tả, mã SP,
 * chất lượng, đoạn dùng được), vai trò từng file. Bộ não (Claude hoặc offline) chỉ đọc từ đây.
 * Thời gian tính bằng GIÂY theo file gốc.
 */
import { z } from 'zod'

/** voice = file thu giọng đọc thuyết minh (hoặc voice AI tạo) — tiếng phủ lên B-roll, không có hình */
export const MediaRoleSchema = z.enum(['host', 'voice', 'broll', 'product', 'music', 'sfx', 'reference', 'logo', 'unknown'])
export type MediaRole = z.infer<typeof MediaRoleSchema>

export const WordSchema = z.object({ t: z.string(), s: z.number(), e: z.number(), p: z.number().optional() })
export type IndexWord = z.infer<typeof WordSchema>

export const TranscriptFlagSchema = z.enum(['slate', 'offscript', 'hallucination', 'lowconf', 'prompted'])
export type TranscriptFlag = z.infer<typeof TranscriptFlagSchema>

export const TranscriptChunkSchema = z.object({
  in: z.number(),
  out: z.number(),
  text: z.string(),
  words: z.array(WordSchema),
  meanP: z.number().optional(),
  flags: z.array(TranscriptFlagSchema),
  /** câu slate "Cảnh X lần Y" */
  slate: z.object({ scene: z.number().int(), take: z.number().int().optional() }).optional(),
})
export type TranscriptChunk = z.infer<typeof TranscriptChunkSchema>

export const ShotTypeSchema = z.enum(['host', 'product-closeup', 'hands-demo', 'packaging', 'lifestyle', 'screen-grab', 'slate', 'graphic', 'other'])
export type ShotType = z.infer<typeof ShotTypeSchema>

export const ShotSchema = z.object({
  /** `${mediaId}#${i}` */
  id: z.string(),
  in: z.number(),
  out: z.number(),
  type: ShotTypeSchema,
  summary: z.string(),
  codes: z.array(z.string()),
  quality: z.object({ score: z.number().min(0).max(1), blur: z.boolean().optional(), dark: z.boolean().optional(), shaky: z.boolean().optional() }),
  /** đoạn dùng được [in, out] (giây) */
  usable: z.array(z.tuple([z.number(), z.number()])),
  /** mặt người ở dải nào của khung (để đặt chữ tránh mặt) */
  faceBand: z.enum(['top', 'middle', 'bottom']).nullable().optional(),
  people: z.boolean(),
  source: z.enum(['claude', 'eye', 'heuristic']),
})
export type Shot = z.infer<typeof ShotSchema>

export const MediaEntrySchema = z.object({
  /** sha1(path|size|mtime) rút gọn — ổn định giữa các lần chạy */
  id: z.string(),
  path: z.string(),
  name: z.string(),
  kind: z.enum(['video', 'image', 'audio']),
  role: MediaRoleSchema,
  /** vì sao nhận vai trò này (thư mục, Mắt Thần, lời nói…) */
  roleWhy: z.string().optional(),
  durationSec: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  hasAudio: z.boolean(),
  /** codec hình (từ ffprobe) — để lúc xuất chọn giải mã phần cứng hay phần mềm */
  codec: z.string().optional(),
  /** (0.18) số khung mỗi giây: từ 50 trở lên thì làm chậm một nửa vẫn mượt */
  fps: z.number().optional(),
  eyeRole: z.string().optional(),
  eyeText: z.array(z.string()).optional(),
  faceBox: z.array(z.number()).length(4).optional(),
  codes: z.array(z.string()),
  description: z.string().optional(),
  transcript: z.array(TranscriptChunkSchema).optional(),
  shots: z.array(ShotSchema).optional(),
  /** voice do app tạo bằng giọng AI (TTS) — engine · giọng */
  tts: z.object({ engine: z.string(), voice: z.string() }).optional(),
})
export type MediaEntry = z.infer<typeof MediaEntrySchema>

export const IgnoredFileSchema = z.object({ path: z.string(), reason: z.string() })
export type IgnoredFile = z.infer<typeof IgnoredFileSchema>

export const MediaIndexSchema = z.object({
  v: z.literal(1),
  media: z.array(MediaEntrySchema),
  ignored: z.array(IgnoredFileSchema),
  hash: z.string(),
})
export type MediaIndex = z.infer<typeof MediaIndexSchema>

/** Một lần nói câu kịch bản trong một file host */
export const TakeCandidateSchema = z.object({
  /** `${mediaId}@${in.toFixed(2)}` */
  takeId: z.string(),
  mediaId: z.string(),
  /** host = đoạn quay host (hình + tiếng) · voice = file thu giọng đọc / voice AI (chỉ tiếng, phủ B-roll). Thiếu = host */
  kind: z.enum(['host', 'voice']).optional(),
  in: z.number(),
  out: z.number(),
  lineIds: z.array(z.string()),
  /** lời nghe được trong đoạn */
  heard: z.string(),
  /** tỉ lệ từ kịch bản được nói ra (0..1) */
  coverage: z.number(),
  /** trôi chảy: ít vấp, ít lặp, ít khoảng lặng giữa câu (0..1) */
  fluency: z.number(),
  complete: z.boolean(),
  /** lần thử thứ k trong n lần nói câu này (toàn bộ source) */
  attempt: z.number().int(),
  attempts: z.number().int(),
  score: z.number(),
  flags: z.array(z.string()),
})
export type TakeCandidate = z.infer<typeof TakeCandidateSchema>

export const TakeIndexSchema = z.object({
  /** lineId → ứng viên, xếp điểm giảm dần */
  lines: z.record(z.string(), z.array(TakeCandidateSchema)),
})
export type TakeIndex = z.infer<typeof TakeIndexSchema>

export const mediaById = (idx: MediaIndex, id: string): MediaEntry | undefined => idx.media.find((m) => m.id === id)
export const takeKind = (c: Pick<TakeCandidate, 'kind'>): 'host' | 'voice' => c.kind ?? 'host'
