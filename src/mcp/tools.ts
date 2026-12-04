/**
 * DANH MỤC CÔNG CỤ MCP của NSV Edit — tên, mô tả (cho Claude đọc), inputSchema sinh từ zod, cách trình bày kết quả.
 * Không import electron / src/main: file này được bundle vào out/mcp/nsv-mcp.cjs.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import { z } from 'zod'
import {
  ControlParams,
  type ControlMethod,
  type ControlResultOf,
  type ControlStatus,
  type CreateResult,
  type MusicInfo,
  type SourceScan,
  type VoiceInfo,
} from '../shared/control'
import { TemplateJobSchema, type JobState, type JobVariant } from '../shared/templates/job'
import { ELEVEN_DEFAULT_MODEL } from '../shared/tts-voices'

export interface TextContent {
  type: 'text'
  text: string
}
export interface ImageContent {
  type: 'image'
  data: string
  mimeType: string
}
export type ToolContent = TextContent | ImageContent

export interface ToolResult {
  content: ToolContent[]
  isError?: boolean
}

export interface ToolAnnotations {
  title?: string
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

type JsonObject = Record<string, unknown>

/** mô tả công cụ đúng dạng trả về ở tools/list */
export interface McpTool {
  name: string
  title: string
  description: string
  inputSchema: JsonObject & { type: 'object' }
  annotations: ToolAnnotations
}

export interface ToolDef<M extends ControlMethod = ControlMethod> {
  name: string
  title: string
  description: string
  method: M
  /** schema đối số của công cụ (thường = ControlParams[method]) */
  schema: z.ZodType
  annotations: ToolAnnotations
  /** mô tả từng trường (đường dẫn chấm) — gắn vào inputSchema */
  docs?: Record<string, string>
  /** đối số đã kiểm → params gửi app (mặc định gửi nguyên đối số) */
  toParams?(args: JsonObject): unknown
  format(result: ControlResultOf<M>): ToolContent[]
}

// ───────── tiện ích trình bày ─────────

const text = (t: string): TextContent => ({ type: 'text', text: t })
const json = (v: unknown): string => JSON.stringify(v, null, 2)
const pct = (p: number): string => `${Math.round(Math.max(0, Math.min(1, p || 0)) * 100)}%`
const iso = (ms?: number): string | undefined => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : undefined)

