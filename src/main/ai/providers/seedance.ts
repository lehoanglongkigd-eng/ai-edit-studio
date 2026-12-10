/**
 * SEEDANCE (BytePlus ModelArk, 0.9) — tạo VIDEO AI cho cảnh thiếu hình, gọi thẳng API BytePlus (không qua Replicate):
 *  1. POST {base}/contents/generations/tasks — model, content [chữ + (tuỳ chọn) ảnh khung đầu dạng data URL],
 *     ratio theo dự án, resolution, duration (giây), generate_audio:false (app có nhạc & SFX riêng), watermark:false;
 *  2. hỏi trạng thái mỗi 5 giây (tối đa 8 phút) — queued / running / succeeded / failed / cancelled / expired;
 *  3. xong → TẢI NGAY (link content.video_url hết hạn sau 24 giờ) về thư mục footage AI của dự án.
 * Cùng mô tả + model + tỉ lệ + số giây → dùng lại file đã tạo (không tốn tiền lần 2, không tính vào giới hạn).
 * Ảnh khung đầu có người / bị từ chối vì mặt người thật → tự tạo lại chỉ từ mô tả.
 * Huỷ giữa chừng → gửi lệnh huỷ task (chỉ huỷ được khi còn xếp hàng). Mọi phụ thuộc mạng / đồng hồ tiêm vào (test không gọi mạng).
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { normalizeVi } from '@shared/text-vi'
import { SEEDANCE_BASE_URL, seedanceDuration, seedanceModel, seedanceRatio, seedanceResolution, seedanceUsd, type SeedanceResolution } from '@shared/seedance'
import { trimSlash, type FootageClient, type FootageRequest, type GeneratedFootage } from './types'

export interface SeedanceConfig {
  model: string
  resolution: SeedanceResolution
  maxPerRun: number
  pricePerMTokens?: number
  baseUrl?: string
}

export interface SeedanceDeps {
  fetchImpl?: typeof fetch
  sleep?(ms: number): Promise<void>
  now?(): number
  /** chu kỳ hỏi trạng thái (mặc định 5 giây) */
  pollMs?: number
  /** thời gian chờ tối đa mỗi clip (mặc định 8 phút) */
  timeoutMs?: number
  log?(message: string): void
}

interface TaskView {
  id: string
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'expired'
  content?: { video_url?: string; last_frame_url?: string }
  usage?: { completion_tokens?: number; total_tokens?: number }
  error?: { code?: string; message?: string } | null
}

/** Lỗi Seedance đã dịch sang tiếng Việt. `face`: bị từ chối vì ảnh tham chiếu có người → thử lại chỉ bằng chữ */
export class SeedanceError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly face = false,
  ) {
    super(message)
    this.name = 'SeedanceError'
  }
}

const FACE_RE = /face|person|people|human|portrait|PrivacyInformation|InputImageSensitive|real[\s_-]?person|likeness/i

/** Dịch mã lỗi BytePlus → câu tiếng Việt dễ hiểu (hàm thuần) */
export function seedanceError(status: number, body: unknown, model: string): SeedanceError {
  const err = (body && typeof body === 'object' && 'error' in body ? (body as { error?: { code?: string; message?: string } }).error : null) ?? null
  const code = err?.code ?? (status ? String(status) : 'unknown')
  const msg = (err?.message ?? (typeof body === 'string' ? body : '')).slice(0, 200)
  const all = `${code} ${msg}`
  if ((status === 401 || /Authentication|InvalidApiKey|Unauthorized/i.test(code)) && /format/i.test(msg))
    return new SeedanceError(
      'Seedance: khoá không đúng định dạng — cần «API Key» tạo trong ModelArk (console.byteplus.com → ModelArk → API Key Management), không phải Access Key ID / Secret Access Key của tài khoản',
      code,
    )
  if (status === 401 || /Authentication|InvalidApiKey|Unauthorized/i.test(code))
    return new SeedanceError('Seedance: khoá API sai hoặc đã bị thu hồi — dán lại khoá BytePlus ModelArk ở Cài đặt → Nguồn media', code)
  if (/Overdue|Balance|Arrears|Insufficient|PaymentRequired/i.test(all) || status === 402)
    return new SeedanceError('Seedance: tài khoản BytePlus chưa nạp tiền / hết tiền (cần số dư ≥ 30 USD hoặc mua gói) — nạp ở console.byteplus.com', code)
  if (/ModelNotOpen|NotActivated|ModelAccessDenied/i.test(all) || (status === 403 && !/Sensitive/i.test(all)))
    return new SeedanceError(`Seedance: model «${model}» chưa được kích hoạt trong ModelArk (Console → Model activation) hoặc khoá không có quyền`, code)
  if (/InputImage/i.test(code) || (/image/i.test(msg) && FACE_RE.test(all)))
    return new SeedanceError('Seedance từ chối ảnh khung đầu (có người / mặt người thật) — tạo lại chỉ từ mô tả', code, true)
  if (/Sensitive|Moderation|Policy|RiskControl/i.test(all))
    return new SeedanceError('Seedance từ chối nội dung mô tả (vi phạm chính sách nội dung) — đổi mô tả cảnh rồi dựng lại', code)
  if (status === 429 || /RateLimit|Quota|TooManyRequests|ServerOverloaded/i.test(all))
    return new SeedanceError('Seedance: vượt giới hạn tốc độ / hạn mức của tài khoản — thử lại sau ít phút', code)
  if (/InvalidParameter|BadRequest/i.test(code) || status === 400) return new SeedanceError(`Seedance không nhận tham số (${code}): ${msg || 'kiểm tra model / độ phân giải / số giây'}`, code)
  return new SeedanceError(`Seedance lỗi ${status || ''} ${code}${msg ? `: ${msg}` : ''}`.replace(/\s+/g, ' ').trim(), code)
}

