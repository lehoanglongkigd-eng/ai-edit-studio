/** (0.10) Ra lệnh dựng (màn hình trên PC + trang trên điện thoại): nháp, đọc «30 giây», «2 video» trong câu lệnh, dựng job, liệt kê chỗ còn thiếu (hàm thuần) */
import { moodOfStyle, textLookOf, type CapcutStyle } from './capcut-style'
import { moodAsked, moodLabel, moodLean } from './music-mood'
import type { TtsProvider } from './schema/settings'
import { templateLabel, TemplateJobSchema, type MoodChoice, type PointKind, type PointsParams, type TemplateJobInput, type TextLook } from './templates/job'
import { OWN_MAX, OWN_SCRIPTS, ownParts, parseScripts, scriptSec, type OwnScript } from './templates/own-script'
import { topicList, type TakeTopic } from './templates/takes'

export const COUNTS = [1, 2, 3, 5]
export const SECS = [20, 30, 40, 60, 90]

export interface CommandDraft {
  folders: string[]
  /** 'knowledge' | 'beauty' | 'news' hoặc mã «mẫu của tôi» (cc_…) */
  pick: string
  voice: TtsProvider | null
  /** (0.11) ai = Claude viết theo chủ đề · own = người dùng tự viết */
  script: 'ai' | 'own'
  /** chủ đề; Thời sự: câu mở đầu giọng đọc nguyên văn */
  topic: string
  /** muốn kịch bản như nào / dặn thêm khi dựng */
  text: string
  /** kịch bản tự viết; nhiều bài («Video 1», «Video 2»…) thì mỗi video một bài */
  own: string
  /** (0.14) tự viết một bài mà dựng nhiều video: true = mọi video đọc y nguyên bài đó, còn lại Claude viết khác đi từ video 2 */
  same: boolean
  /** (0.15) dựng từ 2 video: chủ đề riêng của từng video, theo thứ tự; bỏ trống = Claude tự chọn */
  takes: TakeTopic[]
  /** ảnh AI minh hoạ (tốn phí): không · ý thiếu cảnh · mỗi ý */
  images: PointsParams['illustrate']
  /** (0.13) kiểu chữ và không khí nhạc; 'auto' = theo mẫu và chuyện trong video */
  look: TextLook
  mood: MoodChoice
  facts: string
  /** người dùng tự bấm chọn; null = lấy theo câu lệnh */
  sec: number | null
  count: number | null
}
export const emptyCommand = (): CommandDraft => ({ folders: [], pick: 'knowledge', voice: null, script: 'ai', topic: '', text: '', own: '', same: false, takes: [], images: 'off', look: 'auto', mood: 'auto', facts: '', sec: null, count: null })

const fold = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')
const WORDS: Record<string, number> = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5 }

/**
 * đọc độ dài và số video trong câu lệnh. Chỉ nhận khi rõ là nói về video: «30s», «video 45 giây», «dài 1 phút», hoặc đứng riêng
 * giữa hai dấu phẩy — «hấp trong 20 phút», «sấy 30 giây» là nội dung, không phải độ dài.
 */
export function readCommand(text: string): { sec?: number; count?: number } {
  const t = fold(text)
  const out: { sec?: number; count?: number } = {}
  const about = '(?:khoang |tam |co |chung |do )?'
  const unit = '(s|giay|phut)(?![a-z])(?: ?(ruoi|\\d{1,2})(?! ?(?:video|ban|clip))(?: ?(?:s|giay))?(?![a-z\\d]))?'
  const found =
    new RegExp(`(?:thoi luong|do dai|dai|video|clip|ban)[ :]*(?:la )?${about}(\\d{1,3}) ?${unit}`).exec(t) ??
    new RegExp(`(?:^|[,.;\\n])\\s*${about}(\\d{1,3}) ?${unit}\\s*(?=$|[,.;\\n])`).exec(t) ??
    /(?:^|[^\d.,])(\d{2,3})(s)(?![a-z\d])/.exec(t)
  if (found) {
    const extra = found[3] === 'ruoi' ? 30 : Number(found[3] ?? 0)
    const sec = found[2] === 'phut' ? Number(found[1]) * 60 + extra : Number(found[1])
    if (sec >= 15 && sec <= 120) out.sec = sec
  }
  const n = /(?:^|[,.;\n]|lam|dung|tao|edit|xuat|ra|cho (?:toi|minh|em|anh|chi))\s*(\d{1,2}|mot|hai|ba|bon|nam) (?:video|ban)(?![a-z])/.exec(t)
  if (n) {
    const count = WORDS[n[1]] ?? Number(n[1])
    if (count >= 1 && count <= 5) out.count = count
  }
  return out
}

