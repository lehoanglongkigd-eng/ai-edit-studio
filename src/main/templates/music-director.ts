/**
 * CLAUDE CHỌN NHẠC THEO HOOK — Mẫu nhanh Thời sự. Claude không nghe được nhạc, nên đọc những gì app đo / biết về từng
 * bài (tên, nghệ sĩ, thể loại, BPM, năng lượng, độ sáng, độ biến thiên, có đoạn kết, mood đã chấm) cùng lời hook + tít,
 * rồi xếp hạng bài hợp không khí video (kiểu kênh giật tít / drama / hóng biến), chọn tiếng mở màn hook, và — khi kho
 * không có bài nào hợp — viết câu tìm (tiếng Anh) để tìm nhạc cho phép dùng thương mại trên Openverse.
 * Không có Claude → mood đoán theo từ khoá của hook, app chọn bài như cũ (pickTrack).
 */
import { createHash } from 'node:crypto'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { HOOK_SFX, type HookSfx } from '@shared/brain/edl'
import { foldText, isTenseMood, moodFit, moodLabel, MOODS, MusicMoodSchema, scoreMoods, type LibTrack, type MusicMood } from '@shared/music-mood'
import { claudeClient } from '../brain/claude/client'
import type { BrainCache, BrainClaude } from './editor'

export interface MusicBrief {
  hook: string
  headline?: string
  /** dạng thân: speech = giọng của mẫu (nhạc nền nhỏ dưới lời), music = chỉ nhạc, voice = nhạc + giọng AI */
  bodyForm: 'speech' | 'music' | 'voice'
  /** đoạn lời mẫu / lời đọc tiếp — để hiểu nội dung (cắt ngắn) */
  bodyText?: string
  /** (0.18) không giọng, không chữ: `hook` là tên bộ cảnh, `bodyText` là các cảnh lần lượt */
  silent?: boolean
  totalSec: number
  count: number
  /** người dùng chọn sẵn mood (Claude chỉ xếp hạng trong không khí đó) */
  mood?: MusicMood
  /** (0.10) không đoán được từ hook → mood này (bỏ trống = kịch tính, hợp Thời sự) */
  fallback?: MusicMood
  /** (0.13) loại video, VD «Kiến thức»; bỏ trống = Thời sự / hóng biến */
  kind?: string
  /** (0.13) không khí đã rõ từ chuyện trong video (tai nạn, cảnh báo) hoặc từ video mẫu người dùng gửi */
  lean?: { mood: MusicMood; by: 'topic' | 'sample' }
  /** (0.13) một câu tả video mẫu */
  vibe?: string
  topic?: string
  /** người dùng để trống tít khung → Claude viết luôn nhãn + tít */
  card?: boolean
  /** ghi chú khi dựng của người dùng (VD «nhịp nhanh, bắt mắt») */
  notes?: string
}

export interface MusicPick {
  mood: MusicMood
  /** đường dẫn bài theo thứ tự hợp nhất (chỉ bài trong danh sách ứng viên) */
  ranked: { path: string; why: string }[]
  /** câu tìm Openverse (tiếng Anh) khi kho thiếu bài hợp */
  queries: string[]
  hookSfx?: HookSfx
  why?: string
  kicker?: string
  headline?: string
  by: 'claude' | 'rules'
}

/** ≤ 40 ứng viên gửi Claude: bài đủ dài trước, đa dạng mood */
export function shortlist(tracks: LibTrack[], needSec: number, limit = 40): LibTrack[] {
  const long = tracks.filter((t) => t.durationSec >= Math.min(needSec, 60) * 0.6)
  const pool = long.length >= Math.min(limit, 8) ? long : tracks
  if (pool.length <= limit) return pool
  // vòng lần lượt theo mood để không dồn hết một mood
  const by = new Map<MusicMood, LibTrack[]>()
  for (const t of [...pool].sort((a, b) => (b.scores[b.mood] ?? 0) - (a.scores[a.mood] ?? 0))) by.set(t.mood, [...(by.get(t.mood) ?? []), t])
  const out: LibTrack[] = []
  while (out.length < limit && [...by.values()].some((l) => l.length)) for (const l of by.values()) if (l.length && out.length < limit) out.push(l.shift()!)
  return out
}

/**
 * Từ hay gặp trong hook kênh hóng biến / săn sale (đã bỏ dấu khi so) → mood. Tránh từ một âm tiết dễ trùng
 * khi bỏ dấu (VD «biến» = «biển», «quà» = «qua»), dùng cụm thay thế.
 */