const slug = (s: string): string => normalizeVi(s).replace(/\s+/g, '-').slice(0, 32) || 'canh'

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }

/** thân yêu cầu tạo video (hàm thuần — test kiểm tra đúng tên trường) */
export function seedanceBody(cfg: SeedanceConfig, req: FootageRequest, imageDataUrl: string | null): Record<string, unknown> {
  const text = [req.promptEn || req.prompt, req.stylePrompt, 'No on-screen text, no subtitles, no logos, no watermark.']
    .map((x) => (x ?? '').trim())
    .filter(Boolean)
    .join('. ')
    .replace(/\.\s*\./g, '.')
    .slice(0, 1500)
  return {
    model: cfg.model,
    content: [{ type: 'text', text }, ...(imageDataUrl ? [{ type: 'image_url', image_url: { url: imageDataUrl }, role: 'first_frame' }] : [])],
    ratio: seedanceRatio(req.aspect),
    resolution: seedanceResolution(cfg.model, cfg.resolution),
    duration: seedanceDuration(cfg.model, req.durationSec),
    generate_audio: false,
    watermark: false,
  }
}

export function seedanceFootage(cfg: SeedanceConfig, apiKey: string | null, deps: SeedanceDeps = {}): FootageClient {
  const base = trimSlash(cfg.baseUrl || SEEDANCE_BASE_URL)
  const f = deps.fetchImpl ?? fetch
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = deps.now ?? Date.now
  const pollMs = deps.pollMs ?? 5000
  const timeoutMs = deps.timeoutMs ?? 8 * 60_000
  const label = seedanceModel(cfg.model).label
  let used = 0

  const call = async (method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> => {
    const res = await f(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${apiKey ?? ''}`, 'Content-Type': 'application/json', accept: 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: signal ?? null,
    })
    const text = await res.text()
    let json: unknown = text
    try {
      json = text ? JSON.parse(text) : {}
    } catch {
      // giữ chuỗi thô cho thông báo lỗi
    }
    if (!res.ok) throw seedanceError(res.status, json, cfg.model)
    return json
  }

  /** tạo 1 clip — ném SeedanceError (face = true nếu bị từ chối vì ảnh có người) */
  const runTask = async (req: FootageRequest, image: string | null, signal?: AbortSignal): Promise<{ url: string; tokens: number }> => {
    const created = (await call('POST', '/contents/generations/tasks', seedanceBody(cfg, req, image), signal)) as { id?: string }
    if (!created?.id) throw new SeedanceError('Seedance không trả mã task', 'no-task-id')
    const id = encodeURIComponent(created.id)
    const deadline = now() + timeoutMs
    for (;;) {
      if (signal?.aborted) {
        // chỉ huỷ được khi còn xếp hàng; đang chạy thì BytePlus vẫn tính phí — bỏ qua lỗi
        await call('DELETE', `/contents/generations/tasks/${id}`).catch(() => undefined)
        throw new Error('Đã huỷ')
      }
      const t = (await call('GET', `/contents/generations/tasks/${id}`, undefined, signal)) as TaskView
      if (t.status === 'succeeded') {
        const url = t.content?.video_url
        if (!url) throw new SeedanceError('Seedance báo xong nhưng không có link video', 'no-video-url')
        return { url, tokens: t.usage?.total_tokens ?? t.usage?.completion_tokens ?? 0 }
      }
      if (t.status === 'failed') throw seedanceError(0, { error: t.error ?? { code: 'TaskFailed', message: '' } }, cfg.model)
      if (t.status === 'cancelled' || t.status === 'expired')
        throw new SeedanceError(`Seedance: task ${t.status === 'expired' ? 'hết hạn khi xếp hàng (máy chủ quá tải)' : 'đã bị huỷ'} — dựng lại sau`, t.status)
      if (now() > deadline) {
        await call('DELETE', `/contents/generations/tasks/${id}`).catch(() => undefined)
        throw new SeedanceError(`Seedance: quá ${Math.round(timeoutMs / 60_000)} phút chưa xong — bỏ cảnh này`, 'timeout')
      }
      await sleep(pollMs)
    }
  }

  return {
    id: `seedance:${cfg.model}`,
    source: 'ai-video',
    supports: (k) => k === 'video' || k === 'any',
    async generate(req, signal) {
      if (!apiKey) throw new SeedanceError('Chưa nhập khoá Seedance (BytePlus ModelArk) ở Cài đặt → Nguồn media', 'no-key')
      const ref = req.refImage && !req.refImage.hasPeople && existsSync(req.refImage.path) ? req.refImage.path : null
      const dur = seedanceDuration(cfg.model, req.durationSec)
      const res = seedanceResolution(cfg.model, cfg.resolution)
      const prompt = String((seedanceBody(cfg, req, null).content as { text: string }[])[0].text)
      const refHash = ref ? createHash('sha1').update(await readFile(ref)).digest('hex').slice(0, 10) : ''
      const key = createHash('sha1').update([cfg.model, res, seedanceRatio(req.aspect), dur, prompt, refHash, req.variant].join('|')).digest('hex').slice(0, 14)
      const out = join(req.outDir, `seedance_${slug(req.prompt)}_${key}.mp4`)
      const done: GeneratedFootage = { path: out, kind: 'video', provider: `seedance:${label}`, prompt, sourceUrl: 'https://console.byteplus.com/ark' }
      // dựng lại cùng mô tả → dùng lại file (không tốn tiền lần 2, không tính vào giới hạn)
      if (existsSync(out)) return done
      // giới hạn chi phí: số clip tối đa mỗi lần dựng
      if (used >= cfg.maxPerRun) return null
      used++
      let image: string | null = null
      if (ref) {
        const mime = MIME[extname(ref).toLowerCase()] ?? 'image/jpeg'
        image = `data:${mime};base64,${(await readFile(ref)).toString('base64')}`
      }
      let got: { url: string; tokens: number }
      try {
        got = await runTask(req, image, signal)
      } catch (e) {
        if (!(e instanceof SeedanceError && e.face && image)) throw e
        deps.log?.(`[seedance] ảnh khung đầu bị từ chối (${e.code}) → tạo lại chỉ từ mô tả`)
        got = await runTask(req, null, signal)
      }
      await mkdir(req.outDir, { recursive: true })
      // link ký sẵn (TOS) — KHÔNG gửi kèm khoá API
      const vid = await f(got.url, { signal: signal ?? null })
      if (!vid.ok) throw new SeedanceError(`Seedance: tải video về lỗi ${vid.status} (link hết hạn sau 24 giờ)`, `download-${vid.status}`)
      await writeFile(out, Buffer.from(await vid.arrayBuffer()))
      const usd = seedanceUsd(got.tokens, cfg.pricePerMTokens)
      return { ...done, usage: { ...(got.tokens ? { tokens: got.tokens } : {}), ...(usd != null ? { usd } : {}) } }
    },
  }
}

/**
 * Kiểm tra khoá gần như miễn phí: hỏi một task không tồn tại. 401 = khoá sai; 403 = khoá đúng nhưng chưa có quyền;
 * 404 / 400 (không có task) = khoá được chấp nhận. Không tạo video, không tốn tiền.
 */
export async function checkSeedanceKey(apiKey: string, o: { baseUrl?: string; fetchImpl?: typeof fetch; model: string }): Promise<{ state: 'ok' | 'warn' | 'error'; message: string }> {
  const base = trimSlash(o.baseUrl || SEEDANCE_BASE_URL)
  try {
    const res = await (o.fetchImpl ?? fetch)(`${base}/contents/generations/tasks/cgt-nsv-health-check`, {
      headers: { Authorization: `Bearer ${apiKey}`, accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    const text = await res.text()
    let json: unknown = text
    try {
      json = JSON.parse(text)
    } catch {
      // thô
    }
    const m = seedanceModel(o.model)
    if (res.status === 401) return { state: 'error', message: seedanceError(401, json, o.model).message }
    if (res.status === 403) return { state: 'warn', message: `${seedanceError(403, json, o.model).message}` }
    if (res.status >= 500) return { state: 'warn', message: `Máy chủ BytePlus đang lỗi (${res.status}) — thử lại sau` }
    return { state: 'ok', message: `Seedance OK — khoá được chấp nhận, model ${m.label}. Lần tạo đầu tiên mới biết tài khoản đã nạp tiền / kích hoạt model chưa` }
  } catch (e) {
    return { state: 'error', message: `Không kết nối được BytePlus (${(e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 120)})` }
  }
}