function clock(sec: number): string {
  const s = Math.max(0, Math.round(sec || 0))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const PREVIEW_MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' }
const PREVIEW_MAX_BYTES = 4 * 1024 * 1024
const MAX_PREVIEWS = 3

/** đọc ảnh xem trước (jpg/png, có thật, ≤ 4 MB) thành khối image cho Claude */
export function readPreviewImage(file: string | undefined): ImageContent | null {
  if (!file) return null
  const mimeType = PREVIEW_MIME[extname(file).toLowerCase()]
  if (!mimeType) return null
  try {
    if (!existsSync(file) || statSync(file).size > PREVIEW_MAX_BYTES) return null
    return { type: 'image', data: readFileSync(file).toString('base64'), mimeType }
  } catch {
    return null
  }
}

/** VoiceInfo → cấu hình dán thẳng vào template.params.hook.voice */
export function hookVoiceFor(v: VoiceInfo): JsonObject | undefined {
  const engine = v.engine.toLowerCase()
  if (engine === 'fpt' || engine.startsWith('fpt-')) return { type: 'fpt', voice: v.id, speed: 0 }
  if (engine === 'elevenlabs') return { type: 'elevenlabs', voiceId: v.id, model: ELEVEN_DEFAULT_MODEL, name: v.name }
  if (engine === 'system' || engine === 'system-tts') return { type: 'system', voice: v.id, rate: 1 }
  return undefined
}

function variantView(v: JobVariant): JsonObject {
  return {
    index: v.index,
    status: v.status,
    videoFile: v.videoFile,
    projectFile: v.projectFile,
    previewFile: v.previewFile,
    durationSec: v.durationSec,
    music: v.music ? `${v.music.title}${v.music.license ? ` (${v.music.license})` : ''}` : undefined,
    warnings: v.warnings?.length ? v.warnings : undefined,
    error: v.error,
  }
}

/** JobState gọn (bỏ bản sao tham số job) */
export function jobView(j: JobState): JsonObject {
  const end = j.finishedAt ?? Date.now()
  return {
    id: j.id,
    name: j.job?.name,
    status: j.status,
    progress: pct(j.progress),
    stage: j.stage,
    message: j.message,
    outDir: j.outDir,
    error: j.error,
    createdAt: iso(j.createdAt),
    finishedAt: iso(j.finishedAt),
    elapsedSec: j.startedAt ? Math.round((end - j.startedAt) / 1000) : undefined,
    costUsd: j.costUsd,
    variants: (j.variants ?? []).map(variantView),
  }
}

function jobSummary(j: JobState): string {
  const variants = j.variants ?? []
  switch (j.status) {
    case 'done': {
      const videos = variants.filter((v) => v.videoFile).map((v) => `• ${v.videoFile}`)
      const failed = variants.filter((v) => v.status === 'error')
      const lines = [`Job ${j.id} ĐÃ XONG — ${videos.length} video MP4:`, ...(videos.length ? videos : ['(không có MP4 — có thể đã tắt export; file dự án ở dưới)'])]
      if (failed.length) lines.push(`${failed.length} video lỗi: ${failed.map((v) => `#${v.index + 1} ${v.error ?? ''}`.trim()).join('; ')}`)
      return lines.join('\n')
    }
    case 'error':
      return `Job ${j.id} LỖI: ${j.error ?? j.message ?? 'không rõ'}`
    case 'cancelled':
      return `Job ${j.id} đã huỷ.`
    default:
      return `Job ${j.id} ${j.status === 'queued' ? 'đang chờ' : 'đang chạy'} ${pct(j.progress)} — ${[j.stage, j.message].filter(Boolean).join(': ')}\nGọi lại nsv_job_status { "jobId": "${j.id}", "waitSec": 45 } tới khi xong.`
  }
}

/** gắn description cho trường theo đường dẫn chấm (đi qua cả các nhánh oneOf/anyOf) */
function annotate(schema: JsonObject, docs: Record<string, string>): void {
  const find = (node: JsonObject, keys: string[]): JsonObject[] => {
    if (!keys.length) return [node]
    const branches = [node, ...((node.oneOf as JsonObject[]) ?? []), ...((node.anyOf as JsonObject[]) ?? [])]
    return branches.flatMap((b) => {
      const child = (b.properties as Record<string, JsonObject> | undefined)?.[keys[0]]
      return child ? find(child, keys.slice(1)) : []
    })
  }
  for (const [path, desc] of Object.entries(docs)) for (const node of find(schema, path.split('.'))) node.description ??= desc
}

/** bỏ cận ±MAX_SAFE_INTEGER zod tự thêm cho số nguyên (rác với Claude) */
function tidy(node: unknown): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) return node.forEach(tidy)
  const o = node as JsonObject
  if (o.minimum === Number.MIN_SAFE_INTEGER) delete o.minimum
  if (o.maximum === Number.MAX_SAFE_INTEGER) delete o.maximum
  Object.values(o).forEach(tidy)
}

/** zod → JSON Schema (phía input) dạng object thuần cho MCP */
export function toInputSchema(schema: z.ZodType, docs: Record<string, string> = {}): JsonObject & { type: 'object' } {
  const js = z.toJSONSchema(schema, { io: 'input' }) as JsonObject
  delete js.$schema
  tidy(js)
  annotate(js, docs)
  if (js.type !== 'object') throw new Error('inputSchema của công cụ MCP phải là object')
  return { ...js, type: 'object' }
}

// ───────── danh mục ─────────

