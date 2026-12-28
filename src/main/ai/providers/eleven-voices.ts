/**
 * ElevenLabs — danh sách giọng: giọng của tôi + giọng có sẵn (Adam…), thư viện cộng đồng (giọng Việt Bắc / Trung / Nam),
 * thêm giọng cộng đồng vào tài khoản; báo lỗi HTTP bằng tiếng Việt (dùng chung với TTS ở speech.ts).
 * fetchImpl tiêm được để test (không gọi mạng thật).
 */
import type { ElevenVoice, VoiceRegion } from '@shared/tts-voices'

export const ELEVEN_API = 'https://api.elevenlabs.io'

interface ElevenErrorBody {
  detail?: string | { status?: string; message?: string } | { msg?: string; loc?: unknown[] }[]
  message?: string
}

/** Mã + lời nhắn lỗi từ thân phản hồi ElevenLabs ({detail:{status,message}} | {detail:[{msg}]} | chữ thường) */
function parseError(body: string): { code: string; msg: string } {
  try {
    const j = JSON.parse(body) as ElevenErrorBody
    const d = j.detail
    if (typeof d === 'string') return { code: '', msg: d }
    if (Array.isArray(d)) return { code: 'validation', msg: d.map((x) => x.msg ?? '').filter(Boolean).join('; ') }
    if (d) return { code: d.status ?? '', msg: d.message ?? '' }
    return { code: '', msg: j.message ?? body }
  } catch {
    return { code: '', msg: body }
  }
}

/** Lỗi HTTP của ElevenLabs → câu tiếng Việt cho người dùng (dòng đầu đủ ý) */
export function elevenErrorMessage(status: number, body: string): string {
  const { code, msg } = parseError(body)
  const tail = msg.replace(/\s+/g, ' ').trim().slice(0, 140)
  if (code === 'quota_exceeded' || /quota|credits? (remaining|left)|not enough credits/i.test(`${code} ${msg}`))
    return 'ElevenLabs: tài khoản đã hết ký tự (quota) — nạp thêm / nâng gói ElevenLabs, hoặc chọn giọng khác.'
  if (status === 401)
    return code === 'missing_permissions'
      ? 'ElevenLabs: API key thiếu quyền — tạo key mới có quyền Text to Speech và Voices (đọc + ghi) rồi dán lại ở Cài đặt → Giọng đọc.'
      : 'ElevenLabs: API key không đúng hoặc đã bị thu hồi — dán lại key ở Cài đặt → Giọng đọc.'
  if (status === 402 || code === 'payment_required' || code === 'paid_plan_required')
    return 'ElevenLabs: cần gói trả phí cho thao tác này (vd. giọng thư viện cộng đồng qua API) — nâng gói hoặc dùng giọng có sẵn / giọng của bạn.'
  if (status === 404 || code === 'voice_not_found') return 'ElevenLabs: không tìm thấy giọng này (Voice ID sai hoặc giọng đã bị xoá khỏi tài khoản).'
  if (status === 422) return `ElevenLabs không nhận yêu cầu (422) — kiểm tra model, Voice ID và nội dung câu${tail ? `: ${tail}` : '.'}`
  if (status === 429) return 'ElevenLabs đang bận hoặc vượt số yêu cầu cùng lúc của gói — thử lại sau ít phút.'
  return `ElevenLabs lỗi ${status}${tail ? `: ${tail}` : ''}`
}

export class ElevenHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(elevenErrorMessage(status, body))
  }
}

/** Gọi API ElevenLabs (header xi-api-key) → JSON; lỗi HTTP → ElevenHttpError (lời Việt); hết giờ / mất mạng → lời Việt */
export async function elevenFetch<T>(
  apiKey: string,
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal; timeoutMs?: number } = {},
  fetchImpl?: typeof fetch,
): Promise<T> {
  const ctrl = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    ctrl.abort()
  }, init.timeoutMs ?? 60_000)
  const onAbort = (): void => ctrl.abort()
  init.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    let res: Response
    try {
      res = await (fetchImpl ?? globalThis.fetch)(`${ELEVEN_API}${path}`, {
        method: init.method ?? 'GET',
        signal: ctrl.signal,
        headers: { 'xi-api-key': apiKey, Accept: 'application/json', ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      })
    } catch (e) {
      if (init.signal?.aborted) throw e
      if (timedOut) throw new Error('ElevenLabs không phản hồi (quá thời gian chờ) — thử lại sau.')
      throw new Error(`Không kết nối được ElevenLabs — kiểm tra mạng (${(e as Error).message})`)
    }
    if (!res.ok) throw new ElevenHttpError(res.status, await res.text().catch(() => ''))
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
    init.signal?.removeEventListener('abort', onAbort)
  }
}

