/**
 * SEEDANCE QUA SEEVIO (seevio.ai, 0.9) — cùng model Seedance nhưng gọi API của Seevio, tính theo credit:
 *  1. POST {base}/v1/videos/generations — { model: seedance-2-5-flash…, input: { prompt, duration, resolution,
 *     generation_type: text-to-video, aspect_ratio, generate_audio:false, watermark:false } } → { taskId, credits };
 *  2. hỏi GET {base}/v1/tasks/{taskId} mỗi 10 giây (tài liệu khuyên 10–20 s; 429 → chờ Retry-After) —
 *     queued / generating / completed / failed;
 *  3. xong → TẢI NGAY data.results[0] (link có hạn) về thư mục footage AI của dự án.
 * Seevio chỉ nhận ảnh tham chiếu qua URL HTTPS công khai → app gửi chỉ mô tả (không đẩy ảnh lên mạng).
 * Không có lệnh huỷ task: huỷ giữa chừng chỉ dừng chờ (credit đã giữ có thể vẫn bị trừ).
 * Cùng mô tả + model + tỉ lệ + số giây → dùng lại file đã tạo (cùng tên file với đường BytePlus).
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { normalizeVi } from '@shared/text-vi'
import { SEEVIO_BASE_URL, seedanceDuration, seedanceModel, seedanceRatio, seedanceResolution, seevioModelId, seevioUsd } from '@shared/seedance'
import { seedanceBody, SeedanceError, type SeedanceConfig, type SeedanceDeps } from './seedance'
import { trimSlash, type FootageClient, type GeneratedFootage } from './types'

export interface SeevioConfig extends SeedanceConfig {
  usdPerCredit?: number
}

interface SeevioTask {
  id?: string
  status?: 'queued' | 'generating' | 'completed' | 'failed'
  billing_status?: string
  credits?: number
  failed_reason?: string | null
  data?: { results?: string[]; video_expires_at?: string | null }
}

class RetryLater extends Error {
  constructor(readonly ms: number) {
    super('rate_limited')
  }
}

/** Dịch lỗi Seevio → tiếng Việt (hàm thuần). Thân lỗi: { error: { code, message } } */
export function seevioError(status: number, body: unknown): SeedanceError {
  const err = body && typeof body === 'object' && 'error' in body ? (body as { error?: { code?: string; message?: string; required?: number; available?: number } }).error : null
  const code = err?.code ?? (status ? String(status) : 'unknown')
  const msg = (err?.message ?? (typeof body === 'string' ? body : '')).slice(0, 200)
  if (status === 401 || code === 'invalid_api_key') return new SeedanceError('Seevio: khoá API sai hoặc đã bị tắt — tạo khoá mới ở seevio.ai → API Keys rồi dán lại ở Cài đặt → Nguồn media', code)
  if (status === 402 || code === 'insufficient_credits') {
    const need = typeof err?.required === 'number' && typeof err?.available === 'number' ? ` (cần ${err.required}, còn ${err.available} credit)` : ''
    return new SeedanceError(`Seevio: không đủ credit${need} — mua thêm ở seevio.ai → Credit Center, hoặc giảm số cảnh / độ phân giải`, code)
  }
  if (status === 403 || code === 'forbidden') return new SeedanceError(`Seevio từ chối (tài khoản bị giới hạn)${msg ? `: ${msg}` : ''}`, code)
  if (status === 429 || code === 'rate_limited') return new SeedanceError('Seevio: gửi quá nhiều yêu cầu — thử lại sau 1 phút', code)
  if (status === 400 || code === 'invalid_request') return new SeedanceError(`Seevio không nhận tham số${msg ? `: ${msg}` : ''}`, code)
  return new SeedanceError(`Seevio lỗi ${status || ''} ${code}${msg ? `: ${msg}` : ''}`.replace(/\s+/g, ' ').trim(), code)
}

/** lý do thất bại của task (failed_reason) → câu dễ hiểu */
export function seevioFailed(reason: string | null | undefined, billing?: string): SeedanceError {
  const r = reason || 'không rõ'
  const refund = billing === 'refunded' ? ' (đã hoàn credit)' : billing === 'refund_failed' ? ' (hoàn credit lỗi — xem API Logs trên seevio.ai)' : ''
  if (/sensitive|moderation|policy|safety|nsfw|risk/i.test(r)) return new SeedanceError(`Seevio từ chối nội dung mô tả${refund} — đổi mô tả cảnh rồi dựng lại`, r)
  if (/timeout|timed/i.test(r)) return new SeedanceError(`Seevio: tạo video quá thời gian${refund} — dựng lại sau`, r)
  return new SeedanceError(`Seevio tạo video thất bại (${r})${refund}`, r)
}

/** thân yêu cầu tạo video (hàm thuần — test kiểm tra đúng tên trường của Seevio) */
export function seevioBody(cfg: SeedanceConfig, req: Parameters<FootageClient['generate']>[0]): Record<string, unknown> {
  const prompt = String((seedanceBody(cfg, req, null).content as { text: string }[])[0].text)
  return {
    model: seevioModelId(cfg.model),
    input: {
      prompt: prompt.slice(0, 10_000),
      generation_type: 'text-to-video',
      duration: seedanceDuration(cfg.model, req.durationSec),
      resolution: seedanceResolution(cfg.model, cfg.resolution),
      aspect_ratio: seedanceRatio(req.aspect),
      generate_audio: false,
      watermark: false,
      output_format: 'mp4',
    },
  }
}

const slug = (s: string): string => normalizeVi(s).replace(/\s+/g, '-').slice(0, 32) || 'canh'

