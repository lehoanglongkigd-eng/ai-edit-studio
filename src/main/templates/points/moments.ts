/**
 * (0.17) CẮT LIVESTREAM: trong lời đã nghe được, chọn ra những đoạn đáng làm thành video ngắn. Mỗi video là một chuyện trọn vẹn (một sản phẩm,
 * một tính năng, một câu hỏi của khách), mở đầu bằng câu mạnh nhất, giữ nguyên giọng thật. Claude chọn đoạn và chép lời, app căn lại vào đúng
 * chữ. Chưa nối Claude thì app tự lấy những khúc nói liền mạch nhất.
 */
import { createHash } from 'node:crypto'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { foldText } from '@shared/music-mood'
import { shortTitle } from '@shared/templates/own-script'
import { claudeClient } from '../../brain/claude/client'
import { textSimilarity } from '../../brain/index/asr-guard'
import { acceptFix, dropRepeatedTakes, snapToWords, usableChunk, type BrainCache, type BrainClaude, type SpeechClip, type SpeechSeg } from '../editor'

export interface MomentAsk {
  /** muốn lấy đoạn nói về gì; trống = app tự chọn */
  topic: string
  /** chủ đề riêng từng video, thiếu hoặc trống = tự chọn */
  topics?: string[]
  notes?: string
  /** cách làm của video mẫu */
  guide?: string[]
  /** mỗi video dài chừng này giây */
  sec: number
  count: number
  clips: SpeechClip[]
}
/** một video cắt từ livestream */
export interface Moment {
  about: string
  kicker: string
  headline: string
  /** đoạn đầu là câu mở màn, các đoạn sau theo thứ tự nói */
  segments: SpeechSeg[]
  sec: number
  by: 'claude' | 'rules'
}

/** lời dài hơn chừng này chữ cái thì chia ra nhiều lượt đọc (một tiếng nói liền là khoảng 60 nghìn) */
export const READ_MAX = 90_000
const MIN_PART = 0.8
const r2 = (v: number): number => Math.round(v * 100) / 100
const total = (segs: { in: number; out: number }[]): number => r2(segs.reduce((a, s) => a + s.out - s.in, 0))
const toks = (s: string): string[] => foldText(s).split(/[^a-z0-9]+/).filter(Boolean)
type Word = { t: string; s: number; e: number }
const wordsOf = (c: SpeechClip): Word[] => c.transcript.filter(usableChunk).flatMap((x) => x.words)

/**
 * Lời chép bắt đầu và kết thúc ở chữ nào trong lời nghe được (hàm thuần): dò bốn chữ ở mỗi đầu, ưu tiên chỗ gần mốc giây đã cho. Hai lần nghe
 * ra khác nhau vài chữ ở giữa cũng không sao, miễn hai mép khớp.
 */
export function quoteEdges(words: Word[], from: number, to: number, quote: string, o: { reach?: number; pull?: number } = {}): { a: number; b: number } | null {
  const { reach = 6, pull = 0.12 } = o
  const q = toks(quote)
  if (!q.length) return null
  const w = words.filter((x) => x.e > from - reach - 4 && x.s < to + reach + 4).flatMap((x) => toks(x.t).map((k) => ({ k, s: x.s, e: x.e })))
  const edge = (want: string[], dir: 1 | -1, near: number, lo: number, hi: number): number => {
    let [best, top] = [-1, 0]
    for (let i = 0; i < w.length; i++) {
      const at = dir > 0 ? w[i].s : w[i].e
      if (at < lo || at > hi) continue
      const hit = want.reduce((a, k, j) => a + (w[i + dir * j]?.k === k ? (j ? 1 : 1.5) : 0), 0)
      const score = hit - pull * Math.abs(at - near)
      if (hit >= Math.min(2, 1.5 * want.length) && score > top) [best, top] = [i, score]
    }
    return best
  }
  const i = edge(q.slice(0, 4), 1, from, from - reach, to + 1)
  const j = i < 0 ? -1 : edge(q.slice(-4).reverse(), -1, to, w[i].e, to + reach)
  if (j < i || i < 0) return null
  const said = w.slice(i, j + 1).map((x) => x.k).join(' ')
  return textSimilarity(said, q.join(' ')) >= 0.55 ? { a: w[i].s, b: w[j].e } : null
}

