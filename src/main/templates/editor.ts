/**
 * CLAUDE CHỌN LỜI — thân «Giọng của mẫu» của Mẫu nhanh Thời sự. Nhận lời nói đã nghe được (whisper, có mốc từng chữ)
 * của các clip, Claude chọn các đoạn hay nhất nối thành một câu chuyện ăn với hook (kiểu các kênh hóng biến / săn sao),
 * và viết nhãn + tít cho khung tít nếu người dùng để trống. (0.9.6: bỏ chữ tóm ý từng đoạn — hay che mặt người nói.)
 *
 * Sau Claude, app tự kiểm tra lại: bỏ clip lạ, kẹp mốc vào độ dài clip, BẮT VÀO MÉP TỪ (không cắt giữa chữ), bỏ đoạn quá
 * ngắn / chồng nhau, cắt bớt khi dài quá mục tiêu. Không có Claude → chọn theo luật (đoạn lời rõ, dài, theo thứ tự quay).
 * Kết quả Claude được cache theo nội dung (lời + hook + tham số) → dựng lại không tốn lượt.
 */
import { createHash } from 'node:crypto'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import type { TranscriptChunk } from '@shared/brain/media-index'
import { foldText } from '@shared/music-mood'
import type { SpeechPick } from '@shared/templates/job'
import type { Highlight } from '../ai/montage-plan'
import { claudeClient, type UsageMeter } from '../brain/claude/client'
import { textSimilarity } from '../brain/index/asr-guard'
import { speechReused } from './batch-memory'

export interface BrainClaude {
  apiKey: string
  model: string
  meter: UsageMeter
}

export interface BrainCache {
  get<T>(key: string): Promise<T | null>
  set<T>(key: string, v: T): Promise<void>
}

export interface SpeechClip {
  id: string
  name: string
  durationSec: number
  order: number
  subject?: string
  highlights?: Highlight[]
  transcript: TranscriptChunk[]
}

export interface SpeechSeg {
  clipId: string
  /** giây nguồn */
  in: number
  out: number
  /** lời trong đoạn (theo whisper) */
  text: string
  /** (0.9) lời hiện trên phụ đề — Claude đã sửa chữ máy nghe sai («siêu xeo» → «siêu sale»); không có = dùng `text` */
  shown?: string
  why?: string
  /** nhân âm lượng tiếng gốc — runner đo độ to từng đoạn, cân về ngang giọng AI */
  gain?: number
}

export interface SpeechCut {
  segments: SpeechSeg[]
  /** tổng giây lời */
  sec: number
}

export interface SpeechPlan {
  cuts: SpeechCut[]
  kicker?: string
  headline?: string
  by: 'claude' | 'rules'
  warnings: string[]
}

export interface PickSpeechInput {
  hook: string
  kicker?: string
  headline?: string
  /** người dùng để trống tít → Claude viết */
  needHeadline: boolean
  /** giây lời thân nhắm tới */
  targetSec: number
  count: number
  clips: SpeechClip[]
  topic?: string
  /** ghi chú khi dựng của người dùng */
  notes?: string
  /**
   * (0.9.6) đoạn lời các video KHÁC cùng lượt «mỗi video một hook» đã dùng — chọn đoạn khác (lời ít mới dùng lại, khi đó
   * không mở đầu bằng đoạn đó). `variant` = vị trí video này trong lượt
   */
  avoid?: SpeechPick[]
  variant?: { index: number; total: number }
}

export interface PickOptions {
  claude: BrainClaude | null
  cache?: BrainCache
  signal?: AbortSignal
}

const SNAP_PAD = 0.08
const MIN_SEG = 0.6
const r2 = (v: number): number => Math.round(v * 100) / 100
const fmt = (v: number): string => v.toFixed(2)

/** đoạn lời dùng được (bỏ slate, lời bịa) */
export const usableChunk = (c: TranscriptChunk): boolean => !c.flags.includes('hallucination') && !c.flags.includes('slate') && c.text.trim().length > 0

/** các từ (mốc giây nguồn) của clip trong [a, b] — chỉ lấy ở đoạn dùng được */
function wordsOf(clip: SpeechClip, a = -Infinity, b = Infinity): { t: string; s: number; e: number }[] {
  return clip.transcript.filter(usableChunk).flatMap((c) => c.words.filter((w) => w.e > a && w.s < b))
}