// ---------------- vùng miền ----------------

/**
 * Dấu hiệu vùng miền. \p{L} = chữ cái — chỉ khớp nguyên từ ("nam" trong "Việt Nam", "trung" trong "trung tính" KHÔNG tính).
 * strong: địa danh / từ tiếng Việt — luôn tính. weak: từ tiếng Anh mơ hồ (southern có thể là giọng Mỹ miền Nam) — chỉ tính khi giọng là tiếng Việt.
 */
const W = (alts: string): RegExp => new RegExp(`(?<!\\p{L})(?:${alts})(?!\\p{L})`, 'iu')
const REGION_HINTS: { r: VoiceRegion; strong: RegExp; weak: RegExp }[] = [
  {
    r: 'bac',
    strong: W('hà nội|ha ?noi|hanoi|hải phòng|hai ?phong|miền bắc|mien bac|bắc bộ|bac bo|giong bac|bắc|nam định|thái bình'),
    weak: W('northern|north|tonkin'),
  },
  {
    r: 'trung',
    strong: W('huế|đà nẵng|da ?nang|miền trung|mien trung|trung bộ|trung bo|nghệ an|nghe an|hà tĩnh|ha tinh|quảng bình|quang binh|quảng nam|quang nam|quảng ngãi|quang ngai|bình định|binh dinh|quảng trị'),
    weak: W('central|hue'),
  },
  {
    r: 'nam',
    strong: W('sài gòn|sai ?gon|saigon|tp\\.? ?hcm|hcmc|hcm|hồ chí minh|ho chi minh|miền nam|mien nam|nam bộ|nam bo|miền tây|mien tay|mekong|cần thơ|can tho'),
    weak: W('southern|south'),
  },
]
const VI_CONTEXT = W('vietnam|vietnamese|việt|tiếng việt|vi|vi[-_]vn')

/** Vùng của một chuỗi: dấu hiệu xuất hiện sớm nhất thắng */
function regionIn(s: string | undefined, vi: boolean): VoiceRegion | undefined {
  if (!s) return undefined
  const text = s.normalize('NFC')
  let best: { r: VoiceRegion; at: number } | undefined
  for (const h of REGION_HINTS)
    for (const re of vi ? [h.strong, h.weak] : [h.strong]) {
      const m = re.exec(text)
      if (m && (!best || m.index < best.at)) best = { r: h.r, at: m.index }
    }
  return best?.r
}

/** Giọng miền nào (Bắc / Trung / Nam) theo accent → labels → mô tả → tên; không rõ → undefined */
export function regionOf(v: { accent?: string; description?: string; name?: string; labels?: Record<string, string> }): VoiceRegion | undefined {
  const l = v.labels ?? {}
  const fields = [v.accent, l.accent, l.locale, v.description, l.description, l.descriptive, v.name]
  const vi = /^vi\b/i.test(l.language ?? '') || /^vi[-_]/i.test(l.locale ?? '') || fields.some((s) => s && VI_CONTEXT.test(s.normalize('NFC')))
  for (const s of fields) {
    const r = regionIn(s, vi)
    if (r) return r
  }
  return undefined
}

// ---------------- danh sách giọng ----------------

interface ApiVerifiedLanguage {
  language?: string
  accent?: string | null
  locale?: string | null
  preview_url?: string | null
}

interface ApiVoice {
  voice_id: string
  name?: string
  category?: string
  labels?: Record<string, string> | null
  description?: string | null
  preview_url?: string | null
  verified_languages?: ApiVerifiedLanguage[] | null
}

interface ApiSharedVoice {
  public_owner_id: string
  voice_id: string
  name?: string
  accent?: string | null
  gender?: string | null
  age?: string | null
  descriptive?: string | null
  use_case?: string | null
  category?: string | null
  language?: string | null
  locale?: string | null
  description?: string | null
  preview_url?: string | null
  verified_languages?: ApiVerifiedLanguage[] | null
}

/** bỏ trường rỗng (để object gọn, dễ so sánh) */
function compact(v: ElevenVoice): ElevenVoice {
  const out: Record<string, unknown> = {}
  for (const [k, x] of Object.entries(v)) if (x !== undefined && x !== null && x !== '') out[k] = x
  return out as unknown as ElevenVoice
}

const str = (s: string | null | undefined): string | undefined => (s ? String(s).trim() || undefined : undefined)
const isVi = (l: ApiVerifiedLanguage): boolean => /^vi\b/i.test(l.language ?? '') || /^vi[-_]/i.test(l.locale ?? '')

