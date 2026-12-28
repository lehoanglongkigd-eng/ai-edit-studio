/**
 * SFX HIỂU NỘI DUNG (Mẫu nhanh 0.9.4) — đọc lời đọc / lời nói (có mốc từng chữ) và chữ trên màn hình, đặt tiếng
 * đúng chữ có ý nghĩa thay vì xoay vòng tiếng ngẫu nhiên:
 *   nhắc giá / tiền / mua / chốt đơn → «ka-ching» · giảm giá, sale, % → đồng xu · quà, miễn phí → lấp lánh ·
 *   nổ → boom · cháy, sốc, chấn động → hit · cảnh báo, nguy hiểm → còi nhẹ · lừa đảo, hàng giả → buzzer sai ·
 *   chính hãng, an toàn → ding · chỉ còn, hết hạn → tích tắc · tin nóng → thông báo · camera ghi lại → chụp ảnh ·
 *   lao dốc, rớt giá → hạ xuống · tăng vọt → dâng lên · hồi hộp, sự thật → nhịp tim ·
 *   (0.17) làm đúng, xong → thành công · lột xác → phép thuật · thành quả → ta-da · nâng cấp → lên cấp · nhắn tin → tin nhắn ·
 *   tìm kiếm → gõ phím · bấm nút → click · serum, cấp ẩm → giọt nước · sấy, gió → gió.
 * Ghi chú khi dựng kiểu «khi nhắc đến giá có sfx tiền» → luật riêng (ưu tiên cao nhất, áp cả khi «ít hiệu ứng»);
 * Claude (lượt đọc ghi chú) chọn thêm chữ cụ thể trong lời đọc hợp với một tiếng.
 * Hàm thuần — dùng chung cho dựng và kiểm thử.
 */
import type { FxKind } from '../brain/edl'
import { foldText } from '../music-mood'

/** các tiếng dùng theo nội dung (đều là id trong src/shared/sfx.ts) */
export const CUE_SFX = ['cash', 'coin', 'sparkle', 'boom', 'hit', 'whoosh-deep', 'alarm', 'wrong', 'ding', 'ticktock', 'notify', 'shutter', 'drop', 'riser-short', 'heartbeat', 'success', 'magic', 'tada', 'level-up', 'message', 'typing', 'click', 'water-drop', 'wind'] as const satisfies readonly FxKind[]
export type CueSfx = (typeof CUE_SFX)[number]

export type CueLevel = 'more' | 'normal' | 'less'

/** luật «chữ → tiếng»: từ ghi chú (người dùng) hoặc Claude chọn theo nội dung */
export interface SfxRule {
  /** cụm chữ (1–3 chữ). `fold`: so khớp bỏ dấu (người gõ ghi chú không dấu) */
  terms: string[]
  kind: CueSfx
  fold?: boolean
  /** khớp cả số tiền (199k, 2 triệu, 500.000đ…) */
  price?: boolean
  by: 'notes' | 'claude'
}

export interface SfxCue {
  /** chỉ số chữ trong danh sách chữ đưa vào */
  word: number
  kind: CueSfx
  gain: number
  why: string
}

interface Entry {
  terms: string[]
  kind: CueSfx
  /** chữ đứng sau làm mất nghĩa (VD «giá trị», «giá như») */
  notNext?: string[]
  label: string
}

/** độ to mặc định từng tiếng (1 = chuẩn) — tiếng dài / chói để nhỏ */
const GAIN: Record<CueSfx, number> = {
  cash: 0.8,
  coin: 0.6,
  sparkle: 0.5,
  boom: 0.7,
  hit: 0.6,
  'whoosh-deep': 0.55,
  alarm: 0.3,
  wrong: 0.45,
  ding: 0.45,
  ticktock: 0.3,
  notify: 0.5,
  shutter: 0.6,
  drop: 0.45,
  'riser-short': 0.5,
  heartbeat: 0.55,
  success: 0.55,
  magic: 0.5,
  tada: 0.45,
  'level-up': 0.5,
  message: 0.55,
  typing: 0.4,
  click: 0.6,
  'water-drop': 0.6,
  wind: 0.45,
}

