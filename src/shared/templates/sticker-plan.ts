/**
 * (0.17) CHỖ DÁN NHÃN DÁN. Đọc chữ trên hình và phụ đề của dự án đã xếp xong, tìm lúc lời nói có nghĩa hợp với một loại nhãn (nói quà
 * thì hộp quà, nói đẹp thì lấp lánh), chọn vài lúc đáng dán nhất rồi liệt kê các chỗ trống quanh khung chữ. Chỗ nào không đè lên mặt
 * người thì phần nhìn hình (`main/capcut/stickers.ts`) quyết. Hàm thuần.
 */
import { resolveLayout, textScale } from '../aspect'
import type { StickerRole } from '../capcut-stickers'
import type { Project, TextClip } from '../schema/project'
import { BUY, DEAL, MONEY, scanTerms } from './sfx-cues'
import type { SfxTone } from './sfx-plan'

const NOT = ['không', 'chưa', 'chẳng', 'chả', 'mất', 'thiếu', 'kém', 'hết']
/** `score`: ý rõ thì ưu tiên, ý chung chung (đẹp, phút) chỉ dán khi còn chỗ */
const WORDS: { kind: StickerRole; score: number; terms: string[]; notNext?: string[]; notPrev?: string[]; price?: boolean }[] = [
  { kind: 'warn', score: 5, terms: ['cảnh báo', 'nguy hiểm', 'nguy cơ', 'khẩn cấp', 'cẩn thận', 'coi chừng', 'nổ', 'phát nổ', 'vụ nổ', 'cháy nổ', 'sốc', 'chấn động', 'kinh hoàng', 'rò rỉ', 'báo động', 'tai nạn'], notNext: ['nhẹ'], notPrev: ['bùng'] },
  { kind: 'stop', score: 4, terms: ['đừng', 'không nên', 'tuyệt đối không', 'sai lầm', 'dừng lại', 'ngưng'] },
  { kind: 'announce', score: 4, terms: ['thông báo', 'tin nóng', 'mới nhất', 'cập nhật', 'ra mắt', 'công bố', 'chính thức', 'khai trương', 'mở bán', 'vừa xảy ra'] },
  { kind: 'sale', score: 5, terms: [...DEAL, 'giá sốc', 'giá hời'], notPrev: NOT },
  { kind: 'gift', score: 5, terms: ['quà', 'quà tặng', 'tặng', 'tặng kèm', 'miễn phí', 'free', 'freeship'], notPrev: NOT },
  { kind: 'money', score: 4, terms: [...MONEY, ...BUY], notNext: ['trị', 'như', 'đỡ'], price: true },
  { kind: 'idea', score: 4, terms: ['mẹo', 'bí quyết', 'bí mật', 'bật mí', 'gợi ý', 'mách'] },
  { kind: 'love', score: 3, terms: ['yêu', 'mê', 'mê luôn', 'ưng', 'ưng ý', 'cưng', 'đáng yêu', 'hài lòng'], notNext: ['cầu', 'tín', 'sảng'], notPrev: NOT },
  { kind: 'shine', score: 3, terms: ['đẹp', 'xinh', 'bóng mượt', 'mềm mượt', 'mượt', 'mịn', 'lấp lánh', 'rạng rỡ', 'căng bóng', 'sáng bóng', 'sạch bong', 'lột xác', 'khác hẳn', 'bồng bềnh', 'vào nếp', 'sang trọng'], notPrev: NOT },
  { kind: 'yum', score: 3, terms: ['ngon', 'ngon miệng', 'giòn', 'giòn rụm', 'thơm lừng', 'đậm đà'], notPrev: NOT },
  { kind: 'check', score: 3, terms: ['chính hãng', 'an toàn', 'đạt chuẩn', 'bảo hành', 'yên tâm', 'đúng cách', 'uy tín'], notPrev: NOT },
  { kind: 'fire', score: 3, terms: ['cháy', 'bốc cháy', 'lửa', 'ngọn lửa', 'hỏa hoạn', 'bỏng'], notNext: ['hàng'] },
  { kind: 'flower', score: 2, terms: ['hoa', 'bông hoa', 'mùa xuân', 'thơm', 'hương thơm'], notNext: ['hồng', 'quả', 'văn', 'mắt', 'tiêu', 'lừng'], notPrev: ['nước', 'tinh'] },
  { kind: 'sun', score: 2, terms: ['nắng', 'nắng nóng', 'mùa hè', 'buổi sáng', 'mặt trời'] },
  { kind: 'music', score: 2, terms: ['bài hát', 'giai điệu', 'âm nhạc', 'karaoke'] },
  { kind: 'ask', score: 2, terms: ['vì sao', 'tại sao', 'bao nhiêu', 'có biết', 'thế nào'] },
  { kind: 'clock', score: 2, terms: ['phút', 'giây', 'đồng hồ', 'hẹn giờ', 'thời gian', 'chỉ còn', 'đếm ngược'] },
]
const SCORE = new Map(WORDS.map((w) => [w.kind, w.score]))
/** đang kể tai nạn mà dán tim, hoa, chân mèo thì lạc */
const SERIOUS: StickerRole[] = ['warn', 'announce', 'money', 'fire', 'clock', 'ask', 'emph']
/** không có chữ nào rõ nghĩa thì điểm xuyết theo không khí video */
const DECOR: Record<SfxTone, StickerRole[]> = { soft: ['shine', 'emph', 'flower', 'love'], bright: ['emph', 'announce', 'shine'], tense: ['announce', 'warn', 'emph'] }