const HOOK_CUES: Partial<Record<MusicMood, string[]>> = {
  dramatic: ['chấn động', 'sốc', 'toang', 'phốt', 'đứng hình', 'bất ngờ', 'sự thật', 'lộ diện', 'lộ clip', 'biến căng', 'hóng biến', 'drama', 'gây bão', 'ngỡ ngàng', 'choáng', 'tranh cãi', 'bức xúc', 'hé lộ', 'vụ nổ', 'cháy nổ', 'nổ bình gas', 'vụ cháy', 'hoả hoạn', 'hoang mang', 'tai nạn', 'cảnh báo', 'nguy hiểm', 'thương tâm', 'lừa đảo'],
  happy: ['xả hàng', 'xả kho', 'giá sốc', 'giá rẻ', 'rẻ điêng', 'sale', 'săn sale', 'săn deal', 'deal', 'giảm giá', 'freeship', 'hộp quà', 'quà tặng', 'livestream', 'chốt đơn'],
  calm: ['cảm động', 'xúc động', 'biết ơn', 'tri ân', 'rơi nước mắt', 'nghẹn ngào'],
  epic: ['kỷ lục', 'chính thức ra mắt', 'lịch sử'],
}
const FOLDED_CUES = Object.entries(HOOK_CUES).map(([m, ks]) => [m as MusicMood, ks.map((k) => foldText(k))] as const)

/**
 * (0.13) các bài đưa ra chọn khi không khí đã chốt: kho CapCut + bài người dùng tự gán mood trước, thiếu mới lấy bài của app; chỉ lấy bài
 * biết chắc cùng phía. `sure` = có bài chắc chắn hợp. Chưa chốt không khí → cả kho như cũ (hàm thuần).
 */
export function musicPool(own: LibTrack[], mood: MusicMood | null, need: number): { tracks: LibTrack[]; sure: boolean } {
  const cc = own.some((t) => t.source === 'capcut')
  if (!mood) return { tracks: cc ? own.filter((t) => t.source === 'capcut' || t.manual) : own, sure: true }
  // bài app tự tải về cũng mang cờ «gán tay», nhưng không phải người dùng chọn
  const first = cc ? own.filter((t) => t.source === 'capcut' || (t.manual && t.source !== 'openverse')) : own
  const fits = (list: LibTrack[], want: 'yes' | 'maybe'): LibTrack[] => list.filter((t) => moodFit(t, mood) === want)
  const yes = fits(first, 'yes')
  if (yes.length >= need) return { tracks: yes, sure: true }
  const more = [...yes, ...fits(own.filter((t) => !first.includes(t)), 'yes')]
  return more.length ? { tracks: more, sure: true } : { tracks: fits(first, 'maybe'), sure: false }
}

/** mood đoán từ lời hook (từ khoá Việt/Anh của kho + từ hay gặp trong hook) — dùng khi không có Claude */
export function guessMood(text: string, fallback: MusicMood = 'dramatic'): MusicMood {
  const s = scoreMoods(null, text)
  const f = ` ${foldText(text)} `
  const score = (m: MusicMood): number => {
    let w = 0
    for (const [mm, ks] of FOLDED_CUES) if (mm === m) for (const k of ks) if (f.includes(` ${k} `)) w += 1 + 0.5 * (k.split(' ').length - 1)
    return (s[m] ?? 0) + 0.3 * w
  }
  let best: MusicMood = fallback
  for (const m of MusicMoodSchema.options) if (score(m) > score(best) + 0.05) best = m
  return best
}

const r2 = (v: number | undefined): string => (v === undefined ? '?' : v.toFixed(2))

function trackLine(t: LibTrack, i: number): string {
  const tags = t.tags?.length ? ` · thể loại: ${t.tags.slice(0, 8).join(', ')}` : ''
  const who = t.license?.creator ? ` · ${t.license.creator}` : ''
  return `#${i + 1} "${t.title}"${who} · ${Math.round(t.durationSec)}s · ${Math.round(t.bpm)} BPM · năng lượng ${r2(t.energy)} · sáng ${r2(t.brightness)} · biến thiên ${r2(t.dynamics)} · ${t.naturalEnd ? 'có đoạn kết' : 'không có đoạn kết'} · mood app chấm: ${t.mood}${t.manual ? ' (người dùng gán)' : ''}${tags}`
}