export function seevioFootage(cfg: SeevioConfig, apiKey: string | null, deps: SeedanceDeps = {}): FootageClient {
  const base = trimSlash(cfg.baseUrl || SEEVIO_BASE_URL)
  const f = deps.fetchImpl ?? fetch
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = deps.now ?? Date.now
  const pollMs = deps.pollMs ?? 10_000
  const timeoutMs = deps.timeoutMs ?? 10 * 60_000
  const label = seedanceModel(cfg.model).label
  let used = 0

  const call = async (method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal): Promise<unknown> => {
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
    if (res.status === 429 && method === 'GET') throw new RetryLater(Math.max(1, Number(res.headers.get('retry-after')) || 5) * 1000)
    if (!res.ok) throw seevioError(res.status, json)
    return json
  }

  const runTask = async (req: Parameters<FootageClient['generate']>[0], signal?: AbortSignal): Promise<{ url: string; credits: number }> => {
    const created = (await call('POST', '/v1/videos/generations', seevioBody(cfg, req), signal)) as { taskId?: string; credits?: number }
    if (!created?.taskId) throw new SeedanceError('Seevio không trả mã task', 'no-task-id')
    deps.log?.(`[seevio] task ${created.taskId} — giữ ${created.credits ?? '?'} credit`)
    const id = encodeURIComponent(created.taskId)
    const deadline = now() + timeoutMs
    for (;;) {
      if (signal?.aborted) throw new Error('Đã huỷ')
      let t: SeevioTask
      try {
        t = (await call('GET', `/v1/tasks/${id}`, undefined, signal)) as SeevioTask
      } catch (e) {
        if (!(e instanceof RetryLater)) throw e
        await sleep(e.ms)
        continue
      }
      if (t.status === 'completed') {
        const url = t.data?.results?.[0]
        if (!url) throw new SeedanceError('Seevio báo xong nhưng không có link video', 'no-video-url')
        return { url, credits: t.credits ?? created.credits ?? 0 }
      }
      if (t.status === 'failed') throw seevioFailed(t.failed_reason, t.billing_status)
      if (now() > deadline) throw new SeedanceError(`Seevio: quá ${Math.round(timeoutMs / 60_000)} phút chưa xong — bỏ cảnh này (xem «My Creations» trên seevio.ai)`, 'timeout')
      await sleep(pollMs)
    }
  }

  return {
    id: `seedance:seevio-${seevioModelId(cfg.model)}`,
    source: 'ai-video',
    supports: (k) => k === 'video' || k === 'any',
    async generate(req, signal) {
      if (!apiKey) throw new SeedanceError('Chưa nhập khoá Seevio ở Cài đặt → Nguồn media', 'no-key')
      const body = seevioBody(cfg, req)
      const inp = body.input as { prompt: string; duration: number; resolution: string; aspect_ratio: string }
      // cùng khoá file với đường BytePlus (không có ảnh khung đầu) → đổi nhà cung cấp vẫn dùng lại được clip cũ
      const key = createHash('sha1').update([cfg.model, inp.resolution, inp.aspect_ratio, inp.duration, inp.prompt, '', req.variant].join('|')).digest('hex').slice(0, 14)
      const out = join(req.outDir, `seedance_${slug(req.prompt)}_${key}.mp4`)
      const done: GeneratedFootage = { path: out, kind: 'video', provider: `seedance:${label} (Seevio)`, prompt: inp.prompt, sourceUrl: 'https://seevio.ai' }
      if (existsSync(out)) return done
      if (used >= cfg.maxPerRun) return null
      used++
      const got = await runTask(req, signal)
      await mkdir(req.outDir, { recursive: true })
      // link CDN có hạn — KHÔNG gửi kèm khoá API
      const vid = await f(got.url, { signal: signal ?? null })
      if (!vid.ok) throw new SeedanceError(`Seevio: tải video về lỗi ${vid.status} (link có hạn — xem «My Creations» trên seevio.ai)`, `download-${vid.status}`)
      await writeFile(out, Buffer.from(await vid.arrayBuffer()))
      const usd = seevioUsd(got.credits, cfg.usdPerCredit)
      return { ...done, usage: { ...(got.credits ? { credits: got.credits } : {}), ...(usd != null ? { usd } : {}) } }
    },
  }
}

/** Kiểm tra khoá gần như miễn phí: hỏi một task không tồn tại — 404 = khoá được chấp nhận, 401 = sai */
export async function checkSeevioKey(apiKey: string, o: { baseUrl?: string; fetchImpl?: typeof fetch; model: string }): Promise<{ state: 'ok' | 'warn' | 'error'; message: string }> {
  const base = trimSlash(o.baseUrl || SEEVIO_BASE_URL)
  try {
    const res = await (o.fetchImpl ?? fetch)(`${base}/v1/tasks/nsv-health-check`, { headers: { Authorization: `Bearer ${apiKey}`, accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
    const text = await res.text()
    let json: unknown = text
    try {
      json = JSON.parse(text)
    } catch {
      // thô
    }
    if (res.status === 401) return { state: 'error', message: seevioError(401, json).message }
    if (res.status === 403) return { state: 'warn', message: seevioError(403, json).message }
    if (res.status >= 500) return { state: 'warn', message: `Máy chủ Seevio đang lỗi (${res.status}) — thử lại sau` }
    return { state: 'ok', message: `Seevio OK — khoá được chấp nhận, model ${seedanceModel(o.model).label} (${seevioModelId(o.model)}). Lần tạo đầu tiên mới biết còn đủ credit không` }
  } catch (e) {
    return { state: 'error', message: `Không kết nối được Seevio (${(e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 120)})` }
  }
}