export function mapAccountVoice(v: ApiVoice): ElevenVoice {
  const labels = v.labels ?? {}
  const langs = v.verified_languages ?? []
  const vi = langs.find(isVi)
  const accent = str(labels.accent) ?? str(vi?.accent)
  const description = str(v.description) ?? str(labels.description)
  return compact({
    id: v.voice_id,
    name: str(v.name) ?? v.voice_id,
    source: v.category === 'premade' ? 'premade' : 'mine',
    gender: str(labels.gender),
    age: str(labels.age),
    accent,
    language: str(labels.language) ?? str(vi?.language) ?? str(langs[0]?.language),
    region: regionOf({ accent, description, name: v.name, labels: { ...labels, ...(vi ? { language: 'vi', ...(vi.locale ? { locale: vi.locale } : {}) } : {}) } }),
    description,
    previewUrl: str(v.preview_url) ?? str(vi?.preview_url),
    category: str(v.category),
    useCase: str(labels.use_case),
  })
}

export function mapSharedVoice(v: ApiSharedVoice): ElevenVoice {
  const vi = (v.verified_languages ?? []).find(isVi)
  const accent = str(v.accent) ?? str(vi?.accent)
  return compact({
    id: v.voice_id,
    name: str(v.name) ?? v.voice_id,
    source: 'shared',
    gender: str(v.gender),
    age: str(v.age),
    accent,
    language: str(v.language) ?? str(vi?.language),
    region: regionOf({
      accent,
      description: [v.description, v.descriptive].filter(Boolean).join(' · '),
      name: v.name,
      labels: { ...(v.language ? { language: v.language } : vi ? { language: 'vi' } : {}), ...((vi?.locale ?? v.locale) ? { locale: (vi?.locale ?? v.locale)! } : {}) },
    }),
    description: str(v.description),
    previewUrl: str(v.preview_url) ?? str(vi?.preview_url),
    ownerId: v.public_owner_id,
    category: str(v.category),
    useCase: str(v.use_case),
  })
}

/** GET /v1/voices — giọng trong tài khoản (của tôi trước) + giọng có sẵn (Adam pNInz6obpgDQGcFmaJgB…, gồm cả giọng "legacy") */
export async function listElevenVoices(apiKey: string, fetchImpl?: typeof fetch): Promise<ElevenVoice[]> {
  const r = await elevenFetch<{ voices?: ApiVoice[] }>(apiKey, '/v1/voices?show_legacy=true', { timeoutMs: 30_000 }, fetchImpl)
  const all = (r.voices ?? []).filter((v) => v?.voice_id).map(mapAccountVoice)
  return [...all.filter((v) => v.source === 'mine'), ...all.filter((v) => v.source === 'premade')]
}

/**
 * GET /v1/shared-voices — thư viện giọng cộng đồng. language mặc định 'vi' ('' = mọi ngôn ngữ); pageSize 1..100 (mặc định 30).
 * Muốn đọc bằng giọng cộng đồng phải thêm vào tài khoản trước (addSharedVoice).
 */
export async function listSharedVoices(
  apiKey: string,
  q: { language?: string; search?: string; gender?: string; pageSize?: number } = {},
  fetchImpl?: typeof fetch,
): Promise<ElevenVoice[]> {
  const p = new URLSearchParams()
  const language = q.language ?? 'vi'
  if (language) p.set('language', language)
  if (q.search?.trim()) p.set('search', q.search.trim())
  if (q.gender) p.set('gender', q.gender)
  p.set('page_size', String(Math.max(1, Math.min(100, Math.round(q.pageSize ?? 30)))))
  const r = await elevenFetch<{ voices?: ApiSharedVoice[] }>(apiKey, `/v1/shared-voices?${p.toString()}`, { timeoutMs: 30_000 }, fetchImpl)
  return (r.voices ?? []).filter((v) => v?.voice_id && v.public_owner_id).map(mapSharedVoice)
}

/** POST /v1/voices/add/{public_owner_id}/{voice_id} {new_name} → voice_id dùng được trong tài khoản (đã thêm từ trước → id cũ) */
export async function addSharedVoice(apiKey: string, v: { ownerId: string; id: string; name: string }, fetchImpl?: typeof fetch): Promise<string> {
  try {
    const r = await elevenFetch<{ voice_id?: string }>(
      apiKey,
      `/v1/voices/add/${encodeURIComponent(v.ownerId)}/${encodeURIComponent(v.id)}`,
      { method: 'POST', body: { new_name: v.name.trim() || v.id }, timeoutMs: 30_000 },
      fetchImpl,
    )
    return r.voice_id || v.id
  } catch (e) {
    if (e instanceof ElevenHttpError && e.status >= 400 && e.status < 500 && /already/i.test(e.body)) return v.id
    throw e
  }
}
