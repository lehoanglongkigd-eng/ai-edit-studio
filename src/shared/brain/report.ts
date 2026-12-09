/**
 * BÁO CÁO sau khi dựng — không chặn người dùng (app đã tự dựng xong), chỉ cho biết AI đã quyết định gì,
 * còn thiếu gì, chỗ nào nên xem lại, và cách sửa nhanh (đổi lần quay, sửa bằng lời).
 */
import { z } from 'zod'
import { IgnoredFileSchema } from './media-index'
import { LintSchema } from './script-spec'

export const QaProblemSchema = z.object({
  /** block = bản dựng hỏng (bộ não phải sửa) · warn = nên xem lại · info = ghi chú */
  severity: z.enum(['block', 'warn', 'info']),
  code: z.string(),
  sceneId: z.string().optional(),
  message: z.string(),
  /** thời điểm trên timeline (giây) */
  at: z.number().optional(),
  /** (thiếu hình) số giây còn trống — để AI tạo / tìm footage lấp đúng chừng đó */
  gapSec: z.number().optional(),
})
export type QaProblem = z.infer<typeof QaProblemSchema>

export const ReportTakeSchema = z.object({
  takeId: z.string(),
  mediaName: z.string(),
  in: z.number(),
  out: z.number(),
  heard: z.string(),
  score: z.number(),
  chosen: z.boolean(),
  /** host = lần quay host · voice = file voice thu · ai = giọng AI (thiếu = host) */
  kind: z.enum(['host', 'voice', 'ai']).optional(),
})
export type ReportTake = z.infer<typeof ReportTakeSchema>

export const ReportLineSchema = z.object({
  lineId: z.string(),
  text: z.string(),
  /** đã có trong bản dựng */
  covered: z.boolean(),
  /** cách nói theo kịch bản (host trước máy / voice đọc / tự động) */
  delivery: z.enum(['host', 'vo', 'auto']).optional(),
  /** tiếng của câu trong bản dựng lấy từ: lần quay host · file voice thu · giọng AI · chưa có */
  via: z.enum(['host', 'voice', 'ai', 'none']).optional(),
  takes: z.array(ReportTakeSchema),
})

export type ReportLine = z.infer<typeof ReportLineSchema>

export const ReportSceneSchema = z.object({
  sceneId: z.string(),
  label: z.string(),
  status: z.enum(['ok', 'partial', 'not_shot']),
  startSec: z.number(),
  durationSec: z.number(),
  lines: z.array(ReportLineSchema),
  brollNames: z.array(z.string()),
  graphics: z.array(z.string()),
  why: z.string().optional(),
  problems: z.array(QaProblemSchema),
})
export type ReportScene = z.infer<typeof ReportSceneSchema>

export const BrainReportSchema = z.object({
  v: z.literal(1),
  by: z.enum(['claude', 'heuristic', 'template']),
  model: z.string().optional(),
  startedAt: z.string(),
  finishedAt: z.string(),
  durationSec: z.number(),
  costUsd: z.number(),
  /** tóm tắt 1–3 câu của bộ não */
  summary: z.string(),
  scenes: z.array(ReportSceneSchema),
  scriptLint: z.array(LintSchema),
  ignored: z.array(IgnoredFileSchema),
  qa: z.array(QaProblemSchema),
  warnings: z.array(z.string()),
  timings: z.record(z.string(), z.number()),
})
export type BrainReport = z.infer<typeof BrainReportSchema>