export const MONEY = ['giá', 'giá bán', 'giá chỉ', 'giá gốc', 'tiền', 'bỏ tiền', 'mất tiền', 'tiết kiệm', 'rẻ', 'rẻ hơn', 'đắt', 'đắt đỏ', 'lãi', 'doanh thu', 'thanh toán', 'chuyển khoản', 'trả góp', 'triệu đồng', 'tỷ đồng', 'nghìn đồng', 'cháy hàng', 'đắt hàng']
export const BUY = ['mua', 'mua ngay', 'chốt đơn', 'đặt hàng', 'đặt mua', 'lên đơn', 'giỏ hàng', 'order', 'săn']
export const DEAL = ['giảm giá', 'sale', 'flash sale', 'khuyến mãi', 'ưu đãi', 'xả kho', 'xả hàng', 'đại hạ giá', 'voucher', 'mã giảm']

/** từ điển chữ → tiếng (chữ thường, có dấu; cụm dài khớp trước) */
export const SFX_LEXICON: readonly Entry[] = [
  { terms: MONEY, kind: 'cash', notNext: ['trị', 'như'], label: 'nhắc giá / tiền' },
  { terms: BUY, kind: 'cash', label: 'mua / chốt đơn' },
  { terms: DEAL, kind: 'coin', label: 'giảm giá / sale' },
  { terms: ['quà', 'quà tặng', 'tặng', 'tặng kèm', 'miễn phí', 'free', 'freeship', 'bonus'], kind: 'sparkle', label: 'quà / miễn phí' },
  { terms: ['nổ', 'phát nổ', 'bùng nổ', 'nổ tung', 'vụ nổ'], kind: 'boom', label: 'nổ' },
  { terms: ['cháy', 'bốc cháy', 'hỏa hoạn', 'cháy lớn', 'biển lửa'], kind: 'whoosh-deep', label: 'cháy' },
  { terms: ['sốc', 'chấn động', 'kinh hoàng', 'bất ngờ', 'choáng', 'rúng động', 'khủng khiếp', 'gây bão', 'hoảng sợ', 'không thể tin'], kind: 'hit', label: 'sốc / chấn động' },
  { terms: ['cảnh báo', 'nguy hiểm', 'khẩn cấp', 'báo động', 'nguy cơ', 'cực kỳ nguy hiểm'], kind: 'alarm', label: 'cảnh báo' },
  { terms: ['lừa đảo', 'hàng giả', 'hàng nhái', 'kém chất lượng', 'sai lầm', 'tuyệt đối không', 'đừng'], kind: 'wrong', label: 'sai / lừa đảo' },
  { terms: ['chính hãng', 'an toàn', 'yên tâm', 'bảo hành', 'đạt chuẩn', 'thành công', 'chất lượng cao', 'uy tín'], kind: 'ding', label: 'chính hãng / an toàn' },
  { terms: ['chỉ còn', 'cuối cùng', 'hết hạn', 'đếm ngược', 'sắp hết', 'duy nhất hôm nay'], kind: 'ticktock', label: 'chỉ còn / sắp hết' },
  { terms: ['tin nóng', 'mới nhất', 'thông báo', 'cập nhật', 'vừa xảy ra'], kind: 'notify', label: 'tin nóng' },
  { terms: ['camera', 'ghi lại', 'chụp', 'quay lại'], kind: 'shutter', label: 'camera ghi lại' },
  { terms: ['lao dốc', 'rớt giá', 'giảm mạnh', 'sụt giảm', 'tụt'], kind: 'drop', label: 'giảm mạnh' },
  { terms: ['tăng vọt', 'tăng mạnh', 'phi mã', 'leo thang', 'tăng gấp'], kind: 'riser-short', label: 'tăng vọt' },
  { terms: ['hồi hộp', 'bí mật', 'sự thật', 'bí ẩn'], kind: 'heartbeat', label: 'hồi hộp / sự thật' },
  { terms: ['đúng cách', 'làm đúng', 'hoàn hảo', 'xong rồi', 'chuẩn rồi'], kind: 'success', label: 'làm đúng / xong' },
  { terms: ['lột xác', 'biến hoá', 'biến hóa', 'khác hẳn', 'thay đổi hẳn', 'kỳ diệu'], kind: 'magic', label: 'thay đổi hẳn' },
  { terms: ['thành quả', 'kết quả là', 'kết quả đây'], kind: 'tada', label: 'khoe thành quả' },
  { terms: ['nâng cấp', 'lên đời', 'gấp đôi', 'gấp ba', 'xịn hơn'], kind: 'level-up', label: 'nâng cấp' },
  { terms: ['nhắn tin', 'tin nhắn', 'inbox', 'bình luận', 'comment'], kind: 'message', label: 'nhắn tin / bình luận' },
  { terms: ['tìm kiếm', 'gõ tìm', 'lên mạng tìm', 'search'], kind: 'typing', label: 'tìm kiếm' },
  { terms: ['bấm nút', 'nhấn nút', 'bật nút', 'gạt nút', 'công tắc', 'cắm điện'], kind: 'click', label: 'bấm nút' },
  { terms: ['giọt', 'nhỏ giọt', 'serum', 'tinh chất', 'cấp ẩm', 'dưỡng ẩm', 'xịt khoáng', 'nước hoa hồng'], kind: 'water-drop', label: 'giọt nước / dưỡng ẩm' },
  { terms: ['sấy', 'sấy tóc', 'sấy khô', 'máy sấy', 'luồng gió', 'thổi'], kind: 'wind', label: 'sấy / gió' },
]

