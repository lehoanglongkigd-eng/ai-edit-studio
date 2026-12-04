/**
 * GIỌNG VIỆT ĐÁM MÂY: Vbee AIVoice & Viettel AI TTS.
 *  Vbee (header Bearer token + App-Id), POST https://api.vbee.vn/v1/tts:
 *   - Batch  {mode:'async', text ≤ 100.000 ký tự, voiceCode, speed, clientPause, emphasisIntensity, webhookUrl} → requestId,
 *            rồi hỏi GET /v1/tts/requests/{id} tới khi COMPLETED → tải audioLink (link sống 3 phút). Đọc được MỌI giọng Vbee.
 *   - Realtime {mode:'sync', text ≤ 300 ký tự} → byte MP3 ngay; chỉ 5 giọng (VBEE_REALTIME). Dùng khi câu ngắn + nhịp tự nhiên,
 *            hoặc dự phòng khi Batch bị từ chối (chia câu ≤ 300 ký tự rồi nối).
 *  Viettel: POST https://viettelai.vn/tts/speech_synthesis {text, voice, speed 0.8..1.2, tts_return_option:3, token, without_filter}
 * Văn bản dài → chia theo câu / dấu phẩy / từ rồi nối các đoạn MP3 bằng ffmpeg. Hai dịch vụ không trả mốc từng chữ → có whisper thì
 * nghe lại file lấy mốc thật (tts-align.ts). Cảm xúc → đổi nhẹ tốc độ đọc (hào hứng / gấp gáp nhanh hơn, kịch tích chậm lại).
 */
import { rm, writeFile } from 'node:fs/promises'
import { runFfmpegCapture, type FfmpegBins } from '../../media/ffmpeg'
import { VBEE_PACES, VBEE_REALTIME, vbeeSpeed, viettelSpeed, type VbeePace } from '@shared/tts-voices'
import type { AsrWord } from '../align'
import type { TtsClient, TtsOptions } from './types'

export const VBEE_URL = 'https://api.vbee.vn/v1/tts'
export const VBEE_REQ_URL = (id: string): string => `${VBEE_URL}/requests/${encodeURIComponent(id)}`
/**
 * Batch bắt buộc có webhookUrl nhưng app trên máy không có máy chủ nhận → dùng tên miền dành riêng «.invalid» (RFC 2606, không bao giờ
 * phân giải được: Vbee không gửi được kết quả đi đâu cả) rồi tự hỏi trạng thái.
 */
export const VBEE_WEBHOOK = 'https://nsv-edit.invalid/vbee-callback'
/** Batch tối đa 100.000 ký tự / lần — chia ở 20.000 cho chắc */
export const VBEE_BATCH_MAX_CHARS = 20_000
export const VIETTEL_URL = 'https://viettelai.vn/tts/speech_synthesis'
/** API realtime của Vbee nhận tối đa 300 ký tự / lần */
export const VBEE_MAX_CHARS = 300
/** Viettel không ghi giới hạn — chia vừa phải cho chắc */
export const VIETTEL_MAX_CHARS = 2000

export interface VnTtsDeps {
  fetchImpl?: typeof fetch
  /** nối các đoạn MP3 (mặc định ffmpeg concat) — để test */
  join?: (files: string[], out: string, signal?: AbortSignal) => Promise<void>
  /** chờ giữa các lần thử lại / hỏi trạng thái — để test */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** lấy mốc từng chữ của file vừa tạo (whisper nghe lại) — không có thì để trình gọi chia đều */
  align?: (path: string, text: string, signal?: AbortSignal) => Promise<AsrWord[] | undefined>
  /** nhật ký từng bước (không chứa token) — mặc định ra log của app */
  log?: (message: string) => void
}

/** Chia văn bản thành các đoạn ≤ max ký tự: ưu tiên ranh giới câu, rồi dấu phẩy / chấm phẩy, cuối cùng theo từ */
export function chunkText(text: string, max: number): string[] {
  const t = text.normalize('NFC').replace(/\s+/g, ' ').trim()
  if (!t) return []
  const greedy = (parts: string[]): string[] => {
    const res: string[] = []
    let buf = ''
    for (const p of parts) {
      if (buf && buf.length + 1 + p.length > max) {
        res.push(buf)
        buf = p
      } else buf = buf ? `${buf} ${p}` : p
    }
    if (buf) res.push(buf)
    return res
  }
  const split = (s: string, seps: RegExp[]): string[] => {
    if (s.length <= max) return [s]
    const [sep, ...rest] = seps
    if (!sep) {
      // một "từ" dài hơn max (link, chuỗi liền) → cắt cứng
      const words = s.split(' ').flatMap((w) => (w.length <= max ? [w] : Array.from({ length: Math.ceil(w.length / max) }, (_, i) => w.slice(i * max, (i + 1) * max))))
      return greedy(words)
    }
    const parts = s
      .split(sep)
      .map((x) => x.trim())
      .filter(Boolean)
    return greedy(parts.flatMap((x) => split(x, rest)))
  }
  return split(t, [/(?<=[.!?…])\s+/, /(?<=[,;:])\s+/])
}

