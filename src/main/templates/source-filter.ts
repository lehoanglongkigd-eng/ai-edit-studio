/**
 * LỌC SOURCE (0.9.4) — tự đánh dấu clip KHÔNG nên dùng, kèm lý do tiếng Việt ngắn:
 *   quá ngắn · tối quá · cháy sáng · mờ nhoè · rung cả clip (0.18, app tự đo) · Claude thấy hỏng (rung / quay nhầm…) · video đã dựng sẵn (phụ đề cháy,
 *   nhiều điểm cắt) · quay màn hình · cảnh quay trùng (giữ bản tốt hơn) · lạc đề so với hook (Claude, chỉ khi rõ ràng).
 * Ngưỡng đặt THẬN TRỌNG (chỉ bỏ clip hỏng rõ) — người dùng xem lại / bật lại được ở bước «Lọc source».
 * Phần chấm điểm là hàm thuần (test được); phần Claude đọc lạc đề có cache theo nội dung.
 */
import { createHash } from 'node:crypto'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { type UsageMeter, claudeClient } from '../brain/claude/client'
import { hamming, type MotionAnalysis } from '../media/analyze'
import { longestCalm } from '../media/camera'
import type { Catalog } from './catalog'
import type { BrainCache } from './editor'
import type { ClipPref } from './learn'
import type { ClipEye } from './source-eye'

export type VerdictCode = 'short' | 'dark' | 'bright' | 'blur' | 'shaky' | 'broken' | 'edited' | 'screen' | 'dup' | 'offtopic' | 'user'

export interface FilterItem {
  id: string
  path: string
  name: string
  kind: 'video' | 'image'
  durationSec: number
  motion?: MotionAnalysis | null
  eye?: ClipEye | null
  /** Claude xem lưới khung hình: clip hỏng cả clip / quay gì */
  ai?: { unusable: boolean; subject: string } | null
  /** khoảnh khắc đẹp nhất Claude chấm (1..5) — để chọn bản giữ lại khi trùng cảnh */
  best?: number
}

export interface SourceVerdict {
  id: string
  path: string
  name: string
  keep: boolean
  /** lý do ngắn (tiếng Việt) — rỗng khi giữ */
  why: string
  code?: VerdictCode
  /** chất lượng hình 0..1 (1 = tốt) — clip giữ lại nhưng hơi tối / hơi nhoè bị chấm thấp hơn khi chọn cảnh */
  quality: number
  /** lưu ý cho clip vẫn giữ (VD có logo TikTok — video tải về) */
  note?: string
}

/** chữ logo nền tảng (OCR đọc lệch: «TkTOk», «TMTok»…) → video tải từ mạng xã hội */
const WATERMARK = /t\w{0,3}tok|douyin|capcut|kuaishou/i

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : 0
}
const sec = (v: number): string => `${v.toFixed(1).replace('.', ',')} giây`

/** Độ sáng / nét / chất lượng từ đường cong (chỉ phân tích mới — 8-bit — mới tin được độ sáng) */
function looks(m: MotionAnalysis | null | undefined): { luma?: number; blur?: number; quality: number } {
  if (!m?.luma.length || !m.mode) return { quality: 1 }
  const luma = median(m.luma)
  const blur = m.blur?.length ? median(m.blur) : undefined
  let q = 1
  if (luma < 45) q -= 0.35
  else if (luma < 60) q -= 0.15
  if (luma > 220) q -= 0.3
  if (blur !== undefined && blur >= 6.4) q -= Math.min(0.45, (blur - 6.4) * 0.5)
  return { luma, ...(blur !== undefined ? { blur } : {}), quality: Math.max(0.2, Math.round(q * 100) / 100) }
}

/** Khoảng cách hình giữa hai clip (trung vị Hamming các vân tay cùng vị trí; null = không so được) */
export function sceneDistance(a: MotionAnalysis | null | undefined, b: MotionAnalysis | null | undefined): number | null {
  const ha = a?.hashes ?? []
  const hb = b?.hashes ?? []
  const n = Math.min(ha.length, hb.length)
  if (n < 3) return null
  return median(Array.from({ length: n }, (_, i) => hamming(ha[i], hb[i])))
}

/**
 * Chấm từng clip (hàm thuần). `offTopic`: id → lý do (Claude đọc so với hook). Không bao giờ tự bỏ hết:
 * nơi gọi lo trường hợp lọc xong không còn clip nào.
 */