/** khung chữ nhật theo tỉ lệ khung hình (0–1) */
export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}
export const meets = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1

/** chỗ một dòng chữ chiếm trên hình, ước theo cỡ chữ và số dòng */
export function textArea(c: TextClip, p: Pick<Project, 'settings'>): Box {
  const { width: W, height: H, aspectRatio } = p.settings
  const tf = resolveLayout(aspectRatio, 'contain', c.transform, c.formatOverrides).transform
  const k = textScale(W, H) * tf.scale
  const em = c.style.uppercase ? 0.66 : 0.55
  const room = c.style.maxWidth * W
  let px = c.style.fontSize * k
  const wide = (): number => c.text.length * em * px
  while (c.style.maxLines && Math.ceil(wide() / room) > c.style.maxLines && px > c.style.fontSize * k * 0.55) px *= 0.95
  const pad = (c.style.background?.padding ?? 0) * textScale(W, H)
  const w = Math.min(room, wide()) + pad * 2
  const h = Math.max(1, Math.ceil(wide() / room)) * px * c.style.lineHeight + pad * 2
  return { x0: tf.x - w / 2 / W, y0: tf.y - h / 2 / H, x1: tf.x + w / 2 / W, y1: tf.y + h / 2 / H }
}

export interface StickerCue {
  role: StickerRole
  /** giây trên video */
  at: number
  until: number
  /** cụm chữ đã khớp, hoặc «điểm xuyết» */
  why: string
  score: number
}

const texts = (p: Project): TextClip[] =>
  p.tracks
    .filter((t) => t.type === 'text' && !t.hidden)
    .flatMap((t) => t.clips.filter((c): c is TextClip => c.type === 'text' && c.enabled && !!c.text.trim()))
    .sort((a, b) => a.start - b.start)
/** chữ đang hiện trong một khoảng giây */
export const shownText = (p: Project, from: number, to: number): { clip: TextClip; box: Box }[] =>
  texts(p)
    .filter((c) => c.start / 1e6 < to && (c.start + c.duration) / 1e6 > from)
    .map((clip) => ({ clip, box: textArea(clip, p) }))

const SHOW = 2.2
/** các lúc có thể dán, theo thứ tự thời gian */
export function stickerCues(p: Project, o: { tone: SfxTone; has(role: StickerRole): boolean }): StickerCue[] {
  const total = Math.max(0, ...p.tracks.flatMap((t) => (t.type === 'video' ? t.clips.map((c) => (c.start + c.duration) / 1e6) : [])))
  const ok = (r: StickerRole): boolean => o.has(r) && (o.tone !== 'tense' || SERIOUS.includes(r))
  const entries = WORDS.filter((w) => ok(w.kind))
  const all = texts(p)
  const out: StickerCue[] = []
  const push = (role: StickerRole, at: number, end: number, why: string, score: number): void => {
    const until = Math.min(total - 0.05, Math.max(at + 1.2, end))
    if (until - at >= 0.9) out.push({ role, at, until, why, score })
  }
  // lời nói: nối các cụm phụ đề lại vì một ý hay bị cắt giữa hai cụm
  const said = all.filter((c) => c.kind === 'subtitle').flatMap((c) => {
    const ws = c.text.split(/\s+/).filter(Boolean)
    const known = c.words?.length === ws.length ? c.words : null
    return ws.map((t, i) => ({ t, s: (c.start + (known ? known[i].start : (c.duration * i) / ws.length)) / 1e6 }))
  })
  for (const m of scanTerms(said.map((w) => w.t), entries)) push(m.kind, said[m.word].s, said[m.word].s + SHOW, said[m.word].t, SCORE.get(m.kind)!)
  // chữ trên hình: hiện cùng dòng chữ, chậm hơn một nhịp để mắt đọc chữ trước
  for (const c of all.filter((x) => x.kind !== 'subtitle')) {
    const at = c.start / 1e6 + 0.35
    const end = Math.min((c.start + c.duration) / 1e6, at + 3)
    const ws = c.text.split(/\s+/).filter(Boolean)
    const m = scanTerms(ws, entries).sort((a, b) => SCORE.get(b.kind)! - SCORE.get(a.kind)!)[0]
    if (m) push(m.kind, at, end, ws[m.word], SCORE.get(m.kind)! + 0.5)
    else if (c.style.background && c.duration > 1.6e6 && c.text.length > 8) for (const [i, r] of DECOR[o.tone].filter(ok).entries()) push(r, at, end, 'điểm xuyết', 1 - i * 0.1)
  }
  return out.sort((a, b) => a.at - b.at)
}