export type CommandTarget = { kind: 'news'; style: null; label: string } | { kind: PointKind; style: CapcutStyle | null; label: string }
/** lựa chọn ở hàng «Mẫu» → mẫu gốc + mẫu của tôi; mẫu đã xoá → về Kiến thức */
export function targetOf(pick: string, styles: CapcutStyle[]): CommandTarget {
  if (pick === 'news') return { kind: 'news', style: null, label: templateLabel('news') }
  if (pick === 'beauty') return { kind: 'beauty', style: null, label: templateLabel('beauty') }
  const style = styles.find((s) => s.id === pick)
  return style ? { kind: style.kind, style, label: style.name } : { kind: 'knowledge', style: null, label: templateLabel('knowledge') }
}

/** (0.14) các bài người dùng tự viết; AI viết thì rỗng */
export const ownScripts = (d: CommandDraft): OwnScript[] => (d.script === 'own' ? parseScripts(d.own) : [])

/**
 * câu chính của lệnh: chủ đề, cả lệnh viết gộp một ô như bản cũ, hoặc (0.15) chủ đề các video gộp lại khi video nào cũng đã ghi rõ mà ô
 * chủ đề chung để trống. Thời sự đọc nguyên văn câu này nên không gộp thay được
 */
const mainOf = (d: CommandDraft, kind: CommandTarget['kind']): string => {
  const said = d.topic.trim() || d.text.trim()
  if (said || kind === 'news') return said
  const topics = takeTopics(d, kind)
  return topics.length && topics.every((_, i) => (d.takes[i]?.text.trim().length ?? 0) > 1) ? topics.join('; ') : ''
}

/**
 * độ dài + số video sẽ dùng: người dùng bấm chọn thắng câu lệnh. Thời sự đọc nguyên văn câu mở đầu nên không dò trong đó; tự viết
 * kịch bản thì dài đúng bằng lời đọc, dán nhiều bài thì mỗi bài một video
 */
export function sizeOf(d: CommandDraft, kind: CommandTarget['kind']): { sec: number; count: number } {
  const said = readCommand(d.script === 'own' ? d.text : kind === 'news' ? (d.topic.trim() ? d.text : '') : `${d.topic}\n${d.text}`)
  if (d.script === 'own') {
    const own = ownScripts(d)
    return { sec: own.length ? Math.min(120, Math.max(15, Math.max(...own.map(scriptSec)))) : (d.sec ?? 40), count: own.length > 1 ? own.length : (d.count ?? said.count ?? 1) }
  }
  return { sec: d.sec ?? said.sec ?? 40, count: d.count ?? said.count ?? 1 }
}

/** (0.13) nói trước chữ và nhạc sẽ ra sao, để người dùng khỏi đoán «Tự chọn» là gì (hàm thuần) */
export function vibeHints(d: CommandDraft, to: CommandTarget): { look: string; music: string } {
  const own = ownScripts(d)[0]
  const asked = d.mood === 'auto' ? moodAsked(d.text) : d.mood
  const lean = moodLean({
    user: asked ?? undefined,
    sample: moodOfStyle(to.style),
    head: own ? `${own.hook}. ${own.hookTitle}` : mainOf(d, to.kind),
    body: own?.points.map((x) => x.say).join('. '),
  })
  const name = lean ? moodLabel(lean.mood).toLowerCase() : ''
  const music = !lean
    ? 'App chọn theo nội dung video.'
    : lean.by === 'topic'
      ? `Chuyện tai nạn, cảnh báo nên app dùng nhạc ${name}.`
      : lean.by === 'sample'
        ? `Theo mẫu: nhạc ${name}.`
        : d.mood === 'auto'
          ? `Bạn dặn nhạc ${name} trong yêu cầu.`
          : `Chỉ dùng nhạc ${name}.`
  const look = to.kind === 'news' ? '' : { box: to.kind === 'beauty' ? 'Tít trong hộp trắng, tông hồng dịu.' : 'Tít trong hộp trắng viền đen, phụ đề đỏ viền trắng, giống «Mẫu nhanh».', slim: 'Tít trắng gọn, đặt thẳng trên hình.', sample: 'Đúng phông và màu chữ của mẫu đã chọn.' }[textLookOf(d.look, to.kind, to.style)]
  return { look, music: `${music} Lấy bài trong kho CapCut trên máy trước.` }
}