/**
 * Bắt đoạn [a, b] vào mép từ: từ đầu = từ đầu tiên có giữa nằm sau a − tol; từ cuối = từ cuối cùng có giữa nằm trước
 * b + tol (mặc định 0.15; đã căn theo lời chép thì 0); đệm 0.08s hai đầu (không lấn sang từ bên cạnh). null nếu không còn từ nào.
 */
export function snapToWords(clip: SpeechClip, a: number, b: number, tol = 0.15): { in: number; out: number; text: string } | null {
  const all = wordsOf(clip)
  if (!all.length) return null
  const mid = (w: { s: number; e: number }): number => (w.s + w.e) / 2
  const inside = all.filter((w) => mid(w) >= a - tol && mid(w) <= b + tol)
  if (!inside.length) return null
  const first = inside[0]
  const last = inside[inside.length - 1]
  const prev = all[all.indexOf(first) - 1]
  const next = all[all.indexOf(last) + 1]
  const lo = Math.max(0, first.s - SNAP_PAD, prev ? prev.e : 0)
  const hi = Math.min(clip.durationSec || Infinity, last.e + SNAP_PAD, next ? next.s : Infinity)
  return { in: r2(lo), out: r2(Math.max(hi, lo + 0.1)), text: inside.map((w) => w.t.trim()).filter(Boolean).join(' ') }
}

/** trích lời một clip cho Claude Desktop (nsv_scan_source): «0.5–4.1: …» nối bằng « | », bỏ đoạn bịa / slate */
export function speechExcerpt(tr: TranscriptChunk[], max = 600): string {
  let out = ''
  for (const c of tr) {
    if (!usableChunk(c)) continue
    const part = `${c.in.toFixed(1)}–${c.out.toFixed(1)}: ${c.text.trim()}`
    if (out.length + part.length + 3 > max) {
      out += out ? ' | …' : `${part.slice(0, max - 1)}…`
      break
    }
    out += (out ? ' | ' : '') + part
  }
  return out
}

const toks = (s: string): string[] => foldText(s).split(' ').filter(Boolean)

function lcs(x: string[], y: string[]): number {
  let prev = new Array<number>(y.length + 1).fill(0)
  for (const a of x) {
    const cur = [0]
    for (let j = 0; j < y.length; j++) cur.push(a === y[j] ? prev[j] + 1 : Math.max(prev[j + 1], cur[j]))
    prev = cur
  }
  return prev[y.length]
}

/**
 * Căn lời Claude chép nguyên văn vào các chữ whisper quanh [a, b] (Claude chỉ thấy mốc cả câu nên mốc from/to trong câu là
 * đoán) → mốc đúng chữ đầu / chữ cuối của lời chép. null nếu khớp < 60%.
 */
export function alignQuote(clip: SpeechClip, a: number, b: number, quote: string): { a: number; b: number } | null {
  const q = toks(quote)
  if (q.length < 2) return null
  const w = wordsOf(clip, a - 4, b + 4).flatMap((x) => toks(x.t).map((k) => ({ k, s: x.s, e: x.e })))
  if (!w.length) return null
  let best: { score: number; dist: number; i: number; j: number } | null = null
  for (let i = 0; i < w.length; i++) {
    for (let len = Math.max(1, q.length - 2); len <= q.length + 2 && i + len <= w.length; len++) {
      const seg = w.slice(i, i + len)
      const j = i + len - 1
      // khớp chữ đầu / chữ cuối được thưởng — đó chính là ranh giới cần căn
      const score = lcs(q, seg.map((x) => x.k)) / Math.max(q.length, len) + (w[i].k === q[0] ? 0.05 : 0) + (w[j].k === q[q.length - 1] ? 0.05 : 0)
      const dist = Math.abs(w[i].s - a) + Math.abs(w[j].e - b)
      if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && dist < best.dist)) best = { score, dist, i, j }
    }
  }
  if (!best || best.score < 0.6) return null
  return { a: w[best.i].s, b: w[best.j].e }
}

const total = (segs: SpeechSeg[]): number => r2(segs.reduce((a, s) => a + (s.out - s.in), 0))