export class VnTtsError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/**
 * Token / App ID dán từ trang web hay dính thứ lạ: dấu nháy, chữ «Bearer », khoảng trắng / xuống dòng giữa chừng, ký tự vô hình
 * (zero-width, BOM — hay gặp khi copy trên Windows) → bỏ hết (cả hai chỉ gồm ký tự ASCII in được). Dán nhầm ô (App ID là JWT
 * «eyJ…» còn token thì không) → đổi chỗ lại.
 */
export function cleanVbeeAuth(token: string, appId: string): { token: string; appId: string; swapped: boolean } {
  const quotes = /^["'`«“]+|["'`»”]+$/g
  const clean = (s: string): string =>
    s
      .replace(/[​-‏⁠﻿]/g, '')
      .trim()
      .replace(quotes, '')
      .trim()
      .replace(/^bearer\s+/i, '')
      .replace(/[^\x21-\x7e]/g, '')
      .replace(quotes, '')
  let t = clean(token)
  let a = clean(appId)
  const jwt = /^eyJ[\w-]*\.[\w-]+\.[\w-]+$/
  const swapped = jwt.test(a) && !jwt.test(t)
  if (swapped) [t, a] = [a, t]
  return { token: t, appId: a, swapped }
}

/** dấu hiệu trong thông điệp: Vbee trả 400 mà không nói lý do («Bad Request» trơn) */
const VAGUE_MARK = 'Vbee không nói rõ lý do'
const isVague = (e: unknown): boolean => e instanceof VnTtsError && e.status === 400 && e.message.includes(VAGUE_MARK)

/** giọng realtime cùng người đọc (VD Thảo Trinh 44k Batch ↔ Thảo Trinh 48k Realtime) — dự phòng khi Batch lỗi không rõ lý do */
export function vbeeRealtimeTwin(voice: string): string | undefined {
  if (VBEE_REALTIME.has(voice)) return voice
  const [region, gender, name] = voice.split('_')
  return name ? [...VBEE_REALTIME].find((v) => v.startsWith(`${region}_${gender}_${name}_`)) : undefined
}

const defaultSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((res, rej) => {
    const t = setTimeout(res, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        rej(new Error('Đã huỷ'))
      },
      { once: true },
    )
  })

async function defaultJoin(bins: FfmpegBins, files: string[], out: string, signal?: AbortSignal): Promise<void> {
  const list = `${out}.list.txt`
  await writeFile(list, files.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'))
  try {
    await runFfmpegCapture(bins, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out], signal)
  } finally {
    await rm(list, { force: true })
  }
}

/** lỗi mạng của fetch (DNS, mất kết nối, TLS) → VnTtsError 503 để được thử lại */
function netError(e: unknown): unknown {
  if (e instanceof TypeError && /fetch failed|network/i.test(e.message)) {
    const code = (e.cause as { code?: string } | undefined)?.code
    return new VnTtsError(`Không kết nối được máy chủ giọng đọc${code ? ` (${code})` : ''} — kiểm tra mạng rồi thử lại.`, 503)
  }
  return e
}