export function filterVerdicts(items: FilterItem[], o: { offTopic?: Map<string, string> } = {}): SourceVerdict[] {
  const out = new Map<string, SourceVerdict>()
  for (const c of items) {
    const lk = looks(c.motion)
    const v = (code: VerdictCode, why: string): SourceVerdict => ({ id: c.id, path: c.path, name: c.name, keep: false, why, code, quality: lk.quality })
    const cuts = c.motion?.cuts.length ?? 0
    const perMin = c.kind === 'video' && c.durationSec > 0 ? cuts / (c.durationSec / 60) : 0
    let r: SourceVerdict
    if (c.kind === 'video' && c.durationSec < 1.2) r = v('short', `quá ngắn (${sec(c.durationSec)})`)
    else if (lk.luma !== undefined && lk.luma < 30) r = v('dark', 'tối quá, gần như không thấy hình')
    else if (lk.luma !== undefined && lk.luma > 235) r = v('bright', 'cháy sáng trắng, mất chi tiết')
    else if (lk.blur !== undefined && lk.blur >= 7.2) r = v('blur', 'mờ nhoè, không nét')
    // (0.18) không có nổi một giây máy êm: dùng khúc nào cũng rung. Clip dài chỉ đo vài chỗ thì không kết luận
    else if (c.motion?.camera && c.motion.camera.shake.every((x) => x >= 0) && longestCalm(c.motion.camera) < 1) r = v('shaky', 'rung cả clip, không có nổi một giây êm')
    else if (c.ai?.unusable) r = v('broken', `Claude thấy clip hỏng (mờ, rung, tối hoặc quay nhầm)${c.ai.subject ? ` — ${c.ai.subject.slice(0, 60)}` : ''}`)
    else if (c.eye && c.eye.captions >= 0.5 && c.eye.captionLines >= 3) r = v('edited', 'video đã dựng sẵn (có phụ đề / chữ cháy trên hình)')
    else if (c.kind === 'video' && c.durationSec >= 8 && perMin >= 8) r = v('edited', `video đã dựng sẵn (${cuts} điểm cắt)`)
    else if (c.eye && c.eye.screen >= 0.6) r = v('screen', 'quay màn hình / ảnh đầy chữ')
    else if (o.offTopic?.has(c.id)) r = v('offtopic', `lạc đề: ${o.offTopic.get(c.id)!.slice(0, 80)}`)
    else {
      const mark = c.eye?.text.find((t) => WATERMARK.test(t))
      r = { id: c.id, path: c.path, name: c.name, keep: true, why: '', quality: lk.quality, ...(mark ? { note: 'có logo TikTok / mạng xã hội — video tải về, cân nhắc bản quyền' } : {}) }
    }
    out.set(c.id, r)
  }
  // cảnh quay trùng (quay lại nhiều lần cùng một cảnh): hình gần như y hệt ở mọi vị trí, độ dài na ná, clip ngắn
  // (bản ghi dài máy đặt cố định — livestream — không tính). Giữ bản tốt hơn: Claude chấm cao hơn → nét/sáng hơn → dài hơn.
  const vids = items.filter((c) => c.kind === 'video' && out.get(c.id)?.keep && c.durationSec < 45 && (c.motion?.hashes?.length ?? 0) >= 3)
  const rank = (c: FilterItem): number => (c.best ?? 0) * 2 + (out.get(c.id)?.quality ?? 1) * 3 + Math.min(1, c.durationSec / 30)
  for (let i = 0; i < vids.length; i++)
    for (let j = i + 1; j < vids.length; j++) {
      const a = vids[i]
      const b = vids[j]
      if (!out.get(a.id)!.keep || !out.get(b.id)!.keep) continue
      const ratio = Math.min(a.durationSec, b.durationSec) / Math.max(a.durationSec, b.durationSec)
      if (ratio < 0.6) continue
      const d = sceneDistance(a.motion, b.motion)
      if (d === null || d > 6) continue
      const worse = rank(a) >= rank(b) ? b : a
      const better = worse === a ? b : a
      out.set(worse.id, { ...out.get(worse.id)!, keep: false, code: 'dup', why: `gần giống «${better.name}» (cảnh quay lại) — giữ bản tốt hơn` })
    }
  return items.map((c) => out.get(c.id)!)
}

/** Dòng cảnh báo cho job: «Đã lọc bỏ N clip: tên — lý do; …» */
export function filterWarning(dropped: Pick<SourceVerdict, 'name' | 'why'>[]): string {
  if (!dropped.length) return ''
  const list = dropped.slice(0, 8).map((d) => `${d.name} — ${d.why || 'bạn bỏ chọn'}`)
  return `Đã lọc bỏ ${dropped.length} clip: ${list.join('; ')}${dropped.length > 8 ? `; … và ${dropped.length - 8} clip khác` : ''}.`
}

const OffSchema = z.object({
  off: z.array(z.object({ clip: z.string().describe('mã clip, VD c3'), why: z.string().describe('vì sao lạc đề, ≤ 10 chữ') })).describe('chỉ những clip RÕ RÀNG không liên quan'),
})

/**
 * Claude (model nhỏ, chỉ chữ — rẻ, ~2 giây) đọc danh sách clip (Claude đã xem) so với hook: clip nào RÕ RÀNG lạc đề
 * (quay nhầm, không dính gì tới câu chuyện). Cảnh toàn / cảnh phụ cùng bối cảnh KHÔNG tính là lạc đề. Cache theo nội dung.
 */