/** Kiểm tra + sửa một cách cắt Claude trả về */
const takeWords = (t: string): string[] => foldText(t).split(/[^a-z0-9]+/).filter(Boolean)

/**
 * Bỏ lần quay lặp / nói vấp (hàm thuần): clip quay nhiều lần cùng một câu → đoạn mà ≥ 70% chữ đã nằm trong một đoạn
 * khác DÀI hơn (và mọi con số của nó đều có ở đoạn kia) là câu nói lại / câu vấp → giữ đoạn trọn nhất.
 * Đoạn < 3 chữ không xét (dễ trùng ngẫu nhiên); câu chỉ khác con số (900K / 700K) là hai ý khác nhau → giữ cả hai.
 */
export function dropRepeatedTakes<T extends { text: string }>(segs: T[]): { kept: T[]; dropped: number } {
  const words = segs.map((s) => takeWords(s.text))
  const drop = new Set<number>()
  for (let i = 0; i < segs.length; i++) {
    const a = words[i]
    if (a.length < 3) continue
    for (let j = 0; j < segs.length; j++) {
      const b = words[j]
      if (i === j || drop.has(j) || !(b.length > a.length || (b.length === a.length && j < i))) continue
      const bag = new Map<string, number>()
      for (const w of b) bag.set(w, (bag.get(w) ?? 0) + 1)
      let hit = 0
      let numsOk = true
      for (const w of a) {
        const n = bag.get(w) ?? 0
        if (n > 0) {
          hit++
          bag.set(w, n - 1)
        } else if (/\d/.test(w)) numsOk = false
      }
      if (numsOk && hit / a.length >= 0.7) {
        drop.add(i)
        break
      }
    }
  }
  return { kept: segs.filter((_, i) => !drop.has(i)), dropped: drop.size }
}

/**
 * Nhận bản sửa chính tả của Claude cho phụ đề (hàm thuần) — chỉ khi đúng là sửa chữ nghe sai, không viết lại câu:
 * số chữ gần như cũ (±25%), vẫn giống lời nghe (bỏ dấu so ≥ 0,5) và giữ nguyên mọi con số. Không nhận → null (dùng lời nghe).
 */
export function acceptFix(heard: string, fixed: string | undefined): string | null {
  const f = fixed?.replace(/\s+/g, ' ').trim()
  const h = heard.replace(/\s+/g, ' ').trim()
  if (!f || !h || f === h) return null
  const n = (s: string): number => s.split(' ').filter(Boolean).length
  const ratio = n(f) / n(h)
  if (ratio < 0.75 || ratio > 1.34) return null
  if (textSimilarity(f, h) < 0.5) return null
  const nums = (s: string): string => (s.match(/\d+/g) ?? []).sort().join(',')
  if (nums(f) !== nums(h)) return null
  return f
}