const MONEY_UNIT = new Set(['k', 'nghìn', 'ngàn', 'triệu', 'tr', 'tỷ', 'tỉ', 'đ', 'đồng', 'vnd', 'vnđ', 'usd', '$', 'củ', 'lít'])
/** «199k», «2tr», «500.000đ», «1,5 triệu», «$20» trong một chữ */
// (0.9.5) cả giá viết gọn «1tr2», «9k5» và giá che «1xxx» (Lưu ý chữ & giọng đọc)
const PRICE_TOKEN = /^(?:\$?\d+(?:[.,]\d+)*(?:k|tr|đ|d|vnd|vnđ|usd|\$|triệu|nghìn|ngàn|tỷ|củ)(?:\d{1,3})?|\d+x{2,})$/u
const PCT_TOKEN = /^-?\d+(?:[.,]\d+)?%$/u

const norm = (w: string): string =>
  w
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}%$]/gu, '')

/** chữ thứ i (và chữ sau) có phải số tiền không */
function priceAt(ws: string[], i: number): boolean {
  const w = ws[i]
  if (PRICE_TOKEN.test(w)) return true
  return /^\d+(?:[.,]\d+)*$/.test(w) && MONEY_UNIT.has(ws[i + 1] ?? '')
}

/** (0.17) tìm cụm chữ có nghĩa trong một chuỗi chữ: cụm dài khớp trước, mỗi chữ chỉ tính một lần. `price` = khớp cả số tiền (199k, 2 triệu) */
export function scanTerms<K extends string>(words: string[], entries: readonly { kind: K; terms: readonly string[]; notNext?: readonly string[]; notPrev?: readonly string[]; price?: boolean }[]): { word: number; kind: K }[] {
  const ws = words.map(norm)
  // hết câu hoặc hết vế thì không nối sang cụm sau: «…không. Nên…» không phải «không nên»
  const stops = words.map((w) => /[.,!?;:…]$/.test(w))
  const all = entries.flatMap((e) => e.terms.map((t) => ({ e, parts: t.normalize('NFC').toLowerCase().split(/\s+/) }))).sort((a, b) => b.parts.length - a.parts.length)
  const out: { word: number; kind: K }[] = []
  for (let i = 0; i < ws.length; ) {
    const hit = all.find(({ e, parts }) => parts.every((p, k) => ws[i + k] === p && (k === parts.length - 1 || !stops[i + k])) && !e.notNext?.includes(ws[i + parts.length] ?? '') && !e.notPrev?.includes(ws[i - 1] ?? ''))
    const money = hit ? undefined : priceAt(ws, i) ? entries.find((e) => e.price) : undefined
    if (hit ?? money) out.push({ word: i, kind: (hit?.e ?? money!).kind })
    i += hit ? hit.parts.length : money && MONEY_UNIT.has(ws[i + 1] ?? '') ? 2 : 1
  }
  return out
}

/**
 * Chữ nào hợp tiếng gì (theo thứ tự chữ). Ưu tiên: luật ghi chú → luật Claude → từ điển; mỗi chữ một tiếng,
 * cụm dài khớp trước. `skip` = tiếng trong từ điển không hợp không khí video này (người dùng dặn hoặc Claude chọn thì vẫn giữ).
 */