/**
 * (0.14) nhiều video thì lời và giọng khác nhau ra sao: 'one' = một video · 'each' = mỗi video một bài người dùng viết · 'vary' = video 1
 * đúng bài / câu người dùng ghi, các video sau Claude viết khác · 'ai' = Claude viết mỗi video một kịch bản · 'same' = đọc chung một bài
 */
export function varietyOf(d: CommandDraft, kind: CommandTarget['kind']): 'one' | 'each' | 'vary' | 'ai' | 'same' {
  if (sizeOf(d, kind).count < 2) return 'one'
  if (d.script === 'own') return ownScripts(d).length > 1 ? 'each' : d.same ? 'same' : 'vary'
  return kind === 'news' ? 'vary' : 'ai'
}
/**
 * (0.15) video đầu tiên chọn được chủ đề riêng (0 = video 1): chỉ bài Claude viết mới có chủ đề. Tự viết một bài thì video 1 đọc đúng bài
 * đó nên bắt đầu từ video 2. null = không video nào (một video, tự viết đủ bài, đọc chung một bài, chưa có Claude)
 */
export function takesFrom(d: CommandDraft, kind: CommandTarget['kind'], claude = true): number | null {
  const how = varietyOf(d, kind)
  if (how === 'ai' || (how === 'vary' && d.script === 'ai')) return 0
  return how === 'vary' && claude ? 1 : null
}
/** (0.15) chủ đề từng video gửi cho Claude; không video nào ghi → [] */
export function takeTopics(d: CommandDraft, kind: CommandTarget['kind']): string[] {
  const from = takesFrom(d, kind)
  return from === null ? [] : topicList(d.takes, sizeOf(d, kind).count, from)
}

/** câu giải thích dưới «Số video», kèm chỗ tốn thêm tiền giọng (rỗng = một video) */
export function varietyHint(d: CommandDraft, kind: CommandTarget['kind'], claude = true): string {
  const n = sizeOf(d, kind).count
  const how = varietyOf(d, kind)
  if (how === 'one') return ''
  if (how === 'same') return `Cả ${n} video đọc y nguyên một bài, chỉ khác cảnh và nhạc.`
  if (how === 'vary' && d.script === 'own' && !claude) return `Chưa kết nối Claude nên cả ${n} video đọc chung một bài. Kết nối Claude, hoặc dán đủ ${n} bài («Video 1», «Video 2»…).`
  const text = {
    each: `Bạn viết ${n} bài nên dựng ${n} video, mỗi video đọc một bài.`,
    vary: d.script === 'own' ? 'Video 1 đọc đúng bài của bạn. Từ video 2, Claude viết bài khác hẳn: câu mở đầu, lời đọc, tít.' : 'Video 1 mở bằng đúng câu trên. Từ video 2, Claude viết câu mở đầu, lời và tít khác hẳn.',
    ai: 'Mỗi video một kịch bản riêng: góc kể, câu mở đầu, lời đọc và tít đều khác nhau.',
  }[how]
  const paid = !d.voice || d.voice.type === 'system' || d.voice.type === 'none' ? '' : d.voice.type === 'capcut' ? ` Giọng có dấu ✦ tốn điểm CapCut cho cả ${n} bài.` : ` ${d.voice.type === 'vbee' ? 'Vbee' : 'Dịch vụ giọng đọc'} tính phí cả ${n} bài.`
  return text + paid
}

/** cắt ở chỗ hết từ */
const cut = (s: string, max: number): string => {
  if (s.length <= max) return s
  const at = s.lastIndexOf(' ', max)
  return s.slice(0, at > max * 0.6 ? at : max).trim()
}