export function cleanCut(raw: { clip: string; from: number; to: number; say?: string; fixed?: string; why?: string }[], clips: SpeechClip[], targetSec: number, warn: (m: string) => void): SpeechCut {
  const byId = new Map(clips.map((c) => [c.id, c]))
  const segs: SpeechSeg[] = []
  let unknown = 0
  let dropped = 0
  for (const r of raw) {
    const clip = byId.get(r.clip.trim())
    if (!clip) {
      unknown++
      continue
    }
    const a = Math.max(0, Math.min(r.from, r.to))
    const b = Math.min(clip.durationSec || Infinity, Math.max(r.from, r.to))
    // có lời chép nguyên văn → căn đúng chữ (không kéo thêm chữ lửng bên cạnh); không khớp thì theo mốc from/to
    const al = r.say?.trim() ? alignQuote(clip, a, b, r.say) : null
    const sn = al ? snapToWords(clip, al.a, al.b, 0) : snapToWords(clip, a, b)
    if (!sn || sn.out - sn.in < MIN_SEG) {
      dropped++
      continue
    }
    // chồng lên đoạn đã chọn của cùng clip → bỏ
    if (segs.some((s) => s.clipId === clip.id && s.in < sn.out - 0.05 && sn.in < s.out - 0.05)) {
      dropped++
      continue
    }
    // bản sửa chính tả chỉ khớp khi app căn được đúng chữ của «say» (đoạn lấy theo mốc giây có thể lệch chữ)
    const shown = al ? acceptFix(sn.text, r.fixed) : null
    segs.push({ clipId: clip.id, in: sn.in, out: sn.out, text: sn.text, ...(shown ? { shown } : {}), ...(r.why?.trim() ? { why: r.why.trim().slice(0, 160) } : {}) })
  }
  if (unknown) warn(`Claude chọn ${unknown} đoạn ở clip không có — đã bỏ.`)
  if (dropped) warn(`Bỏ ${dropped} đoạn lời quá ngắn / trùng nhau / không có chữ.`)
  const rep = dropRepeatedTakes(segs)
  if (rep.dropped) {
    segs.splice(0, segs.length, ...rep.kept)
    warn(`Bỏ ${rep.dropped} đoạn là lần quay lặp / nói vấp của câu đã có (giữ lần nói trọn nhất).`)
  }
  // dài quá mục tiêu nhiều → bỏ bớt đoạn cuối (giữ ít nhất 1 đoạn)
  let cut = 0
  while (segs.length > 1 && total(segs) > targetSec * 1.25 && total(segs) - (segs[segs.length - 1].out - segs[segs.length - 1].in) >= targetSec * 0.7) {
    segs.pop()
    cut++
  }
  if (cut) warn(`Lời chọn dài hơn mục tiêu ${Math.round(targetSec)}s — bỏ ${cut} đoạn cuối.`)
  return { segments: segs, sec: total(segs) }
}

// ───────── không có Claude: chọn theo luật ─────────

/** đoạn lời rõ nhất (dài vừa, xác suất cao), theo thứ tự quay; bản k mở đầu bằng đoạn mạnh thứ k */
/**
 * (0.9.6) sau khi chọn lời: đoạn mở đầu thân không được trùng đoạn video khác cùng lượt đã dùng (đưa đoạn chưa dùng đầu
 * tiên lên trước); dùng lại quá nửa → báo (clip ít lời). Hàm thuần.
 */
export function varyFromBatch(cut: SpeechCut, avoid: SpeechPick[], warn: (m: string) => void): SpeechCut {
  if (!avoid.length || !cut.segments.length) return cut
  const reused = cut.segments.map((x) => speechReused(x, avoid))
  let segs = cut.segments
  const fresh = reused.indexOf(false)
  if (reused[0] && fresh > 0) segs = [segs[fresh], ...segs.filter((_, i) => i !== fresh)]
  const n = reused.filter(Boolean).length
  if (n * 2 > segs.length) warn(`Clip ít lời: video này dùng lại ${n}/${segs.length} đoạn lời đã có ở video khác trong lượt (đã đổi thứ tự cho khác) — thêm clip có lời để các video khác nhau hơn.`)
  return segs === cut.segments ? cut : { ...cut, segments: segs }
}

export function rulesCuts(clips: SpeechClip[], targetSec: number, count: number, avoid: SpeechPick[] = []): SpeechCut[] {
  const cands = clips
    .flatMap((c) =>
      c.transcript.filter(usableChunk).map((ch) => {
        const words = ch.text.split(/\s+/).filter(Boolean).length
        const len = ch.out - ch.in
        // (0.9.6) đoạn video khác cùng lượt đã dùng → xuống cuối hàng (lời ít mới phải dùng lại)
        const reused = speechReused({ clipId: c.id, in: ch.in, out: ch.out }, avoid)
        const score = Math.min(words, 18) / 18 + (ch.meanP ?? 0.7) - (ch.flags.includes('lowconf') ? 0.5 : 0) - (len > 10 ? 0.3 : 0) - (reused ? 3 : 0)
        return { c, ch, words, score, reused }
      }),
    )
    .filter((x) => x.words >= 3 && x.ch.out - x.ch.in >= MIN_SEG)
  if (!cands.length) return []
  const ranked = [...cands].sort((a, b) => b.score - a.score)
  const out: SpeechCut[] = []
  for (let k = 0; k < count; k++) {
    const opener = ranked[k % ranked.length]
    // đoạn chưa dùng trước (theo trình tự quay), đoạn đã dùng ở video khác để sau cùng
    const rest = ranked.filter((x) => x !== opener).sort((a, b) => Number(a.reused) - Number(b.reused) || a.c.order - b.c.order || a.ch.in - b.ch.in)
    const segs: SpeechSeg[] = []
    for (const x of [opener, ...rest]) {
      if (total(segs) >= targetSec * 0.95) break
      const sn = snapToWords(x.c, x.ch.in, x.ch.out)
      if (!sn || sn.out - sn.in < MIN_SEG) continue
      if (segs.length && total(segs) + (sn.out - sn.in) > targetSec * 1.2) continue
      segs.push({ clipId: x.c.id, in: sn.in, out: sn.out, text: sn.text })
    }
    if (segs.length) out.push({ segments: segs, sec: total(segs) })
  }
  return out
}