/** POST JSON → byte âm thanh. Lỗi HTTP / trả JSON thay vì âm thanh → VnTtsError với thông điệp của dịch vụ */
async function postAudio(url: string, headers: Record<string, string>, body: unknown, errorText: (status: number, j: Record<string, unknown> | null, raw: string) => string, fetchImpl: typeof fetch, signal?: AbortSignal): Promise<Buffer> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 120_000)
  const onAbort = (): void => ctrl.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', accept: '*/*', ...headers }, body: JSON.stringify(body), signal: ctrl.signal })
    const type = res.headers.get('content-type') ?? ''
    if (!res.ok || /json|text\//i.test(type)) {
      const raw = await res.text().catch(() => '')
      let j: Record<string, unknown> | null = null
      try {
        j = JSON.parse(raw) as Record<string, unknown>
      } catch {
        // không phải JSON
      }
      throw new VnTtsError(errorText(res.status, j, raw.slice(0, 300)), res.ok ? 400 : res.status)
    }
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.length < 200) throw new VnTtsError('Dịch vụ giọng đọc trả về file âm thanh rỗng — thử lại hoặc chọn giọng khác.', 502)
    return bytes
  } catch (e) {
    if (signal?.aborted) throw new Error('Đã huỷ')
    if (e instanceof Error && e.name === 'AbortError') throw new VnTtsError('Dịch vụ giọng đọc không phản hồi (quá 2 phút).', 504)
    throw netError(e)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** gọi API trả JSON (Vbee Batch / hỏi trạng thái). Lỗi HTTP hoặc {error} → VnTtsError */
async function callJson(url: string, init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: unknown }, errorText: (status: number, j: Record<string, unknown> | null, raw: string) => string, fetchImpl: typeof fetch, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 30_000)
  const onAbort = (): void => ctrl.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const res = await fetchImpl(url, {
      method: init.method,
      headers: { 'Content-Type': 'application/json', accept: 'application/json', ...init.headers },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: ctrl.signal,
    })
    const raw = await res.text().catch(() => '')
    let j: Record<string, unknown> | null = null
    try {
      j = JSON.parse(raw) as Record<string, unknown>
    } catch {
      // không phải JSON
    }
    if (!res.ok || !j || (j.error && typeof j.error === 'object')) throw new VnTtsError(errorText(res.status, j, raw.slice(0, 300)), res.ok ? 400 : res.status)
    return j
  } catch (e) {
    if (signal?.aborted) throw new Error('Đã huỷ')
    if (e instanceof Error && e.name === 'AbortError') throw new VnTtsError('Dịch vụ giọng đọc không phản hồi (quá 30 giây).', 504)
    throw netError(e)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** tải file âm thanh từ link (audioLink của Vbee) */
async function download(url: string, fetchImpl: typeof fetch, signal?: AbortSignal): Promise<Buffer> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 60_000)
  const onAbort = (): void => ctrl.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const res = await fetchImpl(url, { method: 'GET', signal: ctrl.signal })
    if (!res.ok) throw new VnTtsError(`Không tải được file giọng đọc (${res.status}).`, res.status)
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.length < 200) throw new VnTtsError('File giọng đọc tải về rỗng.', 502)
    return bytes
  } catch (e) {
    if (signal?.aborted) throw new Error('Đã huỷ')
    if (e instanceof Error && e.name === 'AbortError') throw new VnTtsError('Tải file giọng đọc quá lâu (quá 1 phút).', 504)
    throw netError(e)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** gọi một đoạn, thử lại tối đa 2 lần khi bận (429) / lỗi máy chủ (5xx) */
async function withRetry<T>(call: () => Promise<T>, sleep: NonNullable<VnTtsDeps['sleep']>, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call()
    } catch (e) {
      const retry = e instanceof VnTtsError && (e.status === 429 || e.status >= 500) && attempt < 2 && !signal?.aborted
      if (!retry) throw e
      await sleep(1500 * (attempt + 1), signal)
    }
  }
}

/** chia → gọi từng đoạn → nối (1 đoạn thì ghi thẳng) */
async function synthChunks(chunks: string[], outBase: string, one: (text: string) => Promise<Buffer>, join: (files: string[], out: string) => Promise<void>): Promise<string> {
  const out = `${outBase}.mp3`
  if (!chunks.length) throw new Error('Câu trống — không có gì để đọc.')
  if (chunks.length === 1) {
    await writeFile(out, await one(chunks[0]))
    return out
  }
  const files: string[] = []
  try {
    for (let i = 0; i < chunks.length; i++) {
      const f = `${outBase}_p${i}.mp3`
      await writeFile(f, await one(chunks[i]))
      files.push(f)
    }
    await join(files, out)
  } finally {
    for (const f of files) await rm(f, { force: true })
  }
  return out
}

const msg = (j: Record<string, unknown> | null, raw: string): string => {
  const e = (j?.error ?? j) as Record<string, unknown> | undefined
  return String(e?.vi_message ?? e?.message ?? e?.en_message ?? e?.code ?? (raw || 'không rõ lỗi'))
}