const ReplySchema = z.object({
  mood: MusicMoodSchema.describe('mood hợp nhất với video'),
  ranked: z.array(z.object({ n: z.number().describe('số thứ tự bài (#)'), why: z.string() })).describe('các bài HỢP, tốt nhất trước; bài không hợp thì bỏ ra'),
  queries: z.array(z.string()).describe('2–3 câu tìm tiếng Anh cho Openverse, mỗi câu 1–2 từ (VD "suspense", "tension", "trap") vì Openverse phải khớp mọi từ — nếu ít hơn số bản cần có bài hợp; ngược lại để rỗng'),
  hookSfx: z.enum(HOOK_SFX).describe('tiếng mở màn hook'),
  why: z.string().describe('một câu: không khí nhạc chọn'),
  kicker: z.string().describe('nhãn khung tít 1–3 chữ IN HOA — chỉ khi được yêu cầu, ngược lại rỗng'),
  headline: z.string().describe('tít khung 6–12 chữ (≤ 50 ký tự) — chỉ khi được yêu cầu, ngược lại rỗng'),
})
type Reply = z.infer<typeof ReplySchema>

export function musicPrompt(b: MusicBrief, cands: LibTrack[]): string {
  const form = b.bodyForm === 'speech' ? 'thân là LỜI NÓI THẬT của người trong clip — nhạc chỉ làm nền nhỏ dưới lời, không lấn lời' : b.bodyForm === 'music' ? 'thân CHỈ CÓ NHẠC trên hình — nhạc là linh hồn, phải tạo cảm xúc và nhịp cắt' : 'thân là giọng AI đọc tiếp trên nền nhạc'
  const lean = !b.mood && b.lean
    ? `\n${b.lean.by === 'topic' ? 'Chuyện trong video là tai nạn / cảnh báo an toàn' : 'Người dùng gửi một video mẫu và muốn giống không khí của nó'} → nhạc phải ${isTenseMood(b.lean.mood) ? `căng, nghiêm túc (${b.lean.mood}, hoặc dramatic / news / epic gần đó). Bỏ hết bài vui, dễ thương, lofi, chill, pop dù nhịp có hợp` : `đúng không khí ${b.lean.mood} (${moodLabel(b.lean.mood)}). Bỏ bài căng, u ám`}.`
    : ''
  return `Bạn chọn nhạc nền cho video TikTok ${b.kind ? `kiểu ${b.kind}` : 'kiểu thời sự / hóng biến / săn sao (giật tít, drama)'}. Bạn không nghe được nhạc, hãy suy ra từ thông tin đo được.

${b.silent ? 'Video chỉ có hình và nhạc, không giọng đọc, không chữ. Bộ cảnh' : 'Hook (giọng AI đọc)'}: "${b.hook}"${b.headline ? `\nTít: "${b.headline}"` : ''}${b.topic ? `\nNội dung hình: ${b.topic}` : ''}${b.bodyText ? `\n${b.silent ? 'Các cảnh lần lượt' : 'Lời thân (trích)'}: "${b.bodyText.slice(0, 600)}"` : ''}${b.notes?.trim() ? `\nGhi chú của người dựng (làm theo nếu nói về nhạc / nhịp / không khí): "${b.notes.trim().slice(0, 500)}"` : ''}
Video ~${Math.round(b.totalSec)}s, ${b.count} bản (mỗi bản một bài khác nhau nếu được); ${form}.${b.mood ? `\nNgười dùng chọn không khí: ${b.mood} (${MOODS.find((m) => m.id === b.mood)?.label ?? ''}).` : ''}${lean}${b.vibe?.trim() ? `\nVideo mẫu người dùng muốn giống: "${b.vibe.trim().slice(0, 300)}"` : ''}

Kinh nghiệm:
- Tai nạn / cháy nổ / cảnh báo an toàn / lừa đảo → căng, nghiêm túc: suspense, tension, investigation, cinematic trailer, underscore trầm; không bao giờ là nhạc vui, lofi, chill.
- Mẹo hay / kiến thức đời sống / làm đẹp → tươi, hiện đại, nhẹ; không u ám.
- Bóc phốt / drama / "đứng hình" / sự thật bất ngờ / toang → suspense, tension, mystery, pizzicato lén lút, dark pulse, nhịp tim, trống trầm; BPM vừa, độ sáng thấp, có cao trào.
- Xả hàng / giá sốc / săn sale / chơi lớn → hype, trap, phonk nhẹ, upbeat; năng lượng cao, sáng.
- Cảm động / biết ơn / quà tặng ý nghĩa → piano, emotional, cinematic nhẹ.
- Hài / troll → quirky, comedic, pizzicato vui.
${b.silent ? '- Chỉ có nhạc → nhịp rõ để cắt cảnh theo, nghe hiện đại và sang, có đoạn lên cao trào. Cảnh làm đẹp hợp R&B nhẹ, house nhẹ, lofi có nhịp, pop điện tử êm; tránh nhạc trẻ con, nhạc không lời kiểu thang máy.\n' : ''}- Thân lời nói thật → tránh bài nhiều lời hát, ưu tiên nền đều (biến thiên thấp–vừa), không quá sáng chói.
- Ưu tiên bài đủ dài và có đoạn kết tự nhiên.

Mood của app: ${MOODS.map((m) => `${m.id} (${m.label})`).join(', ')}.
Tiếng mở màn hook: hit, boom, cine-hit, bass-drop (đập mạnh), whoosh-deep (lướt trầm), tape-stop (dừng băng — hợp "đứng hình"), glitch (giật số), heartbeat (nhịp tim — hồi hộp), drum-roll (trống dồn — sắp lộ diện).

Bài trong kho:
${cands.length ? cands.map(trackLine).join('\n') : '(kho trống)'}

Xếp hạng các bài HỢP (bỏ bài lạc không khí). Nếu số bài hợp ít hơn ${Math.min(b.count, 3)}, viết 2–3 câu tìm tiếng Anh thật ngắn (1–2 từ, VD "suspense", "tension", "dark pulse", "trap" — Openverse phải khớp MỌI từ nên câu dài thường ra 0 bài) để tìm thêm.
${b.card ? 'Viết luôn kicker (nhãn 1–3 chữ in hoa, VD CHẤN ĐỘNG / TOANG THẬT RỒI / BIẾN CĂNG / NÓNG) và headline (tít 6–12 chữ, ≤ 50 ký tự để chữ trong box đủ to, kiểu báo lá cải, giật nhưng đúng điều hook nói, không bịa).' : 'kicker và headline để rỗng.'}`
}