export async function offTopicCheck(
  clips: { id: string; name: string; subject: string }[],
  hook: string,
  topic: string,
  o: { claude: { apiKey: string; model: string; meter: UsageMeter } | null; cache?: BrainCache; signal?: AbortSignal },
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const list = clips.filter((c) => c.subject.trim())
  if (!o.claude || !hook.trim() || list.length < 3) return out
  const key = `offtopic:${createHash('sha1')
    .update(JSON.stringify([o.claude.model, hook.trim(), topic, list.map((c) => [c.id, c.subject])]))
    .digest('hex')
    .slice(0, 24)}`
  type Off = z.infer<typeof OffSchema>
  let r = (await o.cache?.get<Off>(key)) ?? null
  if (!r) {
    try {
      const msg = await claudeClient(o.claude.apiKey).messages.parse(
        {
          model: o.claude.model,
          max_tokens: 1500,
          output_config: { format: zodOutputFormat(OffSchema) },
          messages: [
            {
              role: 'user',
              content: [
                'Bạn là biên tập viên video tin tức ngắn. Dưới đây là lời hook của video và danh sách clip source (mã, tên file, clip quay gì).',
                `Lời hook: ${hook.trim()}`,
                topic ? `Chủ đề chung của source: ${topic}` : '',
                '',
                ...list.slice(0, 80).map((c) => `${c.id} «${c.name}»: ${c.subject}`),
                '',
                'Chỉ liệt kê clip RÕ RÀNG lạc đề — quay nhầm, không dính gì tới câu chuyện của hook. Cảnh toàn, cảnh phụ, người, đồ vật cùng bối cảnh đều KHÔNG tính là lạc đề. Không chắc → không liệt kê.',
              ]
                .filter((x) => x !== '')
                .join('\n'),
            },
          ],
        },
        { signal: o.signal },
      )
      o.claude.meter.add(msg.model, msg.usage)
      if (!msg.parsed_output) return out
      r = msg.parsed_output
      await o.cache?.set(key, r)
    } catch (e) {
      if (o.signal?.aborted) throw e
      return out
    }
  }
  const ids = new Set(list.map((c) => c.id))
  // an toàn: Claude bảo lạc đề quá nửa → không tin (hook có thể nói chuyện khác hẳn footage)
  const off = r.off.filter((x) => ids.has(x.clip))
  if (off.length > list.length / 2) return out
  for (const x of off) out.set(x.clip, x.why.trim() || 'không liên quan tới hook')
  return out
}

/**
 * Áp lọc source + điểm đã học cho MỘT job (hàm thuần; catalog dùng chung không bị sửa — trả bản sao).
 * `exclude` (từ bước «Lọc source» trên giao diện) là quyết định cuối; không có → bỏ theo gợi ý (`cat.verdicts` + lạc đề).
 * `keep`: file luôn giữ (VD cảnh mở đầu người dùng chọn). Lọc xong không còn clip nào → không lọc (báo rõ).
 */
export function applySourceFilter(
  cat: Catalog,
  o: { exclude?: string[]; offTopic?: Map<string, string>; prefs?: Map<string, ClipPref>; keep?: string[] } = {},
): { cat: Catalog; dropped: { name: string; why: string }[]; warning: string } {
  const nfc = (p: string): string => p.normalize('NFC')
  const verdict = new Map(cat.verdicts.map((v) => [v.id, v]))
  const userList = o.exclude ? new Set(o.exclude.map(nfc)) : null
  const always = new Set((o.keep ?? []).map(nfc))
  const pathOf = new Map(cat.media.map((m) => [m.id, m.path]))
  const why = new Map<string, string>()
  for (const c of cat.clips) {
    const p = nfc(pathOf.get(c.id) ?? c.path ?? '')
    if (always.has(p)) continue
    const v = verdict.get(c.id)
    if (userList) {
      if (userList.has(p)) why.set(c.id, v && !v.keep ? v.why : 'bạn bỏ chọn')
    } else if (v && !v.keep) why.set(c.id, v.why)
    else if (o.offTopic?.has(c.id)) why.set(c.id, `lạc đề: ${o.offTopic.get(c.id)!.slice(0, 80)}`)
  }
  const pref = (c: Catalog['clips'][number]): Partial<Catalog['clips'][number]> => {
    const hit = o.prefs?.get(pathOf.get(c.id) ?? c.path ?? '')
    return hit ? { pref: hit.s, hookPref: hit.h } : {}
  }
  const userKept = (c: Catalog['clips'][number]): boolean => Boolean(userList) && !why.has(c.id)
  let clips: Catalog['clips'] = cat.clips.map((c) => ({
    ...c,
    ...pref(c),
    unusable: why.has(c.id) || (c.unusable === true && !userKept(c) && !always.has(nfc(pathOf.get(c.id) ?? ''))),
    ...(why.has(c.id) ? { filtered: why.get(c.id) } : {}),
  }))
  if (clips.every((c) => c.unusable)) {
    clips = cat.clips.map((c) => ({ ...c, ...pref(c) }))
    return { cat: { ...cat, clips }, dropped: [], warning: why.size ? `Lọc source thì không còn clip nào dùng được → tạm dùng lại toàn bộ (${why.size} clip bị gợi ý bỏ).` : '' }
  }
  const dropped = cat.clips.filter((c) => why.has(c.id)).map((c) => ({ name: c.name, why: why.get(c.id)! }))
  return { cat: { ...cat, clips }, dropped, warning: filterWarning(dropped) }
}
