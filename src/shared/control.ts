/**
 * ĐIỀU KHIỂN TỪ XA — hợp đồng giữa máy chủ điều khiển trong main (127.0.0.1, có token) và cầu MCP (src/mcp)
 * để Claude Desktop / Claude Code ra lệnh: quét source → dựng video theo mẫu → xuất MP4, không cần người bấm.
 *
 * Chỉ zod + src/shared — cầu MCP bundle file này vào out/mcp/nsv-mcp.cjs.
 */
import { z } from 'zod'
import { MusicMoodSchema, type MusicMood } from './music-mood'
import { TemplateJobSchema, type JobState, type TemplateJob } from './templates/job'

export const CONTROL_METHODS = ['status', 'scanSource', 'listVoices', 'listMusic', 'createVideos', 'jobStatus', 'cancelJob', 'listJobs', 'openProject'] as const
export type ControlMethod = (typeof CONTROL_METHODS)[number]

export const RegionSchema = z.enum(['bac', 'trung', 'nam'])
export type Region = z.infer<typeof RegionSchema>

export const ControlParams = {
  status: z.object({}),
  scanSource: z.object({ folder: z.string(), sheet: z.boolean().default(true), withSpeech: z.boolean().default(false) }),
  listVoices: z.object({ search: z.string().optional(), region: RegionSchema.optional() }),
  listMusic: z.object({ mood: MusicMoodSchema.optional() }),
  createVideos: TemplateJobSchema,
  jobStatus: z.object({ jobId: z.string(), waitSec: z.number().min(0).max(50).default(0) }),
  cancelJob: z.object({ jobId: z.string() }),
  listJobs: z.object({ limit: z.number().int().min(1).max(50).default(10) }),
  openProject: z.object({ file: z.string() }),
} satisfies Record<ControlMethod, z.ZodType>

/** tham số sau khi parse (đã điền mặc định) — handler nhận kiểu này */
export type ControlParamsOf<M extends ControlMethod> = z.output<(typeof ControlParams)[M]>
/** tham số phía gọi (trường có mặc định được bỏ trống) */
export type ControlParamsInput<M extends ControlMethod> = z.input<(typeof ControlParams)[M]>

export interface ControlStatus {
  app: string
  version: string
  /** đã kết nối Claude (API key) để chấm đoạn hay / chọn cảm xúc */
  claude: boolean
  /** đã cài nhận lời nói (whisper.cpp) → dùng được thân «giọng của mẫu» (body.form "speech") */
  speech?: boolean
  tts: { engine: string; voice: string; ok: boolean; problem?: string }
  music: { tracks: number; byMood: Record<MusicMood, number>; online: boolean }
  /** «mẫu của tôi»: đặt job.capcut = {on:true, style:id}, template.id = kind, (0.17) template.params.form = form */
  capcutStyles?: { id: string; name: string; kind: string; form?: string }[]
  jobs: { running: number; queued: number }
  outDir: string
}

export interface SourceScan {
  folder: string
  /** speech: lời nói nghe được trong clip (withSpeech) — «giây–giây: lời» nối bằng « | » */
  files: { name: string; kind: 'video' | 'image' | 'audio'; durationSec?: number; width?: number; height?: number; speech?: string; /** (0.18) clip app chưa đo lần nào */ fresh?: true }[]
  totals: { video: number; image: number; audio: number; durationSec: number }
  /** contact sheet: vài khung mỗi clip ghép một ảnh — để Claude NHÌN footage; legend[i] = chú thích ô thứ i */
  sheet?: { mime: 'image/jpeg'; base64: string; legend: string[] }
  warnings: string[]
}

export interface VoiceInfo {
  engine: string
  id: string
  name: string
  region?: Region
  gender?: string
  accent?: string
  source: string
  previewUrl?: string
}

export interface MusicInfo {
  path: string
  title: string
  mood: MusicMood
  durationSec: number
  bpm: number
  license?: string
  source: string
}

export interface CreateResult {
  jobId: string
  estimateSec: number
  outDir: string
  warnings: string[]
}

export interface ControlHandlers {
  status(p: ControlParamsOf<'status'>): Promise<ControlStatus>
  scanSource(p: ControlParamsOf<'scanSource'>): Promise<SourceScan>
  listVoices(p: ControlParamsOf<'listVoices'>): Promise<VoiceInfo[]>
  listMusic(p: ControlParamsOf<'listMusic'>): Promise<MusicInfo[]>
  createVideos(p: TemplateJob): Promise<CreateResult>
  /** chờ tối đa p.waitSec giây cho tới khi job đổi trạng thái/xong rồi mới trả (long-poll) */
  jobStatus(p: ControlParamsOf<'jobStatus'>): Promise<JobState>
  cancelJob(p: ControlParamsOf<'cancelJob'>): Promise<{ ok: boolean }>
  listJobs(p: ControlParamsOf<'listJobs'>): Promise<JobState[]>
  openProject(p: ControlParamsOf<'openProject'>): Promise<{ ok: boolean }>
}

export type ControlResultOf<M extends ControlMethod> = Awaited<ReturnType<ControlHandlers[M]>>

export const isControlMethod = (m: unknown): m is ControlMethod => typeof m === 'string' && (CONTROL_METHODS as readonly string[]).includes(m)

// ───────── file control.json trong thư mục userData: cầu MCP đọc để biết cổng + token ─────────

export const CONTROL_FILE = 'control.json'

export const ControlFileSchema = z.object({
  port: z.number().int().min(1).max(65535),
  token: z.string().regex(/^[0-9a-f]{64}$/),
  pid: z.number().int(),
  version: z.string(),
  startedAt: z.number(),
})
export type ControlFile = z.infer<typeof ControlFileSchema>

/** body tối đa của POST /rpc */
export const CONTROL_MAX_BODY = 1024 * 1024

// ───────── báo lỗi tham số dễ đọc (tiếng Việt, kèm đường dẫn trường) ─────────

const viErrors = z.locales.vi().localeError

/** safeParse với thông báo lỗi tiếng Việt (không đổi cấu hình zod toàn cục) */
export function parseVi<S extends z.ZodType>(schema: S, input: unknown): z.ZodSafeParseResult<z.output<S>> {
  return schema.safeParse(input, { error: viErrors })
}

/** "Tham số không hợp lệ:\n• template.params.hook.text: Quá nhỏ…" */
export function formatIssues(error: z.ZodError, title = 'Tham số không hợp lệ'): string {
  const lines = error.issues.slice(0, 12).map((i) => `• ${i.path.length ? i.path.map(String).join('.') : '(gốc)'}: ${i.message}`)
  if (error.issues.length > 12) lines.push(`• … và ${error.issues.length - 12} lỗi khác`)
  return `${title}:\n${lines.join('\n')}`
}