// ───────── lời nghe được → lời đưa cho Claude ─────────

interface Line {
  clipId: string
  from: number
  to: number
  text: string
}
/** gộp các câu ngắn nói liền nhau thành dòng chừng mười giây, đỡ tốn chữ cho mốc giây (hàm thuần) */
export function linesOf(c: SpeechClip, maxSec = 12): Line[] {
  const out: Line[] = []
  for (const x of c.transcript) {
    if (!usableChunk(x)) continue
    const last = out[out.length - 1]
    if (last && x.in - last.to < 0.8 && x.out - last.from <= maxSec) {
      last.to = x.out
      last.text += ` ${x.text.trim()}`
    } else out.push({ clipId: c.id, from: x.in, to: x.out, text: x.text.trim() })
  }
  return out
}

/** chia cả bản ghi thành các phần vừa một lượt đọc; hai phần sát nhau gối lên nhau một phút kẻo cắt đôi một chuyện (hàm thuần) */
export function readParts(lines: Line[], max = READ_MAX): Line[][] {
  const out: Line[][] = []
  let cur: Line[] = []
  let size = 0
  for (const x of lines) {
    if (cur.length && size + x.text.length > max) {
      out.push(cur)
      const end = cur[cur.length - 1]
      cur = cur.filter((y) => y.clipId === end.clipId && y.to > end.to - 60)
      size = cur.reduce((a, y) => a + y.text.length, 0)
    }
    cur.push(x)
    size += x.text.length
  }
  return cur.length ? [...out, cur] : out
}

const clock = (sec: number): string => (sec < 90 ? `${Math.round(sec)} giây` : `${Math.round(sec / 60)} phút`)

const PartSchema = z.object({
  clip: z.string().describe('mã clip, VD c3'),
  from: z.number().describe('giây bắt đầu trong clip'),
  to: z.number().describe('giây kết thúc trong clip'),
  say: z.string().describe('chép NGUYÊN VĂN lời giữ lại, từ chữ đầu tới chữ cuối, đúng như lời đã cho; app căn mốc theo chữ này'),
  fixed: z.string().describe('đúng đoạn «say» nhưng sửa chữ máy nghe sai và thêm dấu câu, dùng làm phụ đề; giữ nguyên ý, thứ tự, số chữ và mọi con số'),
})
const CutSchema = z.object({
  video: z.number().int().describe('làm cho video thứ mấy trong danh sách CHỦ ĐỀ RIÊNG; video tự chọn thì 0'),
  about: z.string().describe('video này nói chuyện gì, tối đa 50 ký tự, VD «Nồi 8 lít chiên một lần hai con gà»'),
  kicker: z.string().describe('nhãn 1–3 chữ IN HOA hợp với tít, VD «THỬ LIỀN», «MẸO HAY», «HỎI ĐÁP»; tối đa 16 ký tự'),
  headline: z.string().describe('tít trong hộp chữ lúc mở đầu: 4–9 chữ, tối đa 42 ký tự, đúng điều có trong video'),
  score: z.number().int().describe('1–10: người đang lướt có dừng lại và xem hết không'),
  parts: z.array(PartSchema).describe('phần tử đầu là câu mở màn, các phần sau theo thứ tự thời gian'),
})
export const MomentsSchema = z.object({ cuts: z.array(CutSchema) })
type Cut = z.infer<typeof CutSchema>

const topicOf = (a: MomentAsk, i: number): string => a.topics?.[i]?.trim() ?? ''