const tool = <M extends ControlMethod>(t: ToolDef<M>): ToolDef => t as unknown as ToolDef

const MOOD_DOC = 'dramatic (kịch tích, tin nóng) | news (bản tin, nghiêm túc) | happy (vui, khuyến mãi) | review (giới thiệu sản phẩm) | daily (vlog đời thường) | calm (nhẹ, kể chuyện) | epic (hùng tráng, ra mắt)'

/** schema đối số nsv_create_videos: bỏ `v` và `origin` (cầu nối tự đặt origin = 'mcp') */
const CreateArgsSchema = TemplateJobSchema.omit({ v: true, origin: true })

export const TOOLS: ToolDef[] = [
  tool({
    name: 'nsv_status',
    title: 'Tình trạng NSV Edit',
    method: 'status',
    schema: ControlParams.status,
    annotations: { readOnlyHint: true, openWorldHint: false },
    description:
      'Gọi ĐẦU TIÊN. Tình trạng NSV Edit: phiên bản, đã nối Claude chưa, giọng AI đang dùng (tts.ok = false kèm problem → video sẽ thiếu tiếng đọc: ' +
      'báo người dùng sửa ở Cài đặt AI hoặc chọn giọng khác qua nsv_list_voices), số bài nhạc theo mood, job đang chạy/chờ, thư mục xuất MP4 mặc định. ' +
      'App chưa mở thì cầu nối tự mở nền (nếu đã cài từ trong app).',
    format: (s: ControlStatus) => {
      const head = [
        `${s.app} ${s.version} — Claude: ${s.claude ? 'đã kết nối' : 'chưa kết nối'}`,
        s.tts.ok ? `Giọng AI: ${s.tts.engine} · ${s.tts.voice} (sẵn sàng)` : `GIỌNG AI CHƯA DÙNG ĐƯỢC (${s.tts.engine} · ${s.tts.voice}): ${s.tts.problem ?? 'không rõ'}`,
        `Nhạc: ${s.music.tracks} bài${s.music.online ? ', có tìm online' : ''} · Job: ${s.jobs.running} đang chạy, ${s.jobs.queued} chờ · Xuất vào: ${s.outDir}`,
      ]
      return [text(`${head.join('\n')}\n\n${json(s)}`)]
    },
  }),
  tool({
    name: 'nsv_scan_source',
    title: 'Quét thư mục source',
    method: 'scanSource',
    schema: ControlParams.scanSource,
    annotations: { readOnlyHint: true, openWorldHint: false },
    docs: { folder: 'Đường dẫn tuyệt đối tới thư mục footage thô người dùng vừa đưa', sheet: 'Kèm ảnh contact sheet để xem footage (mặc định true)' },
    description:
      'Quét thư mục source (video/ảnh/audio) người dùng vừa đưa: danh sách file, thời lượng, độ phân giải, tổng hợp, cảnh báo (file hỏng, quá ít footage…). ' +
      'sheet = true (mặc định) trả kèm ẢNH contact sheet — mỗi ô là một khung hình, legend cho biết ô nào thuộc file nào. ' +
      'HÃY XEM KỸ ẢNH để viết hook, chữ và CTA đúng nội dung thật của footage (bối cảnh, sản phẩm, người, hành động); không bịa chi tiết không thấy. ' +
      'Gọi trước nsv_create_videos cho mỗi thư mục mới.',
    format: (r: SourceScan) => {
      const { sheet, files, ...rest } = r
      const t = r.totals
      const head = `Thư mục ${r.folder}: ${t.video} video (${clock(t.durationSec)}), ${t.image} ảnh, ${t.audio} audio.${r.warnings.length ? ` Cảnh báo: ${r.warnings.join(' · ')}` : ''}`
      const shown = files.slice(0, 200)
      const body = { ...rest, files: shown, ...(files.length > shown.length ? { filesOmitted: files.length - shown.length } : {}), ...(sheet ? { sheetLegend: sheet.legend } : {}) }
      const out: ToolContent[] = [text(`${head}${sheet ? '\nẢnh contact sheet đính kèm (xem legend để biết ô nào thuộc file nào).' : ''}\n\n${json(body)}`)]
      if (sheet?.base64) out.push({ type: 'image', data: sheet.base64, mimeType: sheet.mime || 'image/jpeg' })
      return out
    },
  }),
  tool({
    name: 'nsv_list_voices',
    title: 'Danh sách giọng AI',
    method: 'listVoices',
    schema: ControlParams.listVoices,
    annotations: { readOnlyHint: true, openWorldHint: false },
    docs: { search: 'Lọc theo tên giọng', region: 'Vùng miền: bac | trung | nam' },
    description:
      'Các giọng AI đọc tiếng Việt dùng được trên máy này (engine, id, tên, vùng miền bac/trung/nam, giới tính). Lọc theo search hoặc region. ' +
      'Mỗi giọng kèm hookVoice — dán NGUYÊN object đó vào template.params.hook.voice của nsv_create_videos để dùng giọng này. ' +
      'Không cần gọi nếu dùng giọng mặc định trong Cài đặt (bỏ trống hook.voice). Tin tức/thời sự thường hợp giọng miền Bắc rõ ràng.',
    format: (list: VoiceInfo[]) => [text(`${list.length} giọng:\n${json(list.map((v) => ({ ...v, hookVoice: hookVoiceFor(v) })))}`)],
  }),
  tool({
    name: 'nsv_list_music',
    title: 'Kho nhạc theo mood',
    method: 'listMusic',
    schema: ControlParams.listMusic,
    annotations: { readOnlyHint: true, openWorldHint: false },
    docs: { mood: MOOD_DOC },
    description:
      `Kho nhạc của app (đã gắn mood), lọc theo mood: ${MOOD_DOC}. Trả đường dẫn, tên bài, thời lượng, BPM, giấy phép. ` +
      'Thường KHÔNG cần: nsv_create_videos tự chọn bài theo mood. Chỉ dùng khi người dùng muốn một bài cụ thể — truyền path vào template.params.musicPath. ' +
      'Bài license "by-sa" app không tự chọn (ghép vào video thì cả video phải chia sẻ theo CC BY-SA) — đừng truyền vào musicPath trừ khi người dùng đã biết và đồng ý.',
    format: (list: MusicInfo[]) => [text(`${list.length} bài:\n${json(list)}`)],
  }),
  tool({
    name: 'nsv_create_videos',
    title: 'Dựng video theo mẫu Thời sự',
    method: 'createVideos',
    schema: CreateArgsSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    toParams: (args) => ({ ...args, origin: 'mcp' }),
    docs: {
      name: 'Tên job / tiền tố tên file',
      sourceFolders: 'Thư mục footage (đường dẫn tuyệt đối)',
      count: 'Số video KHÁC NHAU dựng từ cùng source (cùng lời, khác cảnh)',
      aspect: '9:16 dọc (mặc định, TikTok/Reels/Shorts) hoặc 16:9 ngang',
      styleId: 'Phong cách dựng trong app (bỏ trống = mặc định)',
      brandId: 'Bộ nhận diện thương hiệu trong app (bỏ trống = không gắn)',
      seed: 'Cùng seed + cùng source → dựng lại y hệt',
      useClaude: 'App dùng Claude để chấm đoạn hay / chọn cảm xúc (khi đã kết nối)',
      'export.dir': 'Thư mục xuất MP4 (bỏ trống = mặc định của app)',
      'template.params.hook.text': 'Câu mở đầu do giọng AI đọc — ngắn, giật, tiếng Việt',
      'template.params.hook.voice': 'Bỏ trống = giọng trong Cài đặt; hoặc dán hookVoice từ nsv_list_voices',
      'template.params.durationSec': 'Tổng độ dài mỗi clip (giây). Bắt buộc khi body.form = music',
      'template.params.body': "{form:'music'} chỉ nhạc | {form:'voice', narration} giọng AI đọc tiếp",
      'template.params.mood': MOOD_DOC,
      'template.params.musicPath': 'Bài nhạc cụ thể (path từ nsv_list_music); bỏ trống = tự chọn theo mood',
      'template.params.texts': 'Chữ rải đều trong thân, mỗi dòng hiện đúng một lần',
      'template.params.cta': 'Câu chốt cuối: chữ mạnh + SFX',
    },
    description:
      'Dựng video theo mẫu «Thời sự» (template.id = "news") từ thư mục source rồi TỰ XUẤT MP4. Trả jobId ngay; theo dõi bằng nsv_job_status. template.params:\n' +
      '• hook.text: câu mở đầu giọng AI đọc (có tít chạy theo chữ) — 1–2 câu giật, ≤ 25 từ. hook.emotion: auto|news|serious|dramatic|urgent|excited|warm|neutral.\n' +
      "• body: {form:'music'} = sau hook chỉ còn nhạc, BẮT BUỘC durationSec (8–300); {form:'voice', narration:'…'} = giọng AI đọc tiếp lời thân (durationSec thành trần).\n" +
      '• mood nhạc: dramatic|news|happy|review|daily|calm|epic (mặc định dramatic).\n' +
      '• texts: {on:true, lines:[…]} — dòng chữ ngắn rải đều trong thân, mỗi dòng hiện đúng một lần.\n' +
      "• cta: {on:true, text:'…' (≤ 80 ký tự), sfx: cine-hit|hit|boom|bass-drop|punch} — câu chốt cuối + SFX.\n" +
      'count = số video khác nhau (cùng lời, khác cảnh); muốn lời khác nhau thì gọi nhiều lần. aspect mặc định 9:16. MP4 tự xuất (export.quality draft|standard|high).\n' +
      'VD: {"sourceFolders":["/Users/a/Footage"],"count":3,"template":{"id":"news","params":{"hook":{"text":"Nóng: …"},"body":{"form":"music"},"durationSec":30,"mood":"dramatic","texts":{"on":true,"lines":["…"]},"cta":{"on":true,"text":"Theo dõi ngay!"}}}}',
    format: (r: CreateResult) => [
      text(
        [
          `Đã nhận job ${r.jobId} — ước tính ~${Math.max(1, Math.round(r.estimateSec))} giây. MP4 sẽ nằm trong: ${r.outDir}`,
          ...(r.warnings.length ? [`Cảnh báo: ${r.warnings.join(' · ')}`] : []),
          `Tiếp theo: gọi nsv_job_status { "jobId": "${r.jobId}", "waitSec": 45 } lặp lại tới khi status = done.`,
          '',
          json(r),
        ].join('\n'),
      ),
    ],
  }),
  tool({
    name: 'nsv_job_status',
    title: 'Tiến độ job dựng',
    method: 'jobStatus',
    schema: ControlParams.jobStatus,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    docs: { jobId: 'jobId do nsv_create_videos trả về', waitSec: 'Chờ tối đa bấy nhiêu giây tới khi job xong (0–50); đang chờ thì dùng 45' },
    description:
      'Tiến độ một job dựng (status queued|running|done|error|cancelled, %, bước đang làm). waitSec (0–50): app giữ yêu cầu tới khi job xong hoặc hết giờ — ' +
      'dùng 45 khi đang chờ để khỏi gọi dồn. Lặp lại tới khi status là done/error/cancelled. ' +
      'Khi xong: liệt kê đường dẫn MP4 từng video (videoFile), file dự án (projectFile) và kèm tối đa 3 ảnh xem trước để bạn kiểm tra nhanh trước khi báo người dùng. ' +
      'Báo người dùng đúng các đường dẫn MP4 cùng cảnh báo (nếu có).',
    format: (j: JobState) => {
      const out: ToolContent[] = [text(`${jobSummary(j)}\n\n${json(jobView(j))}`)]
      if (j.status === 'done') {
        for (const v of j.variants ?? []) {
          if (out.length > MAX_PREVIEWS) break
          const img = readPreviewImage(v.previewFile)
          if (img) out.push(img)
        }
      }
      return out
    },
  }),
  tool({
    name: 'nsv_cancel_job',
    title: 'Huỷ job',
    method: 'cancelJob',
    schema: ControlParams.cancelJob,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description: 'Huỷ một job đang chờ hoặc đang dựng (khi người dùng đổi ý / nhập sai). Video đã xuất xong trước đó vẫn giữ nguyên.',
    format: (r: { ok: boolean }) => [text(r.ok ? 'Đã huỷ job.' : 'Không huỷ được — job không tồn tại hoặc đã kết thúc.')],
  }),
  tool({
    name: 'nsv_list_jobs',
    title: 'Các job gần đây',
    method: 'listJobs',
    schema: ControlParams.listJobs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    docs: { limit: 'Số job tối đa (1–50, mặc định 10)' },
    description: 'Các job dựng gần nhất (mới trước): trạng thái, tiến độ, file MP4 đã xuất. Dùng khi người dùng hỏi lại lần dựng trước hoặc khi mất jobId.',
    format: (list: JobState[]) => [text(list.length ? `${list.length} job:\n${json(list.map(jobView))}` : 'Chưa có job nào.')],
  }),
  tool({
    name: 'nsv_open_project',
    title: 'Mở dự án trong app',
    method: 'openProject',
    schema: ControlParams.openProject,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    docs: { file: 'projectFile từ nsv_job_status (đường dẫn tuyệt đối)' },
    description:
      'Mở một file dự án (projectFile trong nsv_job_status) trong cửa sổ NSV Edit để người dùng chỉnh tay trên timeline hoặc «Sửa bằng lời». Chỉ gọi khi người dùng muốn xem/chỉnh trong app.',
    format: (r: { ok: boolean }) => [text(r.ok ? 'Đã mở dự án trong NSV Edit.' : 'Không mở được dự án.')],
  }),
]

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]))
export const findTool = (name: unknown): ToolDef | undefined => (typeof name === 'string' ? BY_NAME.get(name) : undefined)