// ───────── Claude ─────────

const ReplySchema = z.object({
  kicker: z.string().describe('nhãn khung tít, 1–3 chữ IN HOA (VD: CHẤN ĐỘNG, TOANG THẬT RỒI) — chỉ khi được yêu cầu'),
  headline: z.string().describe('tít trong khung, 6–12 chữ (≤ 50 ký tự, vừa 2–3 dòng), giật nhưng đúng sự thật trong lời nói — chỉ khi được yêu cầu'),
  cuts: z
    .array(
      z.object({
        segments: z.array(
          z.object({
            clip: z.string().describe('mã clip, VD c3'),
            say: z.string().describe('chép NGUYÊN VĂN phần lời giữ lại, từ chữ đầu tới chữ cuối (đúng chữ như lời đã cho) — app căn mốc theo chữ này'),
            fixed: z
              .string()
              .describe('đúng đoạn «say» nhưng SỬA CHÍNH TẢ cho phụ đề: chỉ sửa chữ máy nghe sai theo ngữ cảnh, giữ nguyên ý, thứ tự, số chữ và mọi con số; «say» không sai thì chép y nguyên'),
            from: z.number().describe('giây bắt đầu trong clip'),
            to: z.number().describe('giây kết thúc trong clip'),
            why: z.string().describe('vì sao chọn (ngắn)'),
          }),
        ),
      }),
    )
    .describe('mỗi phần tử là một bản video'),
})
type Reply = z.infer<typeof ReplySchema>

function clipBlock(c: SpeechClip): string {
  const head = `[${c.id}] ${c.name} · ${c.durationSec.toFixed(1)}s${c.subject ? ` · hình: ${c.subject}` : ''}`
  const hl = (c.highlights ?? [])
    .filter((h) => h.importance >= 3)
    .slice(0, 4)
    .map((h) => `${fmt(h.from)}–${fmt(h.to)} ${h.what}`)
  const lines = c.transcript.filter(usableChunk).map((ch) => `  ${fmt(ch.in)}–${fmt(ch.out)}${ch.flags.includes('lowconf') ? ' (nghe không rõ)' : ''}: "${ch.text.trim()}"`)
  return [head, ...(hl.length ? [`  khoảnh khắc hình: ${hl.join(' | ')}`] : []), ...lines].join('\n')
}

/** (0.9.6) đoạn lời các video khác cùng lượt đã dùng → dặn Claude chọn khác (rỗng nếu không có) */
function avoidBlock(inp: PickSpeechInput): string {
  const av = inp.avoid ?? []
  if (!av.length) return ''
  const pos = inp.variant ? `video ${inp.variant.index + 1}/${inp.variant.total}` : 'một video'
  const list = av.slice(0, 40).map((a) => `- [${a.clipId}] ${fmt(a.in)}–${fmt(a.out)}: "${a.text.trim().slice(0, 120)}"`)
  return `
Đây là ${pos} trong một lượt dựng nhiều video (mỗi video một hook riêng) — người xem lướt qua các video phải thấy KHÁC nhau.
Các video khác trong lượt ĐÃ dùng những đoạn lời sau. Chọn đoạn KHÁC; chỉ khi lời trong clip quá ít mới được dùng lại vài đoạn, khi đó KHÔNG mở đầu thân bằng đoạn đã dùng và đổi thứ tự cho khác:
${list.join('\n')}`
}