export function momentsPrompt(a: MomentAsk, lines: Line[], part?: { at: number; of: number; most: number }): string {
  const n = part?.most ?? a.count
  const own = Array.from({ length: a.count }, (_, i) => topicOf(a, i))
  const names = new Map(a.clips.map((c) => [c.id, c]))
  const heard: string[] = []
  let clip = ''
  for (const x of lines) {
    if (x.clipId !== clip) {
      clip = x.clipId
      const c = names.get(clip)
      heard.push(`[${clip}] ${c?.name ?? ''}, dài ${clock(c?.durationSec ?? 0)}`)
    }
    heard.push(`${x.from.toFixed(1)}–${x.to.toFixed(1)}: ${x.text}`)
  }
  return [
    `Bạn cắt clip ngắn từ livestream cho một kênh TikTok tiếng Việt. Dưới đây là lời máy nghe được trong bản ghi${part ? ` (phần ${part.at + 1} trên ${part.of} phần)` : ''}, kèm mốc giây. Hãy chọn ${part ? `tối đa ${n}` : n} video, mỗi video khoảng ${Math.round(a.sec)} giây lời thật của người đang live. App giữ nguyên giọng thật, tự ghép các đoạn bạn chọn rồi thêm tít, phụ đề, nhạc.`,
    '',
    `NGƯỜI DỰNG MUỐN LẤY: ${a.topic.trim() || 'những đoạn đáng xem nhất'}`,
    ...(own.some(Boolean) ? ['CHỦ ĐỀ RIÊNG (ghi số thứ tự vào «video», phải tìm đúng đoạn nói chuyện đó; không có thì bỏ video đó, đừng lấy đại):', ...own.map((t, i) => `- Video ${i + 1}: ${t || 'tự chọn (ghi video = 0)'}`)] : []),
    `GHI CHÚ CỦA NGƯỜI DỰNG: ${a.notes?.trim() || '(không có)'}`,
    ...(a.guide?.length ? ['CÁCH LÀM CỦA VIDEO MẪU (học nhịp và cách mở đầu, ghi chú của người dựng được ưu tiên hơn):', ...a.guide.map((x) => `- ${x}`)] : []),
    '',
    'LỜI NGHE ĐƯỢC:',
    ...heard,
    '',
    'Cách chọn:',
    '- Mỗi video là MỘT chuyện trọn vẹn: một sản phẩm, một tính năng, một lần làm thử, hoặc một câu hỏi của khách được trả lời xong. Người chưa xem livestream vẫn hiểu ngay đang nói món gì.',
    '- Phần đầu tiên là câu mở màn dài 2–6 giây, khiến người đang lướt dừng lại: lợi ích nói thẳng, con số, câu hỏi khách hay hỏi, điều bất ngờ. Câu này có thể nằm ở giữa hay cuối khúc nói; các phần sau không lấy lại nó.',
    '- Các phần sau theo đúng thứ tự thời gian và nghe liền một mạch: vấn đề, giải thích hoặc làm thử, rồi kết quả. Phần cuối phải hết ý, không dừng ở chữ lửng.',
    '- Mỗi phần bắt đầu và kết thúc ở ranh giới câu. Người ta nói liền mạch thì giữ một phần dài, chỉ cắt để bỏ chỗ thừa.',
    '- Bỏ: chào người mới vào, đọc tên hay bình luận không liên quan, cảm ơn thả tim, giục chốt đơn, khoảng chờ, chỗ nói vấp, câu nói lại lần hai.',
    '- Giá, mã giảm, số lượng còn lại chỉ đúng trong buổi live nên bỏ, trừ khi người dựng dặn giữ.',
    '- Các video khác hẳn nhau: khác sản phẩm hoặc khác tính năng, câu mở màn khác, không dùng chung đoạn nào.',
    '- Máy nghe hay sai chính tả. Đoạn hay mà chữ sai thì vẫn lấy, chép y nguyên vào «say» và sửa ở «fixed» theo ngữ cảnh: tiếng Việt đúng dấu, tên hàng và tên hãng viết đúng.',
    '- Con số nghe vô lý so với ngữ cảnh (nồi chiên 50 phút trở mặt một lần) là máy nghe nhầm: phụ đề sẽ sai theo, nên tránh câu đó.',
    '- Tít chỉ hứa điều có thật trong lời, không tự thêm con số hay công dụng.',
    `- Lời không đủ cho ${n} video khác nhau thì trả ít hơn, đừng lặp lại.`,
    '- Chỉ dùng lời có trong bản ghi, không bịa.',
  ].join('\n')
}

// ───────── câu trả lời → các đoạn đã căn đúng chữ ─────────