const pick = (j: Record<string, unknown>, ...keys: string[]): unknown => {
  const r = (j.result && typeof j.result === 'object' ? j.result : {}) as Record<string, unknown>
  for (const k of keys) if (j[k] !== undefined && j[k] !== null) return j[k]
  for (const k of keys) if (r[k] !== undefined && r[k] !== null) return r[k]
  return undefined
}

export interface VbeeCfg {
  voice: string
  speed: number
  /** nhịp ngắt nghỉ: snappy = ngắt ngắn kiểu TikTok (chỉ Batch); natural = mặc định của Vbee */
  pace?: VbeePace
  /** độ nhấn nhá 0..100 (bội 10) — chỉ vài giọng hỗ trợ, Batch */
  emphasis?: number
}

/** Vbee AIVoice: Batch (mọi giọng, nhịp / nhấn nhá) + Realtime (5 giọng, nhanh) — chọn tự động, Batch bị từ chối thì dùng Realtime */
export function vbeeTts(cfg: VbeeCfg, auth: { token: string; appId: string }, bins: FfmpegBins, deps: VnTtsDeps = {}): TtsClient {
  const fetchImpl = deps.fetchImpl ?? fetch
  const sleep = deps.sleep ?? defaultSleep
  const log = deps.log ?? ((m: string) => console.log(`[vbee] ${m}`))
  const headers = { Authorization: `Bearer ${auth.token}`, 'App-Id': auth.appId }
  const realtimeOk = VBEE_REALTIME.has(cfg.voice)
  const pace = cfg.pace ?? 'natural'
  const emphasis = cfg.emphasis && cfg.emphasis > 0 ? Math.min(100, Math.round(cfg.emphasis / 10) * 10) : 0
  const errorText = (status: number, j: Record<string, unknown> | null, raw: string): string => {
    const m = msg(j, raw)
    // thân lỗi gốc vào nhật ký (không có token) — để chẩn đoán máy người dùng
    log(`lỗi HTTP ${status}: ${raw.replace(/\s+/g, ' ').trim().slice(0, 300) || '(thân trống)'}`)
    if (status === 401 || status === 403) return `Vbee từ chối token / App ID (${m}) — kiểm tra lại ở Cài đặt AI → Giọng đọc (token Vbee có hạn dùng; token và App ID phải lấy cùng một ứng dụng).`
    if (status === 429) return 'Vbee đang bận (quá số yêu cầu cùng lúc của gói) — thử lại sau ít phút.'
    if (/voice/i.test(m)) return `Vbee không nhận mã giọng «${cfg.voice}»: ${m}. Chọn lại giọng trong danh sách giọng Vbee.`
    if (/credit|balance|số dư|ký tự|character|quota|insufficient|exceed/i.test(m)) return `Vbee báo hết ký tự / số dư: ${m}`
    const code = j?.error && typeof j.error === 'object' ? String((j.error as Record<string, unknown>).code ?? '') : ''
    if (status === 400 && /^\s*(bad[ _]?request|invalid request|error|không rõ lỗi)?\s*$/i.test(m))
      return `Vbee báo lỗi (400): ${m}${code && !/^bad[ _]?request$/i.test(code) ? ` [${code}]` : ''} — ${VAGUE_MARK}. Hay gặp: tài khoản Vbee hết ký tự / hết hạn gói, giọng «${cfg.voice}» không có trong gói của tài khoản, hoặc token và App ID không cùng một ứng dụng. Mở Cài đặt AI → Giọng đọc, bấm Nghe thử để kiểm tra.`
    return `Vbee báo lỗi (${status}): ${m}`
  }
  const realtime = async (t: string, speed: number, signal?: AbortSignal, voice = cfg.voice): Promise<Buffer> => {
    const t0 = Date.now()
    try {
      const b = await withRetry(() => postAudio(VBEE_URL, headers, { text: t, mode: 'sync', voiceCode: voice, outputFormat: 'mp3', bitrate: 128, speed }, errorText, fetchImpl, signal), sleep, signal)
      log(`realtime ${voice} ${t.length} ký tự → ${b.length} byte, ${Date.now() - t0} ms`)
      return b
    } catch (e) {
      log(`realtime ${voice} tốc độ ${speed}, ${t.length} ký tự → lỗi: ${e instanceof Error ? e.message : String(e)}`)
      throw e
    }
  }
  /** Batch lỗi 400 không rõ lý do mà bản gọn (bỏ nhịp ngắt / nhấn nhá / bitrate) chạy được → các câu sau gửi gọn luôn */
  let lean = false
  const batch = async (t: string, speed: number, signal?: AbortSignal): Promise<Buffer> => {
    let useEmphasis = emphasis > 0
    let triedLean = lean
    let created: Record<string, unknown>
    const t0 = Date.now()
    for (;;) {
      const body: Record<string, unknown> = lean
        ? { text: t, mode: 'async', voiceCode: cfg.voice, speed, webhookUrl: VBEE_WEBHOOK }
        : {
            text: t,
            mode: 'async',
            voiceCode: cfg.voice,
            outputFormat: 'mp3',
            bitrate: 128,
            speed,
            webhookUrl: VBEE_WEBHOOK,
            ...(pace !== 'natural' ? { clientPause: VBEE_PACES[pace] } : {}),
            ...(useEmphasis ? { emphasisIntensity: emphasis } : {}),
          }
      try {
        created = await withRetry(() => callJson(VBEE_URL, { method: 'POST', headers, body }, errorText, fetchImpl, signal), sleep, signal)
        break
      } catch (e) {
        const what = `batch ${cfg.voice} tốc độ ${speed}, nhịp ${lean ? 'mặc định (bản gọn)' : pace}, nhấn nhá ${useEmphasis ? emphasis : 0}, ${t.length} ký tự`
        log(`${what} → lỗi: ${e instanceof Error ? e.message : String(e)}`)
        // giọng không hỗ trợ nhấn nhá → bỏ nhấn nhá, gửi lại
        if (!lean && useEmphasis && e instanceof VnTtsError && /emphasis/i.test(e.message)) {
          useEmphasis = false
          continue
        }
        // 400 trơn «Bad Request» → gửi lại một lần bản gọn nhất (chỉ trường bắt buộc + tốc độ)
        if (!triedLean && isVague(e)) {
          triedLean = true
          lean = true
          log('400 không rõ lý do → gửi lại bản gọn (bỏ nhịp ngắt, nhấn nhá, bitrate)')
          continue
        }
        lean = false
        throw e
      }
    }
    const id = String(pick(created, 'requestId', 'request_id') ?? '')
    log(`batch ${cfg.voice} ${t.length} ký tự → requestId ${id || '(không có)'}, ${Date.now() - t0} ms`)
    if (!id) throw new VnTtsError('Vbee không trả mã yêu cầu (requestId).', 502)
    let last = ''
    // câu ngắn xong sau vài giây; câu rất dài có thể vài phút
    const deadline = Date.now() + Math.min(600_000, 90_000 + t.length * 60)
    for (let k = 0; ; k++) {
      if (signal?.aborted) throw new Error('Đã huỷ')
      if (Date.now() > deadline) throw new VnTtsError('Vbee xử lý quá lâu — thử lại sau.', 504)
      await sleep(k === 0 ? 700 : Math.min(2500, 700 + k * 300), signal)
      const j = await withRetry(() => callJson(VBEE_REQ_URL(id), { method: 'GET', headers }, errorText, fetchImpl, signal), sleep, signal)
      const status = String(pick(j, 'status') ?? '').toUpperCase()
      const link = pick(j, 'audioLink', 'audio_link')
      if (status !== last) log(`batch ${id}: ${status || '(không có trạng thái)'} sau ${Date.now() - t0} ms`)
      last = status
      if ((status === 'COMPLETED' || status === 'SUCCESS' || status === 'DONE') && typeof link === 'string' && link) {
        try {
          const b = await download(link, fetchImpl, signal)
          log(`batch ${id}: tải ${b.length} byte, tổng ${Date.now() - t0} ms`)
          return b
        } catch (e) {
          // link chỉ sống 3 phút — hỏi lại để có link mới
          if (signal?.aborted) throw e
          log(`batch ${id}: tải lỗi (${e instanceof Error ? e.message : String(e)}) — hỏi lại link`)
          continue
        }
      }
      if (status === 'FAILED' || status === 'FAILURE' || status === 'ERROR') throw new VnTtsError(`Vbee không đọc được câu này: ${String(pick(j, 'error_message', 'message') ?? status)}`, 400)
    }
  }
  /** Batch bị từ chối vì webhook / chế độ (tài khoản chỉ có Realtime) hoặc 400 không rõ lý do → thử Realtime */
  const batchRejected = (e: unknown): boolean => (e instanceof VnTtsError && e.status === 400 && /webhook|mode|async/i.test(e.message)) || isVague(e)
  /** giọng Realtime để dự phòng: chính giọng đó, hoặc giọng Realtime cùng người đọc */
  const twin = vbeeRealtimeTwin(cfg.voice)
  return {
    id: 'vbee-tts',
    voice: cfg.voice,
    style: (_text, opts?: TtsOptions) => `${opts?.emotion || 'auto'}|${vbeeSpeed(cfg.speed, opts?.emotion)}|${pace}|${emphasis}`,
    async synthesize(text, outBase, signal, opts) {
      const speed = vbeeSpeed(cfg.speed, opts?.emotion)
      const join = (files: string[], out: string): Promise<void> => (deps.join ?? ((f, o, s) => defaultJoin(bins, f, o, s)))(files, out, signal)
      const clean = text.normalize('NFC').replace(/\s+/g, ' ').trim()
      // câu ngắn, nhịp tự nhiên, giọng realtime → Realtime (nhanh nhất); còn lại Batch
      const preferRealtime = realtimeOk && pace === 'natural' && !emphasis && clean.length <= VBEE_MAX_CHARS
      let path: string
      const viaBatch = (): Promise<string> => synthChunks(chunkText(clean, VBEE_BATCH_MAX_CHARS), outBase, (t) => batch(t, speed, signal), join)
      const viaRealtime = (voice: string): Promise<string> => synthChunks(chunkText(clean, VBEE_MAX_CHARS), outBase, (t) => realtime(t, speed, signal, voice), join)
      if (preferRealtime) {
        try {
          path = await viaRealtime(cfg.voice)
        } catch (e) {
          // Realtime 400 không rõ lý do → thử Batch (đọc được mọi giọng); Batch cũng lỗi thì báo lỗi gốc
          if (!isVague(e)) throw e
          log('realtime lỗi 400 không rõ lý do → thử batch')
          path = await viaBatch().catch((e2: unknown) => Promise.reject(signal?.aborted ? e2 : e))
        }
      } else {
        try {
          path = await viaBatch()
        } catch (e) {
          if (!twin || !batchRejected(e)) throw e
          log(`batch bị từ chối (${e instanceof Error ? e.message : String(e)}) → dùng realtime ${twin}`)
          // Realtime cũng hỏng thì báo lỗi của Batch (có gợi ý cách xử lý)
          path = await viaRealtime(twin).catch((e2: unknown) => Promise.reject(!signal?.aborted && isVague(e2) ? e : e2))
        }
      }
      const words = deps.align ? await deps.align(path, clean, signal).catch(() => undefined) : undefined
      return { path, ...(words?.length ? { words } : {}) }
    },
  }
}

