/**
 * DANH SÁCH GIỌNG VBEE TỪ TÀI KHOẢN: GET https://vbee.vn/api/public/v1/voices (header Bearer token + App-Id) — giọng của Vbee
 * (VBEE) + giọng riêng của bạn (PERSONAL), tiếng Việt, có link nghe mẫu. Phân trang bằng cursor (tối đa 100 giọng / trang).
 * Tài liệu ghi tham số cả snake_case lẫn camelCase → gửi cả hai.
 */
import { VBEE_REALTIME, vbeeRegion, vbeeStyle, REGION_LABEL, type VbeeVoice } from '@shared/tts-voices'
import { withDnsFallback } from '../../dns-fallback'

export const VBEE_VOICES_URL = 'https://vbee.vn/api/public/v1/voices'

interface ApiVoice {
  code?: string
  name?: string
  gender?: string
  language_code?: string
  demo?: string
  credit_factor?: number
}

interface ApiPage {
  status?: number
  result?: { voices?: ApiVoice[]; pagination?: { has_next_page?: boolean; next_cursor?: string | null } }
  error?: { code?: string; message?: string }
  message?: string
}

/** "HN - Ngọc Huyền" → "Ngọc Huyền"; vùng miền theo mã, không có thì theo tiền tố tên */
export function vbeeVoiceFrom(v: ApiVoice, ownership: VbeeVoice['ownership']): VbeeVoice | null {
  const code = v.code?.trim()
  if (!code) return null
  const raw = (v.name ?? code).trim()
  const pre = /^(HN|SG|HCM|Huế|Hue|ĐN|DN)\s*-\s*/i.exec(raw)?.[1]?.toLowerCase()
  const name = raw.replace(/^(HN|SG|HCM|Huế|Hue|ĐN|DN)\s*-\s*/i, '').trim() || code
  const region = vbeeRegion(code) ?? (pre === 'hn' ? 'bac' : pre === 'sg' || pre === 'hcm' ? 'nam' : pre ? 'trung' : 'bac')
  const gender = /^m/i.test(v.gender ?? '') ? 'male' : 'female'
  const style = vbeeStyle(code)
  return {
    value: code,
    label: `${name} — ${gender === 'female' ? 'nữ' : 'nam'} ${REGION_LABEL[region].toLowerCase()}${style ? ` · ${style}` : ''}`,
    region,
    gender,
    ...(v.demo ? { demo: v.demo } : {}),
    realtime: VBEE_REALTIME.has(code),
    ...(style ? { style } : {}),
    ...(ownership ? { ownership } : {}),
    ...(typeof v.credit_factor === 'number' ? { creditFactor: v.credit_factor } : {}),
  }
}

/** mọi giọng tiếng Việt của tài khoản (VBEE + PERSONAL); giọng riêng lỗi thì bỏ qua, giọng Vbee lỗi thì báo */
export async function listVbeeVoices(auth: { token: string; appId: string }, opts: { fetchImpl?: typeof fetch; maxPages?: number; signal?: AbortSignal } = {}): Promise<VbeeVoice[]> {
  // có máy không phân giải được tên miền gốc vbee.vn → tự tra DNS
  const fetchImpl = opts.fetchImpl ?? withDnsFallback()
  const out: VbeeVoice[] = []
  const seen = new Set<string>()
  for (const own of ['PERSONAL', 'VBEE'] as const) {
    let cursor: string | null = null
    try {
      for (let page = 0; page < (opts.maxPages ?? 10); page++) {
        const q = new URLSearchParams({ voiceOwnership: own, voice_ownership: own, languageCode: 'vi-VN', language_code: 'vi-VN', limit: '100' })
        if (cursor) q.set('cursor', cursor)
        const res = await fetchImpl(`${VBEE_VOICES_URL}?${q}`, { headers: { Authorization: `Bearer ${auth.token}`, 'App-Id': auth.appId, accept: 'application/json' }, ...(opts.signal ? { signal: opts.signal } : {}) })
        const raw = await res.text()
        let j: ApiPage = {}
        try {
          j = JSON.parse(raw) as ApiPage
        } catch {
          // không phải JSON
        }
        if (!res.ok || j.status === 0 || j.error) {
          const m = j.error?.message ?? j.message ?? raw.slice(0, 200)
          throw new Error(res.status === 401 ? `Vbee từ chối token / App ID khi lấy danh sách giọng (${m}).` : `Vbee không trả danh sách giọng (${res.status}): ${m}`)
        }
        for (const v of j.result?.voices ?? []) {
          const x = vbeeVoiceFrom(v, own)
          if (x && !seen.has(x.value) && (!v.language_code || /^vi/i.test(v.language_code))) {
            seen.add(x.value)
            out.push(x)
          }
        }
        const p = j.result?.pagination
        cursor = p?.has_next_page && p.next_cursor ? p.next_cursor : null
        if (!cursor) break
      }
    } catch (e) {
      if (own === 'VBEE') throw e
    }
  }
  // trùng tên (Vbee có 2 giọng «Thảo Trinh») → thêm tần số mẫu từ mã: «Thảo Trinh (44k)», «Thảo Trinh (48k)»
  const count = new Map<string, number>()
  for (const v of out) count.set(v.label.split(' — ')[0], (count.get(v.label.split(' — ')[0]) ?? 0) + 1)
  return out.map((v) => {
    const [name, rest] = v.label.split(' — ')
    const k = /_(\d+k)[-_]/i.exec(v.value)?.[1]
    return (count.get(name) ?? 0) > 1 && k ? { ...v, label: `${name} (${k}) — ${rest}` } : v
  })
}