/** bỏ khỏi [a, b] những khoảng đã lấy */
function minus(a: number, b: number, used: { in: number; out: number }[]): { a: number; b: number }[] {
  let left = [{ a, b }]
  for (const u of used) left = left.flatMap((x) => (u.out <= x.a + 0.05 || u.in >= x.b - 0.05 ? [x] : [{ a: x.a, b: u.in }, { a: u.out, b: x.b }].filter((y) => y.b - y.a >= MIN_PART)))
  return left
}

/** các phần Claude chọn cho một video → đoạn đúng mép chữ, không lặp, không dài quá (hàm thuần) */
export function cleanParts(parts: z.infer<typeof PartSchema>[], clips: SpeechClip[], sec: number): SpeechSeg[] {
  const segs: SpeechSeg[] = []
  for (const p of parts) {
    const clip = clips.find((c) => c.id === p.clip.trim())
    if (!clip) continue
    const [from, to] = [Math.max(0, Math.min(p.from, p.to)), Math.max(p.from, p.to)]
    const al = quoteEdges(wordsOf(clip), from, to, p.say)
    const sn = al ? snapToWords(clip, al.a, al.b, 0) : snapToWords(clip, from, to)
    if (!sn || sn.out - sn.in < MIN_PART) continue
    const free = minus(sn.in, sn.out, segs.filter((s) => s.clipId === clip.id))
    const whole = free.length === 1 && free[0].a === sn.in && free[0].b === sn.out
    const shown = whole && al ? acceptFix(sn.text, p.fixed) : null
    if (whole) segs.push({ clipId: clip.id, in: sn.in, out: sn.out, text: sn.text, ...(shown ? { shown } : {}) })
    else
      for (const x of free) {
        const y = snapToWords(clip, x.a, x.b, 0)
        if (y && y.out - y.in >= MIN_PART) segs.push({ clipId: clip.id, in: y.in, out: y.out, text: y.text })
      }
  }
  if (!segs.length) return []
  // người bán hay nói đi nói lại một câu: giữ lần trọn nhất, riêng câu mở màn luôn giữ
  const rest = dropRepeatedTakes(segs.slice(1)).kept.filter((s) => dropRepeatedTakes([segs[0], s]).kept.length === 2 || s.text.length > segs[0].text.length * 2)
  const all = [segs[0], ...rest]
  while (all.length > 2 && total(all) > sec * 1.3 && total(all.slice(0, -1)) >= sec * 0.75) all.pop()
  return all
}

const overlap = (a: { clipId: string; in: number; out: number }[], b: { clipId: string; in: number; out: number }[]): number =>
  a.reduce((n, x) => n + b.reduce((m, y) => m + (x.clipId === y.clipId ? Math.max(0, Math.min(x.out, y.out) - Math.max(x.in, y.in)) : 0), 0), 0)

/** xếp các video Claude đề nghị vào đúng chỗ: video có chủ đề riêng trước, còn lại lấy điểm cao; hai video không dùng chung quá một phần tư lời (hàm thuần) */
export function seatMoments(found: (Moment & { video: number; score: number })[], a: Pick<MomentAsk, 'count' | 'topics'>): (Moment | null)[] {
  const seats: (Moment | null)[] = Array.from({ length: a.count }, () => null)
  const taken: Moment[] = []
  const own = (i: number): string => topicOf(a as MomentAsk, i)
  const pool = [...found].sort((x, y) => y.score - x.score)
  const take = (ok: (m: (typeof pool)[number]) => boolean): Moment | null => {
    const at = pool.findIndex((m) => ok(m) && taken.every((t) => overlap(m.segments, t.segments) < 0.25 * Math.min(m.sec, t.sec)))
    if (at < 0) return null
    const [{ video: _, score: __, ...m }] = pool.splice(at, 1)
    taken.push(m)
    return m
  }
  seats.forEach((_, i) => own(i) && (seats[i] = take((m) => m.video === i + 1)))
  seats.forEach((_, i) => own(i) || (seats[i] = take((m) => !own(m.video - 1))))
  return seats
}

// ───────── không có Claude ─────────