/** Viettel AI TTS — trả byte MP3 ngay (request_id ở header) */
export function viettelTts(cfg: { voice: string; speed: number }, token: string, bins: FfmpegBins, deps: VnTtsDeps = {}): TtsClient {
  const fetchImpl = deps.fetchImpl ?? fetch
  const sleep = deps.sleep ?? defaultSleep
  const errorText = (status: number, j: Record<string, unknown> | null, raw: string): string => {
    const m = msg(j, raw)
    if (status === 401 || status === 403) return `Viettel AI từ chối token (${m}) — kiểm tra lại ở Cài đặt AI → Giọng đọc.`
    if (status === 429) return 'Viettel AI đang bận — thử lại sau ít phút.'
    return `Viettel AI báo lỗi (${status}): ${m}`
  }
  return {
    id: 'viettel-tts',
    voice: cfg.voice,
    style: (_text, opts?: TtsOptions) => `${opts?.emotion || 'auto'}|${viettelSpeed(cfg.speed, opts?.emotion)}`,
    async synthesize(text, outBase, signal, opts) {
      const speed = viettelSpeed(cfg.speed, opts?.emotion)
      const one = (t: string): Promise<Buffer> =>
        withRetry(() => postAudio(VIETTEL_URL, {}, { text: t, voice: cfg.voice, speed, tts_return_option: 3, token, without_filter: false }, errorText, fetchImpl, signal), sleep, signal)
      const path = await synthChunks(chunkText(text, VIETTEL_MAX_CHARS), outBase, one, (files, out) => (deps.join ?? ((f, o, s) => defaultJoin(bins, f, o, s)))(files, out, signal))
      const words = deps.align ? await deps.align(path, text, signal).catch(() => undefined) : undefined
      return { path, ...(words?.length ? { words } : {}) }
    },
  }
}