const keyOf = (b: MusicBrief, cands: LibTrack[], model: string): string =>
  createHash('sha1')
    .update(JSON.stringify({ v: 3, model, b, c: cands.map((t) => [t.path, t.title, Math.round(t.durationSec), t.mood, t.tags]) }))
    .digest('hex')
    .slice(0, 24)

export async function pickMusic(b: MusicBrief, cands: LibTrack[], o: { claude: BrainClaude | null; cache?: BrainCache; signal?: AbortSignal }): Promise<MusicPick & { warning?: string }> {
  const rules = (warning?: string): MusicPick & { warning?: string } => ({ mood: b.mood ?? b.lean?.mood ?? guessMood(`${b.hook} ${b.headline ?? ''}`, b.fallback), ranked: [], queries: [], by: 'rules', ...(warning ? { warning } : {}) })
  if (!o.claude) return rules()
  const key = keyOf(b, cands, o.claude.model)
  let reply = (await o.cache?.get<Reply>(key)) ?? null
  if (!reply) {
    try {
      const msg = await claudeClient(o.claude.apiKey).messages.parse(
        {
          model: o.claude.model,
          max_tokens: 6000,
          thinking: { type: 'adaptive' },
          output_config: { effort: 'low', format: zodOutputFormat(ReplySchema) },
          messages: [{ role: 'user', content: musicPrompt(b, cands) }],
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
      return rules(`Claude chọn nhạc lỗi (${(e as Error).message.split('\n')[0].slice(0, 120)}) → chọn theo mood.`)
    }
  }
  const seen = new Set<string>()
  const ranked: MusicPick['ranked'] = []
  for (const r of reply.ranked) {
    const t = cands[Math.round(r.n) - 1]
    if (!t || seen.has(t.path)) continue
    seen.add(t.path)
    ranked.push({ path: t.path, why: r.why.trim().slice(0, 160) })
  }
  const kicker = b.card ? reply.kicker.trim().slice(0, 40) : ''
  const headline = b.card ? reply.headline.trim().slice(0, 200) : ''
  return {
    // Claude được chọn mood gần đó (tin tức thay kịch tính), không được đổi sang phía ngược lại
    mood: b.mood ?? (b.lean && isTenseMood(b.lean.mood) !== isTenseMood(reply.mood) ? b.lean.mood : reply.mood),
    ranked,
    queries: reply.queries.map((q) => q.trim()).filter(Boolean).slice(0, 3),
    hookSfx: reply.hookSfx,
    why: reply.why.trim().slice(0, 200),
    ...(kicker ? { kicker } : {}),
    ...(headline ? { headline } : {}),
    by: 'claude',
  }
}