export function buildCommand(d: CommandDraft, to: CommandTarget, o: { capcut: boolean }): TemplateJobInput {
  const main = mainOf(d, to.kind)
  const list = ownScripts(d)
  const own = list[0] ?? null
  // ghi hết vào một ô thì ô đó vừa là chủ đề vừa là ghi chú; Thời sự đọc nguyên văn nên không lặp lại thành ghi chú
  const brief = d.text.trim()
  const notes = brief && (to.kind !== 'news' || d.topic.trim() || own) ? { notes: cut(brief, 1000) } : {}
  const title = own ? own.hookTitle || own.hook : main.split('\n')[0]
  const { sec, count } = sizeOf(d, to.kind)
  const voice = d.voice ? { voice: d.voice } : {}
  const mood = d.mood === 'auto' ? {} : { mood: d.mood }
  const topics = takeTopics(d, to.kind)
  const vary = { ...(varietyOf(d, to.kind) === 'vary' ? { vary: true } : {}), ...(topics.length ? { topics } : {}) }
  const said = (s: OwnScript): string => [...s.points.map((x) => x.say), s.ending].filter(Boolean).join(' ')
  return {
    name: cut(to.kind === 'news' ? to.label : `${to.label} ${title}`.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' '), 50),
    origin: 'ui',
    sourceFolders: d.folders,
    count,
    aspect: '9:16',
    // sang CapCut rồi thì xuất ở CapCut; máy không có CapCut thì app tự xuất
    export: { on: !o.capcut, quality: 'standard', hardware: true },
    capcut: { on: o.capcut, ...(to.style ? { style: to.style.id } : {}) },
    template:
      to.kind === 'news'
        ? own
          ? { id: 'news', params: { hook: { text: own.hook, ...voice, ...(own.hookTitle ? { card: { headline: own.hookTitle } } : {}) }, body: { form: 'voice', narration: said(own) }, ...(list.length > 1 ? { scripts: list.map((s) => ({ hook: s.hook, ...(s.hookTitle ? { headline: s.hookTitle } : {}), narration: said(s) })) } : vary), ...mood, ...notes, cta: { on: true, text: 'Theo dõi ngay' } } }
          : { id: 'news', params: { hook: { text: main, ...voice }, body: { form: 'voice', ai: true }, durationSec: sec, ...vary, ...mood, ...notes, cta: { on: true, text: 'Theo dõi ngay' } } }
        : {
            id: to.kind,
            params: {
              topic: cut((own ? title : main).replace(/\s+/g, ' '), 400),
              ...(own ? { hook: own.hook, hookTitle: cut(own.hookTitle, 60), points: own.points, ending: own.ending, ...(list.length > 1 ? { scripts: list.map((s) => ({ ...s, hookTitle: cut(s.hookTitle, 60) })) } : vary) } : { facts: d.facts.trim(), ...vary }),
              ...notes,
              ...mood,
              ...(d.look === 'auto' ? {} : { textLook: d.look }),
              durationSec: sec,
              illustrate: d.images,
              ...voice,
            },
          },
  }
}

/** AI viết thì phải có Claude; tự viết thì không cũng dựng được (ghép cảnh theo tên file) */
export const needsClaude = (d: CommandDraft): boolean => d.script === 'ai'

/** chỗ còn thiếu → câu dễ hiểu (rỗng = dựng được). Thiếu Claude báo riêng ở màn hình, kèm nút */
export function commandProblems(d: CommandDraft, to: CommandTarget): string[] {
  const main = mainOf(d, to.kind)
  const out: string[] = []
  if (!d.folders.length) out.push('Chọn thư mục source.')
  if (!d.voice) out.push('Chọn giọng đọc.')
  if (d.script === 'own') {
    const parts = ownParts(d.own)
    const bad = parts.findIndex((x) => !x.script || x.chars > OWN_MAX)
    const name = parts.length > 1 ? `Bài của video ${bad + 1}` : 'Kịch bản'
    if (d.own.trim().length < 2) out.push('Dán hoặc viết kịch bản.')
    else if (parts.length > OWN_SCRIPTS) out.push(`Mỗi lần dựng tối đa ${OWN_SCRIPTS} kịch bản, bạn đang dán ${parts.length}.`)
    else if (bad >= 0 && parts[bad].chars > OWN_MAX) out.push(`${name} dài quá ${OWN_MAX} ký tự (khoảng 2,5 phút đọc). Rút gọn${parts.length > 1 ? ' giúp tôi' : ', hoặc chia thành nhiều video bằng dòng «Video 1», «Video 2»'}.`)
    else if (bad >= 0) out.push(`${name} cần câu mở đầu và ít nhất một đoạn nội dung.`)
  } else if (main.length < 2) out.push(to.kind === 'news' ? 'Ghi câu mở đầu.' : takeTopics(d, to.kind).length ? 'Ghi chủ đề chung để AI biết các video nói về gì.' : 'Ghi chủ đề của video.')
  else if (to.kind === 'news' && main.length > 400) out.push('Câu mở đầu dài quá 400 ký tự.')
  if (d.text.trim().length > 1000) out.push('Yêu cầu dài quá 1000 ký tự. Chuyển bớt sang «Thông tin sản phẩm».')
  if (!out.length && !TemplateJobSchema.safeParse(buildCommand(d, to, { capcut: true })).success) out.push('Có ô chưa hợp lệ, xem lại giúp tôi.')
  return out
}