export function matchCues(words: string[], rules: SfxRule[] = [], skip: readonly FxKind[] = []): { word: number; kind: CueSfx; prio: number; why: string }[] {
  const ws = words.map(norm)
  const fws = words.map((w) => foldText(w).replace(/[^a-z0-9%$]/g, ''))
  const out: { word: number; kind: CueSfx; prio: number; why: string }[] = []
  const taken = new Set<number>()
  const at = (i: number, term: string, fold: boolean): number => {
    const parts = (fold ? foldText(term) : term.normalize('NFC').toLowerCase()).split(/\s+/).filter(Boolean)
    const src = fold ? fws : ws
    if (!parts.length || i + parts.length > src.length) return 0
    for (let k = 0; k < parts.length; k++) if (src[i + k] !== parts[k]) return 0
    return parts.length
  }
  const scan = (terms: string[], kind: CueSfx, prio: number, why: string, o: { fold?: boolean; price?: boolean; notNext?: string[] } = {}): void => {
    const sorted = [...terms].sort((a, b) => b.split(/\s+/).length - a.split(/\s+/).length)
    for (let i = 0; i < ws.length; i++) {
      if (taken.has(i)) continue
      let hit = 0
      for (const t of sorted) {
        hit = at(i, t, o.fold === true)
        if (hit) break
      }
      if (hit && o.notNext?.includes(ws[i + hit] ?? '')) hit = 0
      if (!hit && o.price && priceAt(ws, i)) hit = MONEY_UNIT.has(ws[i + 1] ?? '') ? 2 : 1
      if (!hit && o.price && kind === 'coin' && PCT_TOKEN.test(ws[i])) hit = 1
      if (!hit) continue
      out.push({ word: i, kind, prio, why })
      for (let k = 0; k < hit; k++) taken.add(i + k)
      i += hit - 1
    }
  }
  for (const r of rules.filter((x) => x.by === 'notes')) scan(r.terms, r.kind, 3, `theo ghi chú: «${r.terms.slice(0, 3).join(', ')}»`, { fold: r.fold, price: r.price })
  for (const r of rules.filter((x) => x.by === 'claude')) scan(r.terms, r.kind, 2, `Claude chọn: «${r.terms[0]}»`, { fold: true, price: r.price })
  for (const e of SFX_LEXICON) if (!skip.includes(e.kind)) scan(e.terms, e.kind, 1, e.label, { notNext: e.notNext, price: e.kind === 'cash' || e.kind === 'coin' })
  return out.sort((a, b) => a.word - b.word)
}

/**
 * Chọn chỗ đặt tiếng trong một đoạn lời có mốc thời gian (giây). Giãn cách để không dày đặc:
 *  - «nhiều»: cách ≥ 1 s, tối đa ~1 tiếng / 2,5 s · «vừa»: ≥ 1,6 s, ~1 / 4 s · «ít»: chỉ luật ghi chú + tối đa 2 tiếng.
 *  - cùng một tiếng cách nhau ≥ 3 s (luật ghi chú được lặp sát hơn: ≥ 1,5 s).
 */
export function sfxCues(words: { t: string; s: number }[], o: { rules?: SfxRule[]; level: CueLevel; skip?: readonly FxKind[] }): SfxCue[] {
  if (!words.length) return []
  const all = matchCues(
    words.map((w) => w.t),
    o.rules,
    o.skip,
  )
  const span = Math.max(1, words[words.length - 1].s - words[0].s)
  const gap = o.level === 'more' ? 1 : o.level === 'normal' ? 1.6 : 2.5
  const max = o.level === 'less' ? 2 : Math.max(1, Math.ceil(span / (o.level === 'more' ? 2.5 : 4)))
  const pool = o.level === 'less' ? all.filter((c) => c.prio >= 2 || c.kind === 'cash') : all
  const picked: typeof all = []
  // ưu tiên cao trước, trong cùng mức thì sớm trước
  for (const c of [...pool].sort((a, b) => b.prio - a.prio || a.word - b.word)) {
    if (picked.length >= max) break
    const t = words[c.word].s
    if (picked.some((p) => Math.abs(words[p.word].s - t) < gap)) continue
    const sameGap = c.prio >= 3 ? 1.5 : 3
    if (picked.some((p) => p.kind === c.kind && Math.abs(words[p.word].s - t) < sameGap)) continue
    picked.push(c)
  }
  return picked.sort((a, b) => a.word - b.word).map((c) => ({ word: c.word, kind: c.kind, gain: GAIN[c.kind] * (o.level === 'less' ? 0.8 : 1), why: c.why }))
}