/** câu rao hàng: chỉ đúng trong buổi live, cắt ra thành clip thì vô duyên */
const PUSHY = /chot don|gio hang|comment|binh luan|tha tim|theo doi|sale|giam gia|trieu|ngan dong|uu dai|qua tang|tham khao|mua (giup|gium|dum)|tren (live|like)|gia tot/
/** câu nói được điều gì đó về món hàng: có con số kèm đơn vị, hay một điểm tiện */
const USEFUL = /\d ?(lit|do|phut|gio|kg|w|cm|che do|chuong trinh|mon|nguoi|lan|con|tang|lop)\b|khong can|khong phai|tu dong|tu bao|de (dang|ve sinh|lau|rua)|chong dinh|thao roi/
const SMALL_TALK = /(?<!\p{L})(?:(?:giúp|giùm|dùm|cho) (?:em|mình|anh chị|chị|anh|cả nhà)|(?:anh chị|chị|anh|cả nhà|mọi người)(?: mình| yêu)? ơi|ok không|rồi|đó|nè|nha|nhé|ha|ạ|á|dạ|luôn|em này)(?!\p{L})/giu

/** (hàm thuần) tít khi không có Claude: mệnh đề nói được nhiều điều nhất trong đoạn, bỏ tiếng đệm */
export function plainTitle(text: string, max = 42): string {
  const parts = text
    .split(/[.,;:!?]\s+|\s+(?=\p{Lu}\p{Ll})/u)
    .map((x) => x.replace(SMALL_TALK, ' ').replace(/\s+/g, ' ').replace(/^(?:và|thì|mà|nhưng|còn|tại vì|với lại|ví dụ)\s+/iu, '').trim())
    .filter((x) => x.split(' ').length > 2)
  const score = (x: string): number => {
    const [f, n] = [foldText(x), x.split(' ').length]
    return (USEFUL.test(f) ? 2 : 0) - (PUSHY.test(f) ? 3 : 0) + (n >= 4 && n <= 10 ? 1 : 0)
  }
  const best = parts.reduce((a, x) => (score(x) > score(a) ? x : a), parts[0] ?? text)
  const t = shortTitle(best, max)
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/** những khúc nói liền mạch, dài vừa số giây, có nhắc tới chủ đề thì được ưu tiên (hàm thuần) */
export function plainMoments(a: MomentAsk, want: string, taken: Moment[]): Moment | null {
  const about = new Set(toks(want).filter((x) => x.length > 1))
  let best: { score: number; lines: Line[]; clip: SpeechClip } | null = null
  for (const clip of a.clips) {
    const lines = linesOf(clip, 6)
    for (let i = 0; i < lines.length; i++) {
      let said = 0
      let j = i
      for (; j < lines.length && said < a.sec * 0.92 && (j === i || lines[j].from - lines[j - 1].to < 6); j++) said += lines[j].to - lines[j].from
      const part = lines.slice(i, j)
      if (said < Math.min(8, a.sec * 0.5)) continue
      const span = [{ clipId: clip.id, in: part[0].from, out: part[part.length - 1].to }]
      if (taken.some((t) => overlap(span, t.segments) > 1)) continue
      const words = part.flatMap((x) => toks(x.text))
      const dense = said / Math.max(1, span[0].out - span[0].in)
      const hits = about.size ? [...about].filter((k) => words.includes(k)).length / about.size : 0
      const fresh = new Set(words).size / Math.max(1, words.length)
      const share = (re: RegExp): number => part.filter((x) => re.test(foldText(x.text))).length / part.length
      const score = 3 * hits + dense + fresh + 0.8 * share(USEFUL) - 1.5 * share(PUSHY) + Math.min(1, said / a.sec) + (i === 0 || lines[i].from - lines[i - 1].to > 0.5 ? 0.3 : 0)
      if (!best || score > best.score) best = { score, lines: part, clip }
    }
  }
  if (!best) return null
  const { clip, lines } = best
  const segs: SpeechSeg[] = []
  for (const x of lines) {
    const sn = snapToWords(clip, x.from, x.to, 0.05)
    if (!sn) continue
    const last = segs[segs.length - 1]
    // nghỉ ngắn thì nối luôn, nghỉ lâu thì bỏ khoảng chờ
    if (last && sn.in - last.out < 0.9) Object.assign(last, { out: sn.out, text: `${last.text} ${sn.text}` })
    else segs.push({ clipId: clip.id, in: sn.in, out: sn.out, text: sn.text })
  }
  if (!segs.length) return null
  const title = want.trim() ? shortTitle(want.trim(), 42) : plainTitle(segs.map((s) => s.text).join('. '))
  return { about: title, kicker: '', headline: title, segments: segs, sec: total(segs), by: 'rules' }
}

// ───────── chọn ─────────

export interface MomentPlan {
  /** theo thứ tự video; ít hơn số video đã đặt khi lời không đủ */
  moments: Moment[]
  warnings: string[]
}

export async function pickMoments(ask: MomentAsk, o: { claude: BrainClaude | null; cache?: BrainCache; signal?: AbortSignal; say?(at: number, of: number): void }): Promise<MomentPlan> {
  const warnings: string[] = []
  const a = { ...ask, clips: ask.clips.filter((c) => c.transcript.some(usableChunk)) }
  if (!a.clips.length) throw new Error('Không nghe được lời nói nào trong clip. Kiểm tra lại clip có tiếng người nói không.')
  let seats: (Moment | null)[] = Array.from({ length: a.count }, () => null)
  if (!o.claude) warnings.push('Chưa kết nối Claude nên app lấy những khúc nói liền mạch nhất. Kết nối Claude để AI đọc lời và chọn đoạn hay.')
  else {
    const parts = readParts(a.clips.flatMap((c) => linesOf(c)))
    const found: (Moment & { video: number; score: number })[] = []
    let failed = ''
    for (const [k, lines] of parts.entries()) {
      o.say?.(k, parts.length)
      const part = parts.length > 1 ? { at: k, of: parts.length, most: Math.min(a.count + 1, Math.max(2, Math.ceil(a.count / parts.length) + 1)) } : undefined
      const content = momentsPrompt(a, lines, part)
      const key = `moments:${createHash('sha1').update(JSON.stringify([1, o.claude.model, content])).digest('hex').slice(0, 24)}`
      let cuts = (await o.cache?.get<Cut[]>(key)) ?? null
      if (!cuts) {
        try {
          const msg = await claudeClient(o.claude.apiKey).messages.parse(
            { model: o.claude.model, max_tokens: 20_000, thinking: { type: 'adaptive' }, output_config: { effort: 'medium', format: zodOutputFormat(MomentsSchema) }, messages: [{ role: 'user', content }] },
            { signal: o.signal },
          )
          o.claude.meter.add(msg.model, msg.usage)
          if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối')
          if (!msg.parsed_output) throw new Error('Claude trả về không đúng định dạng')
          cuts = msg.parsed_output.cuts
          await o.cache?.set(key, cuts)
        } catch (e) {
          if (o.signal?.aborted) throw e
          failed = (e as Error).message.split('\n')[0].slice(0, 120)
          continue
        }
      }
      for (const c of cuts) {
        const segments = cleanParts(c.parts, a.clips, a.sec)
        if (!segments.length || total(segments) < Math.min(6, a.sec * 0.35)) continue
        found.push({ about: c.about.trim().slice(0, 80), kicker: c.kicker.trim().slice(0, 24), headline: c.headline.trim().slice(0, 80) || shortTitle(segments[0].text, 42), segments, sec: total(segments), by: 'claude', video: c.video, score: c.score })
      }
    }
    if (failed) warnings.push(`Claude chưa đọc được ${parts.length > 1 ? 'một phần ' : ''}bản ghi (${failed})${found.length ? '' : ' nên app tự lấy những khúc nói liền mạch nhất'}.`)
    seats = seatMoments(found, a)
  }
  const missed = seats.flatMap((m, i) => (!m && topicOf(a, i) && o.claude ? [i] : []))
  if (missed.length) warnings.push(`Không thấy đoạn nào nói về ${missed.map((i) => `«${topicOf(a, i)}» (video ${i + 1})`).join(', ')}, nên ${missed.length > 1 ? 'các video đó' : 'video đó'} lấy đoạn khác.`)
  seats.forEach((m, i) => {
    if (!m) seats[i] = plainMoments(a, topicOf(a, i) || (o.claude ? '' : a.topic), seats.filter((x): x is Moment => Boolean(x)))
  })
  const moments = seats.filter((x): x is Moment => Boolean(x))
  if (!moments.length) throw new Error('Lời nói trong clip quá ít để cắt thành video.')
  return { moments, warnings }
}