export function speechPrompt(inp: PickSpeechInput): string {
  return `Bạn là biên tập viên chính của một kênh TikTok kiểu thời sự / hóng biến / săn sao (video giật tít, drama, hấp dẫn từ giây đầu). Video gồm:
1) HOOK: giọng AI đọc câu mở đầu + khung tít (nhãn đỏ + tít chữ đỏ trên hộp trắng).
2) THÂN: các đoạn LỜI NÓI THẬT của người trong clip, nối liền nhau (giữ nguyên tiếng gốc, có phụ đề).
3) CTA chốt.

Lời hook: "${inp.hook}"${inp.headline ? `\nTít người dùng đặt: "${inp.headline}"` : ''}${inp.kicker ? `\nNhãn: "${inp.kicker}"` : ''}${inp.topic ? `\nChủ đề đoán từ hình: ${inp.topic}` : ''}${inp.notes?.trim() ? `\nGhi chú của người dựng (làm theo nếu nói về chọn lời / nhịp / độ dài): "${inp.notes.trim().slice(0, 500)}"` : ''}

Lời nói nghe được trong các clip (mốc giây trong từng clip):
${inp.clips.map(clipBlock).join('\n\n')}

Hãy chọn lời cho THÂN của ${inp.count} bản video, mỗi bản tổng khoảng ${Math.round(inp.targetSec)} giây lời (±15%).${avoidBlock(inp)}
Cách chọn của dân dựng kênh hóng biến:
- Đoạn đầu thân phải là câu phản ứng / tiết lộ mạnh nhất, nối tiếp đúng điều hook vừa hứa.
- Nối các đoạn thành một mạch chuyện dễ hiểu: bối cảnh → cao trào → chốt (giá, kết quả, câu nói "đắt" nhất).
- Mỗi đoạn là một ý trọn: bắt đầu và kết thúc ở ranh giới câu/ý, bỏ câu ậm ừ, lặp, nói vấp, nói ngoài lề. Có thể cắt một câu dài thành phần hay nhất.
- Clip thường có NHIỀU LẦN QUAY cùng một câu (take): mỗi câu chỉ lấy MỘT lần — lần nói trọn, rõ, tự tin nhất. Không bao giờ để cùng một câu xuất hiện hai lần trong một bản.
- Bỏ hẳn: câu nói vấp rồi nói lại (lấy lần nói lại), câu nói với ekip / ngoài kịch bản / lỡ lời (VD «sao tự nhiên…», «quay lại nhé», «nói lại»), câu bị cắt dở.
- Phiên âm do máy nghe có thể sai chính tả — đó KHÔNG phải nói vấp, đừng bỏ đoạn hay chỉ vì chữ phiên âm sai.
- Ô fixed là chữ hiện trên PHỤ ĐỀ: chép lại «say» và sửa chữ máy nghe sai theo ngữ cảnh — tiếng Việt có dấu đúng, tên riêng / thương hiệu viết đúng, từ tiếng Anh quen dùng viết đúng (VD «siêu xeo» → «siêu sale», «đổ bỡ» → «đổ bộ», «săn đi hơi» → «săn deal hời», «bếp hồng ngoài» → «bếp hồng ngoại»). Thêm dấu câu cho dễ đọc. KHÔNG thêm / bớt ý, KHÔNG đổi con số, KHÔNG viết lại câu.
- Mốc from/to nằm TRONG các khoảng lời đã cho của đúng clip đó. Đoạn ngắn nhất ~1 giây, thường 2–7 giây.
- Lấy một phần câu thì chép đúng phần giữ lại vào say (app căn mốc theo chữ) và ước from/to theo vị trí trong câu. Chữ cuối phải trọn ý — không dừng ở chữ lửng như "Mã", "Cái", "Là".
- Các bản khác nhau rõ: mở đầu bằng đoạn khác nhau, không trùng quá nửa số đoạn với bản khác. Ít lời quá thì được dùng lại đoạn nhưng đổi thứ tự.
- Bỏ đoạn "nghe không rõ" trừ khi rất đắt.
- KHÔNG bịa: chỉ chọn lời có thật.
${inp.needHeadline ? '- Viết luôn kicker (nhãn 1–3 chữ in hoa, VD CHẤN ĐỘNG / TOANG THẬT RỒI / BIẾN CĂNG) và headline (tít 6–12 chữ, ≤ 50 ký tự để chữ trong box đủ to, kiểu báo lá cải giật nhưng đúng sự thật, VD "Phạm Thoại mất ăn mất ngủ vì kho hàng ướt sũng").' : '- kicker và headline để rỗng (đã có).'}`
}