let listCache: McpTool[] | null = null
/** tools/list (tính một lần) */
export function toolList(): McpTool[] {
  listCache ??= TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: toInputSchema(t.schema, t.docs), annotations: t.annotations }))
  return listCache
}

/** hướng dẫn gửi kèm initialize — Claude đọc một lần khi kết nối */
export const SERVER_INSTRUCTIONS = [
  'NSV Edit là app dựng video tự động trên máy người dùng. Khi được nhờ «edit/dựng N clip (kiểu thời sự…) từ thư mục X»:',
  '1. nsv_status — kiểm tra app, giọng AI (tts.ok), kho nhạc. Giọng lỗi → báo người dùng.',
  '2. nsv_scan_source với thư mục đó — đọc danh sách file và XEM ảnh contact sheet để hiểu footage.',
  '3. Tự viết nội dung tiếng Việt khớp footage: hook mở đầu thật giật (1–2 câu), vài dòng chữ ngắn, câu CTA chốt. Không bịa chi tiết không có.',
  '4. nsv_create_videos (template news) với count = số clip người dùng muốn; muốn mỗi clip một lời khác thì gọi nhiều job.',
  '5. nsv_job_status với waitSec 45, lặp lại tới khi done/error — không cần hỏi lại người dùng giữa chừng.',
  '6. Báo đường dẫn từng file MP4 (+ cảnh báo). Người dùng muốn chỉnh tay → nsv_open_project.',
  'Mọi đường dẫn là đường dẫn tuyệt đối trên máy người dùng.',
].join('\n')