/** tiếng hợp một dòng chữ trên màn hình (VD «199K RẺ ĐIÊNG» → ka-ching); null = không có gì đặc biệt */
export function textCueKind(text: string, rules: SfxRule[] = [], skip: readonly FxKind[] = []): CueSfx | null {
  const ws = text.split(/\s+/).filter(Boolean)
  const m = matchCues(ws, rules, skip)
  if (!m.length) return null
  return [...m].sort((a, b) => b.prio - a.prio)[0].kind
}

/** tên tiếng người dùng hay gõ trong ghi chú (bỏ dấu) → tiếng */
const SOUND_WORDS: [RegExp, CueSfx][] = [
  [/\b(tien|ka ?ching|thu ngan|cash|ting ting|tinh tien)\b/, 'cash'],
  [/\b(xu|dong xu|coin)\b/, 'coin'],
  [/\b(no|boom|bum|bung)\b/, 'boom'],
  [/\b(hit|dap|nen|bop)\b/, 'hit'],
  [/\b(coi|bao dong|alarm|canh bao)\b/, 'alarm'],
  [/\b(sai|buzzer|tach|error)\b/, 'wrong'],
  [/\b(ding|chuong|ting)\b/, 'ding'],
  [/\b(tich tac|dong ho|dem nguoc)\b/, 'ticktock'],
  [/\b(chup|may anh|shutter)\b/, 'shutter'],
  [/\b(tim dap|nhip tim|hoi hop)\b/, 'heartbeat'],
  [/\b(lap lanh|sparkle|phep thuat)\b/, 'sparkle'],
  [/\b(thong bao|noti|notification)\b/, 'notify'],
]
/** chủ đề người dùng hay nhắc → danh sách chữ */
const TOPIC_WORDS: [RegExp, { terms: string[]; price?: boolean; fold?: boolean }][] = [
  [/\b(gia|tien|chi phi|sale|giam gia|khuyen mai|uu dai|mua|ban|chot don|dat hang)\b/, { terms: [...MONEY, ...BUY, ...DEAL], price: true }],
  [/\b(no|chay)\b/, { terms: ['nổ', 'phát nổ', 'vụ nổ', 'cháy', 'bốc cháy'] }],
  [/\b(qua|tang|mien phi|free)\b/, { terms: ['quà', 'quà tặng', 'tặng', 'tặng kèm', 'miễn phí', 'free', 'freeship'] }],
]

/**
 * Luật SFX trong ghi chú khi dựng: «khi nhắc đến giá có sfx tiền», «nói tới nổ thì chèn tiếng boom»,
 * «chỗ nào có chữ "sale" thì sfx đồng xu». Không nhận ra chủ đề quen thuộc → dùng nguyên cụm chữ (so khớp bỏ dấu).
 */
export function notesSfxRules(notes: string | undefined): SfxRule[] {
  const out: SfxRule[] = []
  for (const s of (notes ?? '').split(/[.!?\n;]+/)) {
    const f = foldText(s).replace(/[«»"“”']/g, ' ').replace(/\s+/g, ' ').trim()
    const m = /(?:nhac|noi|doc|de cap|co chu|xuat hien|co)\s+(?:den|toi|ve|chu)?\s*(.+?)\s+(?:thi\s+)?(?:co|dung|chen|them|cho|bat|phat|la)?\s*(?:sfx|tieng|am thanh|hieu ung am thanh|sound)\s+(.+)$/.exec(f)
    if (!m) continue
    const topic = m[1].replace(/^(den|toi|ve)\s+/, '').trim()
    const sound = SOUND_WORDS.find(([re]) => re.test(m[2]))?.[1]
    if (!sound || !topic) continue
    const known = TOPIC_WORDS.find(([re]) => re.test(topic))?.[1]
    if (known) out.push({ ...known, kind: sound, by: 'notes' })
    else {
      const terms = topic
        .split(/,|\bva\b|\bhoac\b|\//)
        .map((x) => x.trim())
        .filter((x) => x && x.split(' ').length <= 3)
      if (terms.length) out.push({ terms, kind: sound, fold: true, by: 'notes' })
    }
  }
  return out
}