/** giữ lại vài lúc đáng dán: ý rõ trước, cách nhau cho hình thở, một loại không lặp sát nhau, điểm xuyết thì mỗi video một kiểu */
export function pickCues(cues: StickerCue[], o: { total: number; tone: SfxTone; seed: number }): StickerCue[] {
  const max = Math.min(6, Math.max(1, Math.round(o.total / { soft: 6, bright: 8, tense: 12 }[o.tone])))
  const decor = [...new Set(cues.filter((c) => c.score <= 1).map((c) => c.role))]
  const lead = decor.length ? decor[o.seed % decor.length] : null
  const rank = (c: StickerCue): number => c.score + (c.role === lead && c.score <= 1 ? 0.5 : 0)
  const kept: StickerCue[] = []
  for (const c of [...cues].sort((a, b) => rank(b) - rank(a) || a.at - b.at)) {
    if (kept.length >= max) break
    // điểm xuyết chỉ để lấp video còn trống, tối đa hai chỗ
    if (c.score <= 1 && (kept.length >= Math.ceil(max / 2) || kept.filter((k) => k.score <= 1).length >= 2 || kept.some((k) => k.role === c.role && decor.length > 1))) continue
    if (kept.filter((k) => k.role === c.role).length >= 2) continue
    if (kept.some((k) => Math.abs(k.at - c.at) < 3.5 || (c.at < k.until + 0.3 && k.at < c.until + 0.3) || (k.role === c.role && Math.abs(k.at - c.at) < 9))) continue
    kept.push(c)
  }
  return kept.sort((a, b) => a.at - b.at)
}

export interface Seat {
  /** tâm phần nhìn thấy được của nhãn */
  x: number
  y: number
  side: 'left' | 'right'
  /** càng nhỏ càng nên dán; phần nhìn hình cộng thêm điểm phạt nếu chỗ này có mặt người hoặc rối */
  cost: number
}

/** các chỗ dán được: mép trên khung chữ, góc trên khung hình, hai bên hình; đã bỏ chỗ đè lên chữ */
export function seatsFor(o: { w: number; h: number; texts: Box[]; portrait: boolean; role: StickerRole; last?: 'left' | 'right' }): Seat[] {
  const { w, h } = o
  const out: Seat[] = []
  const add = (side: Seat['side'], x: number, y: number, cost: number): void => {
    const box = { x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 }
    // chữ được lấn một mép mỏng, coi như dán lên viền khung chữ
    const near = { x0: box.x0, x1: box.x1, y0: box.y0, y1: box.y1 - h * 0.12 }
    if (box.x0 < 0.02 || box.x1 > 0.98 || box.y0 < (o.portrait ? 0.09 : 0.05) || box.y1 > 0.95 || o.texts.some((t) => meets(near, t))) return
    // cột nút tim, bình luận của TikTok
    const buttons = o.portrait && box.x1 > 0.86 && box.y1 > 0.5 ? 0.12 : 0
    out.push({ x, y, side, cost: cost + buttons + (o.last === side ? 0.1 : 0) })
  }
  const [left, right] = [0.04 + w / 2, 0.96 - w / 2]
  // khung chữ to nhất đang hiện: dán vào hai góc trên của nó
  const main = [...o.texts].sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))[0]
  if (main) {
    const y = main.y0 - h * 0.38
    add('left', Math.max(left, main.x0 + w * 0.3), y, 0)
    add('right', Math.min(right, main.x1 - w * 0.3), y, 0)
  }
  // nét nhấn chỉ có nghĩa khi bám vào chữ
  if (o.role === 'emph') return out
  for (const [y, cost] of o.portrait ? ([[0.12 + h / 2, 0.14], [0.32, 0.12], [0.46, 0.16]] as const) : ([[0.08 + h / 2, 0.08], [0.45, 0.16]] as const)) {
    add('left', left, y, cost)
    add('right', right, y, cost)
  }
  return out
}