// `cap: true`: khoá cũ thời còn chữ tóm ý (bỏ ở 0.9.6) — giữ để các đoạn lời Claude đã chọn vẫn dùng lại được
const cacheKeyOf = (inp: PickSpeechInput, model: string): string =>
  createHash('sha1')
    .update(JSON.stringify({ v: 4, model, hook: inp.hook, kicker: inp.kicker, headline: inp.headline, need: inp.needHeadline, t: Math.round(inp.targetSec), n: inp.count, cap: true, notes: inp.notes?.trim() || undefined, ...(inp.avoid?.length ? { avoid: inp.avoid.map((a) => [a.clipId, r2(a.in), r2(a.out)]) } : {}), clips: inp.clips.map((c) => [c.id, c.name, c.durationSec, c.transcript.map((t) => [t.in, t.out, t.text, t.flags])]) }))
    .digest('hex')
    .slice(0, 24)

export async function pickSpeech(inp: PickSpeechInput, o: PickOptions): Promise<SpeechPlan> {
  const warnings: string[] = []
  const warn = (m: string): void => {
    if (!warnings.includes(m)) warnings.push(m)
  }
  const clips = inp.clips.filter((c) => c.transcript.some(usableChunk))
  if (!clips.length) throw new Error('Không nghe được lời nói nào trong các clip — chọn thân «Chỉ nhạc» hoặc «Nhạc + giọng AI».')
  const fallback = (why: string): SpeechPlan => {
    warn(why)
    const cuts = rulesCuts(clips, inp.targetSec, inp.count, inp.avoid)
    if (!cuts.length) throw new Error('Lời nói trong các clip quá ít / không rõ để dựng thân «Giọng của mẫu».')
    return { cuts, by: 'rules', warnings }
  }
  if (!o.claude) return fallback('Chưa kết nối Claude → chọn lời theo luật (đoạn rõ, dài, theo thứ tự quay). Kết nối Claude để AI chọn đoạn hay.')

  const key = cacheKeyOf({ ...inp, clips }, o.claude.model)
  let reply = (await o.cache?.get<Reply>(key)) ?? null
  if (!reply) {
    try {
      const msg = await claudeClient(o.claude.apiKey).messages.parse(
        {
          model: o.claude.model,
          max_tokens: 12000,
          thinking: { type: 'adaptive' },
          output_config: { effort: 'medium', format: zodOutputFormat(ReplySchema) },
          messages: [{ role: 'user', content: speechPrompt({ ...inp, clips }) }],
        },
        { signal: o.signal },
      )
      o.claude.meter.add(msg.model, msg.usage)
      if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối')
      if (!msg.parsed_output) throw new Error('Claude trả về không đúng định dạng')
      reply = msg.parsed_output
      await o.cache?.set(key, reply)
    } catch (e) {
      if (o.signal?.aborted) throw e
      return fallback(`Claude chọn lời lỗi (${(e as Error).message.split('\n')[0].slice(0, 120)}) → chọn theo luật.`)
    }
  }
  const cuts = reply.cuts.map((c) => varyFromBatch(cleanCut(c.segments, clips, inp.targetSec, warn), inp.avoid ?? [], warn)).filter((c) => c.segments.length)
  if (!cuts.length) return fallback('Claude không chọn được đoạn lời hợp lệ → chọn theo luật.')
  if (cuts.length < inp.count) warn(`Claude chỉ cắt được ${cuts.length}/${inp.count} cách khác nhau — các bản sau dùng lại cách cắt trước.`)
  const kicker = inp.needHeadline ? reply.kicker.trim().slice(0, 40) : ''
  const headline = inp.needHeadline ? reply.headline.trim().slice(0, 200) : ''
  return { cuts, ...(kicker ? { kicker } : {}), ...(headline ? { headline } : {}), by: 'claude', warnings }
}
