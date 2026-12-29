/** (0.10) Ra lệnh dựng (màn hình trên PC + trang trên điện thoại): nháp, đọc «30 giây», «2 video» trong câu lệnh, dựng job, liệt kê chỗ còn thiếu (hàm thuần) */
import { BOX_TONES, TONE_SAY, type BoxPaint, type BoxTone } from './box-tones'
import { moodOfStyle, textLookOf, type CapcutLook, type CapcutStyle } from './capcut-style'
import { MOOD_KICKER, moodAsked, moodLabel, moodLean, type MusicMood } from './music-mood'
import type { TtsProvider } from './schema/settings'
import { hookHeadline, templateLabel, TemplateJobSchema, type MoodChoice, type PointKind, type PointsParams, type TemplateJob, type TemplateJobInput, type TextLook } from './templates/job'
import { AUTO_TOPIC, REEL_TOPIC, type SfxLevel, type VideoForm } from './templates/form'
import { OWN_MAX, OWN_SCRIPTS, ownParts, parseScripts, scriptSec, scriptsText, shortTitle, type OwnScript } from './templates/own-script'
import { presetOf, styleById } from './templates/presets'
import { aboutMinutes, sizeOfJob, sizeSec } from './templates/progress'
import { pickFor, takeOf, topicList, topicOf, type TakeTopic } from './templates/takes'
import { lineParts, linesText, parseLineScripts, textSec } from './templates/text-form'
import { speechPace } from './templates/timing'

export const COUNTS = [1, 2, 3, 5]
export const SECS = [20, 30, 40, 60, 90]
/** (0.17) các độ dài chọn nhanh; video không có lời thường ngắn hơn */
export const secsOf = (form: VideoForm): number[] => (form === 'text' || form === 'music' ? [15, 20, 30, 40, 60] : SECS)

/** độ dài khi người dùng không đặt: dạng không có lời thường ngắn hơn */
export const USUAL_SEC: Record<VideoForm, number> = { voice: 40, text: 20, music: 20, live: 40 }

export interface CommandDraft {
  folders: string[]
  /** (0.18) clip, ảnh đã bỏ bằng dấu X (đường dẫn file) */
  drop: string[]
  /** 'knowledge' | 'beauty' | 'news', mã «mẫu của tôi» (cc_…), hoặc (0.18) mã mẫu có sẵn (nsv_…, shared/templates/presets.ts) */
  pick: string
  /** (0.17) đọc lời · nhạc và chữ · (0.18) chỉ nhạc · cắt livestream */
  mode: VideoForm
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
  /** (0.17) tiếng động nhiều hay ít, có dán nhãn dán không, có làm ảnh bìa không */
  sfx: SfxLevel
  stickers: boolean
  cover: boolean
  facts: string
  /** người dùng tự bấm chọn; null = lấy theo câu lệnh */
  sec: number | null
  count: number | null
}
export const emptyCommand = (): CommandDraft => ({ folders: [], drop: [], pick: 'knowledge', mode: 'voice', voice: null, script: 'ai', topic: '', text: '', own: '', same: false, takes: [], images: 'off', look: 'auto', mood: 'auto', sfx: 'auto', stickers: true, cover: true, facts: '', sec: null, count: null })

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

export type CommandTarget = { kind: 'news'; style: null; label: string } | { kind: PointKind; style: CapcutStyle | null; label: string; /** (0.17) mẫu kéo theo không khí nhạc này khi để «Tự chọn» */ mood?: MusicMood }
/**
 * (0.18) mẫu thật sự dùng. Kiến thức, Thời sự và các mẫu có sẵn kể bằng lời, bằng chữ thì không dựng chỉ nhạc được nên lấy Beauty; mẫu soạn riêng
 * cho video chỉ nhạc thì ngược lại. Đổi lại dạng cũ là về đúng mẫu đã chọn. Mẫu đã xoá → Kiến thức
 */
export function pickOf(pick: string, styles: CapcutStyle[], mode: VideoForm = 'voice'): string {
  if (styles.some((s) => s.id === pick) || pick === 'beauty') return pick
  const ready = presetOf(pick)
  if (ready && (ready.form === 'music') === (mode === 'music')) return pick
  if (mode === 'music') return 'beauty'
  return pick === 'news' ? 'news' : (ready?.style.kind ?? 'knowledge')
}
/**
 * lựa chọn ở cột «Mẫu» → mẫu gốc + mẫu của tôi; mẫu đã xoá → về Kiến thức. (0.17) Thời sự dựng bằng nhạc và chữ, hoặc cắt từ livestream,
 * thì dùng khung các ý của Kiến thức với nhạc tin tức: khung bản tin luôn cần một câu mở đầu do giọng đọc
 */
export function targetOf(chosen: string, styles: CapcutStyle[], mode: VideoForm = 'voice'): CommandTarget {
  const pick = pickOf(chosen, styles, mode)
  if (pick === 'news') return mode === 'voice' ? { kind: 'news', style: null, label: templateLabel('news') } : { kind: 'knowledge', style: null, label: templateLabel('news'), mood: 'news' }
  if (pick === 'beauty') return { kind: 'beauty', style: null, label: templateLabel('beauty') }
  const style = styleById(pick, styles)
  return style ? { kind: style.kind, style, label: style.name } : { kind: 'knowledge', style: null, label: templateLabel('knowledge') }
}

/**
 * (0.17) chọn mẫu: mẫu đã học và (0.18) mẫu có sẵn mang theo dạng video và chuyện có dán nhãn hay không, ba mẫu gốc thì giữ dạng đang chọn. Công tắc nào
 * người dùng đã tự gạt khác với mẫu cũ thì để yên. (0.18) Đang dựng chỉ nhạc mà bấm Kiến thức, Thời sự thì về dạng có giọng đọc: hai mẫu
 * đó không dựng chỉ nhạc được, không đổi dạng thì bấm như không.
 */
export function withPick(d: CommandDraft, pick: string, styles: CapcutStyle[]): CommandDraft {
  const of = (id: string): CapcutStyle | undefined => styleById(id, styles)
  const form = (id: string): VideoForm | undefined => of(id)?.form
  const stick = (id: string): boolean => of(id)?.stickers ?? true
  const mode = form(pick) ?? (form(d.pick) === d.mode ? 'voice' : d.mode)
  return { ...d, pick, mode: pickOf(pick, styles, mode) === pick ? mode : 'voice', stickers: d.stickers === stick(d.pick) ? stick(pick) : d.stickers }
}

/**
 * (0.17.1) đang để dạng chỉ nhạc và chữ mà lời dặn lại nói tới giọng đọc («chữ gas đọc thành ga», «giọng nữ miền Nam»): phải hỏi lại, đừng lẳng lặng
 * dựng ra clip không giọng. «giọng văn», «giọng điệu» là cách viết nên không tính; «không cần giọng đọc» cũng không
 */
const VOICE_WORDS = /giọng (?:đọc|nói|nam|nữ|miền|bắc|trung|trẻ|trầm|ấm|người|capcut|vbee)|lồng tiếng|thuyết minh|phát âm|voice|đọc (?:thành|là|chậm|nhanh|rõ|to|diễn cảm)/i
const NO_VOICE = /(?:không|khỏi|đừng|bỏ|tắt)\s+(?:cần |có |dùng |thêm |lấy |phải )*(?:giọng|lồng tiếng|thuyết minh|voice|ai đọc|đọc)/i
/** (0.18) cắt livestream thì «giọng nói rõ», «đọc chậm lại» là nói về người trong clip: chỉ hỏi khi rõ là muốn app viết lời và đọc */
const READ_WORDS = /giọng đọc|lồng tiếng|thuyết minh|phát âm|voice|đọc (?:thành|là)|kịch bản/i
export function wantsVoice(d: CommandDraft, to: CommandTarget): boolean {
  if (d.mode === 'voice' || to.kind === 'news' || writerOf(d) === 'own') return false
  const said = `${d.topic}\n${d.text}`.normalize('NFC')
  return (d.mode === 'live' ? READ_WORDS : VOICE_WORDS).test(said) && !NO_VOICE.test(said)
}

/** (0.17.1) lấy lại lượt không có giọng để dựng cho có giọng đọc: đang ở độ dài quen của dạng cũ thì về độ dài quen của dạng có giọng */
export const withVoice = (d: CommandDraft): CommandDraft => ({ ...d, mode: 'voice', sec: d.sec === USUAL_SEC[d.mode] ? null : d.sec })

/** (0.17) ai viết phần lời, phần chữ: cắt livestream và (0.18) chỉ nhạc thì luôn là AI chọn, dù ô «Tự viết» đang bật ở dạng khác */
export const writerOf = (d: CommandDraft): CommandDraft['script'] => (d.mode === 'live' || d.mode === 'music' ? 'ai' : d.script)

/** (0.14) các bài người dùng tự viết; AI viết thì rỗng */
export const ownScripts = (d: CommandDraft): OwnScript[] => (writerOf(d) === 'own' ? (d.mode === 'text' ? parseLineScripts : parseScripts)(d.own) : [])

/**
 * câu chính của lệnh: chủ đề, cả lệnh viết gộp một ô như bản cũ, hoặc (0.15) chủ đề các video gộp lại khi video nào cũng đã ghi rõ mà ô
 * chủ đề chung để trống. Thời sự đọc nguyên văn câu này nên không gộp thay được
 */
const mainOf = (d: CommandDraft, kind: CommandTarget['kind']): string => {
  const auto = kind === 'news' ? undefined : AUTO_TOPIC[d.mode]
  const said = d.topic.trim() || (auto ? '' : d.text.trim())
  if (said || kind === 'news') return said
  const topics = takeTopics(d, kind)
  if (auto) return topics.filter(Boolean).join('; ') || auto
  return topics.length && topics.every((_, i) => (d.takes[i]?.text.trim().length ?? 0) > 1) ? topics.join('; ') : ''
}

/**
 * độ dài + số video sẽ dùng: người dùng bấm chọn thắng câu lệnh. Thời sự đọc nguyên văn câu mở đầu nên không dò trong đó; tự viết
 * kịch bản thì dài đúng bằng lời đọc, dán nhiều bài thì mỗi bài một video
 */
export function sizeOf(d: CommandDraft, kind: CommandTarget['kind']): { sec: number; count: number } {
  const mine = writerOf(d) === 'own'
  const text = d.mode === 'text' && kind !== 'news'
  const said = readCommand(mine ? d.text : kind === 'news' ? (d.topic.trim() ? d.text : '') : `${d.topic}\n${d.text}`)
  const usual = USUAL_SEC[kind === 'news' ? 'voice' : d.mode]
  if (mine) {
    const own = ownScripts(d)
    return { sec: own.length ? Math.min(120, Math.max(15, Math.max(...own.map((s) => (text ? textSec(s) : scriptSec(s, d.voice)))))) : (d.sec ?? usual), count: own.length > 1 ? own.length : (d.count ?? said.count ?? 1) }
  }
  return { sec: d.sec ?? said.sec ?? usual, count: d.count ?? said.count ?? 1 }
}

export interface Vibe {
  /** câu giải thích dưới hàng «Chữ» và «Nhạc» */
  look: string
  music: string
  /** (0.16) kiểu chữ và không khí nhạc sẽ dùng, tính cả khi để «Tự chọn»; mood rỗng = app chọn theo nội dung lúc dựng */
  lookNow: 'box' | 'slim' | 'sample'
  moodNow: string
  /** nhãn nhỏ trên hộp tít khi Claude chưa viết */
  kicker: string
}
/** (0.17) nối vào câu nói về nhạc ở máy có CapCut */
export const FROM_CAPCUT = ' Lấy bài trong kho CapCut trên máy trước.'

/** (0.18) bộ màu của hộp tít: mẫu có sẵn có màu riêng, còn lại Beauty tông hồng, chuyện khác đỏ đen */
export const toneOf = (to: CommandTarget): BoxTone => to.style?.tone ?? (to.kind === 'beauty' ? 'soft' : 'hot')

/** (0.13) nói trước chữ và nhạc sẽ ra sao, để người dùng khỏi đoán «Tự chọn» là gì (hàm thuần) */
export function vibeHints(d: CommandDraft, to: CommandTarget): Vibe {
  const own = ownScripts(d)[0]
  const asked = d.mood === 'auto' ? moodAsked(d.text) : d.mood
  const lean = moodLean({
    user: asked ?? undefined,
    sample: moodOfStyle(to.style) ?? (to.kind === 'news' ? undefined : to.mood),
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
  const lookNow = to.kind === 'news' ? 'box' : textLookOf(d.look, to.kind, to.style)
  const look = to.kind === 'news' ? '' : { box: TONE_SAY[toneOf(to)], slim: 'Tít trắng gọn, đặt thẳng trên hình.', sample: 'Đúng phông và màu chữ của mẫu đã chọn.' }[lookNow]
  return { look, music, lookNow, moodNow: name, kicker: lean ? MOOD_KICKER[lean.mood] : '' }
}

/** (0.16) kiểu chữ vẽ trên khung video ở màn chính và trên điện thoại */
export interface CoverLook {
  /** nhãn nhỏ đè trên hộp */
  kicker: string
  /** (0.18) 'none' = video chỉ có nhạc, trên hình không có chữ nào */
  look: 'box' | 'slim' | 'sample' | 'none'
  /** (0.18) ba màu của hộp tít */
  paint: BoxPaint
  /** chữ học từ mẫu */
  sample?: CapcutLook
}
/** chữ trên khung sẽ ra sao; nhãn là nhãn tạm cho tới khi có kịch bản */
export const coverOf = (d: CommandDraft, to: CommandTarget, vibe: Vibe = vibeHints(d, to)): CoverLook => ({
  kicker: vibe.kicker || (to.kind === 'news' ? 'TIN NÓNG' : 'BẠN CÓ BIẾT'),
  look: d.mode === 'music' && to.kind !== 'news' ? 'none' : vibe.lookNow,
  paint: BOX_TONES[toneOf(to)],
  ...(to.style?.hook ? { sample: to.style.hook } : {}),
})
/** (0.16) câu hiện trên khung của video thứ `i` lúc đang soạn, chưa có kịch bản */
export function draftTitle(d: CommandDraft, kind: CommandTarget['kind'], i: number, claude = true): string {
  const own = ownScripts(d)
  const mine = own[own.length > 1 ? i : 0]
  if (mine && (own.length > 1 || i === 0 || varietyOf(d, kind) === 'same')) return mine.hookTitle || shortTitle(mine.hook)
  if (kind === 'news' && i === 0) return d.topic.trim() ? hookHeadline(d.topic) : 'Câu mở đầu của bạn ở đây'
  const from = takesFrom(d, kind, claude)
  const take = takesNow(d, kind)[i]
  // (0.18) chỉ nhạc thì không có tít, đây chỉ là tên gọi của khung
  if (d.mode === 'music' && kind !== 'news') return (from !== null && topicOf(take)) || shortTitle(d.topic, 32) || REEL_TOPIC
  if (from === null || i < from) return 'Tít của bạn ở đây'
  return take?.pick || shortTitle(take?.text ?? '', 32) || 'AI tự chọn'
}

/**
 * (0.14) nhiều video thì lời và giọng khác nhau ra sao: 'one' = một video · 'each' = mỗi video một bài người dùng viết · 'vary' = video 1
 * đúng bài / câu người dùng ghi, các video sau Claude viết khác · 'ai' = Claude viết mỗi video một kịch bản · 'same' = đọc chung một bài
 */
export function varietyOf(d: CommandDraft, kind: CommandTarget['kind']): 'one' | 'each' | 'vary' | 'ai' | 'same' {
  if (sizeOf(d, kind).count < 2) return 'one'
  if (writerOf(d) === 'own') return ownScripts(d).length > 1 ? 'each' : d.same ? 'same' : 'vary'
  return kind === 'news' ? 'vary' : 'ai'
}
/**
 * (0.15) video đầu tiên chọn được chủ đề riêng (0 = video 1): chỉ bài Claude viết mới có chủ đề. Tự viết một bài thì video 1 đọc đúng bài
 * đó nên bắt đầu từ video 2. null = không video nào (một video, tự viết đủ bài, đọc chung một bài, chưa có Claude)
 */
export function takesFrom(d: CommandDraft, kind: CommandTarget['kind'], claude = true): number | null {
  const how = varietyOf(d, kind)
  if (how === 'ai' || (how === 'vary' && writerOf(d) === 'ai')) return 0
  return how === 'vary' && claude ? 1 : null
}
/** (0.18) chủ đề từng video, bỏ những chủ đề đã chọn cho dạng video khác: trên màn hình không thấy thì cũng không gửi */
const takesNow = (d: CommandDraft, kind: CommandTarget['kind']): TakeTopic[] => d.takes.map((t) => ({ ...t, pick: pickFor(t.pick, kind, d.mode) }))
/** (0.15) chủ đề từng video gửi cho Claude; không video nào ghi → [] */
export function takeTopics(d: CommandDraft, kind: CommandTarget['kind']): string[] {
  const from = takesFrom(d, kind)
  return from === null ? [] : topicList(takesNow(d, kind), sizeOf(d, kind).count, from)
}

/** các video khác nhau ra sao (rỗng = một video) */
export function varietyText(d: CommandDraft, kind: CommandTarget['kind'], claude = true): string {
  const n = sizeOf(d, kind).count
  const how = varietyOf(d, kind)
  const form = kind === 'news' ? 'voice' : d.mode
  if (form === 'live' && how !== 'one') return 'Mỗi video lấy những đoạn khác nhau, một bài nhạc riêng.'
  if (form === 'music' && how !== 'one') return 'Mỗi video một bộ cảnh, một bài nhạc.'
  if (form === 'text' && how !== 'one')
    return how === 'vary' && !claude
      ? `Chưa kết nối Claude nên cả ${n} video dùng chung một bộ chữ.`
      : { same: `Cả ${n} video dùng chung bộ chữ này, chỉ khác cảnh và nhạc.`, each: `Bạn viết ${n} bộ chữ nên dựng ${n} video.`, vary: 'Video 1 đúng chữ của bạn. Từ video 2, Claude viết bộ chữ khác hẳn.', ai: 'Mỗi video một bộ chữ, một bài nhạc.' }[how]
  if (how === 'vary' && d.script === 'own' && !claude) return `Chưa kết nối Claude nên cả ${n} video đọc chung một bài. Kết nối Claude, hoặc dán đủ ${n} bài («Video 1», «Video 2»…).`
  return {
    one: '',
    same: `Cả ${n} video đọc y nguyên một bài, chỉ khác cảnh và nhạc.`,
    each: `Bạn viết ${n} bài nên dựng ${n} video, mỗi video đọc một bài.`,
    vary: d.script === 'own' ? 'Video 1 đọc đúng bài của bạn. Từ video 2, Claude viết bài khác hẳn: câu mở đầu, lời đọc, tít.' : 'Video 1 mở bằng đúng câu của bạn. Từ video 2, Claude viết câu mở đầu, lời và tít khác hẳn.',
    ai: 'Mỗi video một kịch bản, một bài nhạc, chung một giọng.',
  }[how]
}
/** câu giải thích dưới «Số video», kèm chỗ tốn thêm tiền giọng (rỗng = một video) */
export const varietyHint = (d: CommandDraft, kind: CommandTarget['kind'], claude = true): string =>
  varietyOf(d, kind) === 'one' ? '' : [varietyText(d, kind, claude), varietyOf(d, kind) === 'same' ? '' : voiceCost(d, kind, claude)].filter(Boolean).join(' ')
/** (0.16) giọng này tốn thêm gì; rỗng = không tốn */
export function voiceCost(d: CommandDraft, kind: CommandTarget['kind'], claude = true): string {
  if ((d.mode !== 'voice' && kind !== 'news') || !d.voice || d.voice.type === 'system' || d.voice.type === 'none') return ''
  const how = varietyOf(d, kind)
  const n = how === 'one' || how === 'same' || (how === 'vary' && d.script === 'own' && !claude) ? 1 : sizeOf(d, kind).count
  const all = n > 1 ? ` cho cả ${n} bài` : ''
  return d.voice.type === 'capcut' ? `Giọng có dấu ✦ tốn điểm CapCut${all}.` : `${d.voice.type === 'vbee' ? 'Vbee' : 'Dịch vụ giọng đọc'} tính phí${n > 1 ? ` cả ${n} bài` : ' theo số chữ'}.`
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
  const form = to.kind === 'news' ? 'voice' : d.mode
  // (0.18) chỉ nhạc thì trên hình không có gì ngoài cảnh quay: kiểu chữ, nhãn dán, ảnh AI, thông tin sản phẩm đang chọn cho dạng khác không đi theo
  const bare = form === 'music'
  const voice = d.voice && form === 'voice' ? { voice: d.voice } : {}
  const mood = d.mood === 'auto' ? (to.kind !== 'news' && to.mood ? { mood: to.mood } : {}) : { mood: d.mood }
  const topics = takeTopics(d, to.kind)
  const vary = { ...(varietyOf(d, to.kind) === 'vary' ? { vary: true } : {}), ...(topics.length ? { topics } : {}) }
  const said = (s: OwnScript): string => [...s.points.map((x) => x.say), s.ending].filter(Boolean).join(' ')
  // giọng đọc thì tít phải ngắn cho vừa hộp; chỉ có chữ thì câu trên hình chính là nội dung, để nguyên
  const head = (s: OwnScript): string => cut(s.hookTitle, form === 'text' ? 90 : 60)
  return {
    // (0.16) mẫu của tôi hay có tên dài, ghép vào là hết chỗ cho chủ đề: lượt nào cũng mang tên mẫu, trong CapCut không phân biệt được
    name: cut(to.kind === 'news' ? to.label : `${to.style ? '' : to.label} ${title}`.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim(), 50),
    origin: 'ui',
    sourceFolders: d.folders,
    ...(d.drop.length ? { dropFiles: d.drop } : {}),
    count,
    aspect: '9:16',
    // sang CapCut rồi thì xuất ở CapCut; máy không có CapCut thì app tự xuất
    export: { on: !o.capcut, quality: 'standard', hardware: true },
    capcut: { on: o.capcut, ...(to.style ? { style: to.style.id } : {}) },
    ...(d.sfx === 'auto' ? {} : { sfx: d.sfx }),
    ...(d.stickers && !bare ? { stickers: true } : {}),
    ...(d.cover ? { cover: true } : {}),
    template:
      to.kind === 'news'
        ? own
          ? { id: 'news', params: { hook: { text: own.hook, ...voice, ...(own.hookTitle ? { card: { headline: own.hookTitle } } : {}) }, body: { form: 'voice', narration: said(own) }, ...(list.length > 1 ? { scripts: list.map((s) => ({ hook: s.hook, ...(s.hookTitle ? { headline: s.hookTitle } : {}), narration: said(s) })) } : vary), ...mood, ...notes, cta: { on: true, text: 'Theo dõi ngay' } } }
          : { id: 'news', params: { hook: { text: main, ...voice }, body: { form: 'voice', ai: true }, durationSec: sec, ...vary, ...mood, ...notes, cta: { on: true, text: 'Theo dõi ngay' } } }
        : {
            id: to.kind,
            params: {
              topic: cut((own ? title : main).replace(/\s+/g, ' '), 400),
              ...(form === 'voice' ? {} : { form }),
              ...(own ? { hook: own.hook, hookTitle: head(own), points: own.points, ending: own.ending, ...(list.length > 1 ? { scripts: list.map((s) => ({ ...s, hookTitle: head(s) })) } : vary) } : { facts: bare ? '' : d.facts.trim(), ...vary }),
              ...notes,
              ...mood,
              ...(d.look === 'auto' || bare ? {} : { textLook: d.look }),
              durationSec: sec,
              illustrate: form === 'live' || bare ? 'off' : d.images,
              ...voice,
            },
          },
  }
}

/** (0.16) dựng lệnh này mất chừng bao lâu, kể cả khi còn thiếu source hay chủ đề. `seen` = app đã xem source này rồi */
export function commandMinutes(d: CommandDraft, to: CommandTarget, o: { capcut: boolean; seen: boolean; /** (0.17) số giây video phải nghe (livestream) hoặc phải đo lần đầu */ sourceSec?: number }): string {
  // livestream dài bao nhiêu thì nghe lâu bấy nhiêu, chưa chọn clip thì khỏi đoán
  if (d.mode === 'live' && to.kind !== 'news' && !o.sourceSec) return ''
  // chưa ghi chủ đề vẫn đoán được, vì độ dài và số video mới là thứ quyết định
  const job = TemplateJobSchema.safeParse(buildCommand({ ...d, folders: ['/'], topic: d.topic.trim().length > 1 ? d.topic : 'Chủ đề' }, to, o))
  return job.success ? aboutMinutes(sizeSec(sizeOfJob(job.data, o.seen, o.sourceSec))) : ''
}

/**
 * (0.16) lệnh viết ra kịch bản nào: đổi source, chủ đề, độ dài… thì kịch bản đang xem không còn đúng. Đổi giọng thì chỉ tính khi giọng mới
 * đọc nhanh chậm khác hẳn, vì số chữ viết theo tốc độ đọc
 */
export const scriptKey = (d: CommandDraft, to: CommandTarget): string => JSON.stringify([buildCommand({ ...d, voice: null, sfx: 'auto', stickers: false, cover: false }, to, { capcut: true }), d.mode === 'voice' ? speechPace(d.voice) : 0, sizeOf(d, to.kind)])

/** so nội dung, không kể thứ tự ghi và các mục bỏ trống */
const sameAs = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
  return Array.isArray(a) === Array.isArray(b) && keys.every((k) => sameAs((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

/** (0.16) lượt dựng cũ hiện lại ở cột lệnh để xem. Lượt làm từ «Mẫu nhanh» có thứ cột lệnh không có thì chỉ hiện được phần chung */
export function roughDraft(old: TemplateJob, styles: CapcutStyle[] = []): CommandDraft {
  const read = TemplateJobSchema.safeParse(old)
  if (!read.success) return { ...emptyCommand(), folders: old.sourceFolders, drop: old.dropFiles ?? [], count: old.count }
  const job = read.data
  const t = job.template
  const p = t.params
  const typed: OwnScript[] = t.id === 'news'
    ? t.params.scripts?.map((s) => ({ hook: s.hook, hookTitle: s.headline ?? '', points: [{ title: '', say: s.narration, auto: true }], ending: '' })) ??
      (t.params.body.form === 'voice' && t.params.body.narration ? [{ hook: t.params.hook.text, hookTitle: t.params.hook.card.headline ?? '', points: [{ title: '', say: t.params.body.narration, auto: true }], ending: '' }] : [])
    : (t.params.scripts ?? (t.params.points.length ? [{ hook: t.params.hook, hookTitle: t.params.hookTitle, points: t.params.points, ending: t.params.ending }] : []))
  const own = typed.length > 0
  const mode = t.id === 'news' ? 'voice' : t.params.form
  const style = styleById(job.capcut?.style, styles)
  const topic = t.id === 'news' ? t.params.hook.text : t.params.topic
  const said = topic === AUTO_TOPIC[mode] ? '' : topic
  return {
    ...emptyCommand(),
    folders: job.sourceFolders,
    drop: job.dropFiles ?? [],
    pick: style?.id ?? t.id,
    mode,
    voice: (t.id === 'news' ? t.params.hook.voice : t.params.voice) ?? null,
    script: own ? 'own' : 'ai',
    topic: own ? '' : said,
    text: p.notes ?? '',
    own: !own ? '' : mode === 'text' ? linesText(typed) : scriptsText(typed, true),
    same: own && typed.length === 1 && job.count > 1 && !p.vary,
    takes: (p.topics ?? []).map((x) => takeOf(x, t.id, mode)),
    mood: p.mood,
    sfx: job.sfx ?? 'auto',
    stickers: Boolean(job.stickers),
    cover: Boolean(job.cover),
    ...(t.id === 'news' ? {} : { images: t.params.illustrate, look: t.params.textLook, facts: t.params.facts }),
    sec: own ? null : (p.durationSec ?? null),
    count: job.count,
  }
}

/**
 * (0.16) «DÙNG LẠI LỆNH»: lượt dựng cũ → nháp để sửa rồi dựng lại, ngược với `buildCommand`. Dựng thử lại lệnh từ nháp phải ra đúng lệnh cũ,
 * không thì null: lượt đó dùng thứ ô soạn không có (nhạc chỉ định sẵn, giọng thu âm, giữ tiếng thật trong clip…), lấy lại là mất mà không báo
 */
export function draftOfJob(old: TemplateJob, styles: CapcutStyle[] = []): CommandDraft | null {
  const read = TemplateJobSchema.safeParse(old)
  if (!read.success || read.data.batch || read.data.aspect !== '9:16' || read.data.excludeFiles?.length) return null
  const job = read.data
  const d = roughDraft(job, styles)
  const own = d.script === 'own'
  const again = TemplateJobSchema.safeParse(buildCommand(d, targetOf(d.pick, styles, d.mode), { capcut: Boolean(job.capcut?.on) }))
  // độ dài khi tự viết là số app ước theo lời, bản cũ ước khác; bài đã bấm «Viết lại» thì lấy lại lệnh chứ không lấy lại từng lần bấm
  const bare = (x: TemplateJob): unknown => ({ count: x.count, id: x.template.id, params: { ...x.template.params, redo: undefined, ...(own ? { durationSec: undefined } : {}) } })
  return again.success && sameAs(bare(again.data), bare(job)) ? d : null
}

/** AI viết, hoặc AI chọn đoạn trong livestream, thì phải có Claude; tự viết thì không cũng dựng được (ghép cảnh theo tên file), (0.18) chỉ nhạc cũng vậy (chọn khúc đẹp theo số đo) */
export const needsClaude = (d: CommandDraft): boolean => writerOf(d) === 'ai' && d.mode !== 'music'

/** chỗ còn thiếu → câu dễ hiểu (rỗng = dựng được). Thiếu Claude báo riêng ở màn hình, kèm nút */
export const commandProblems = (d: CommandDraft, to: CommandTarget): string[] => commandGaps(d, to).map((x) => x.say)

/** (0.16) còn thiếu ở ô nào, để bấm «Dựng» thì đưa người dùng tới đúng ô đó */
export type GapAt = 'folders' | 'voice' | 'own' | 'topic' | 'text'
export function commandGaps(d: CommandDraft, to: CommandTarget): { at: GapAt; say: string }[] {
  const main = mainOf(d, to.kind)
  const out: { at: GapAt; say: string }[] = []
  const add = (at: GapAt, say: string): void => void out.push({ at, say })
  if (!d.folders.length) add('folders', d.mode === 'live' && to.kind !== 'news' ? 'Chọn video livestream.' : 'Chọn thư mục source.')
  if (!d.voice && (d.mode === 'voice' || to.kind === 'news')) add('voice', 'Chọn giọng đọc.')
  if (writerOf(d) === 'own') {
    const text = d.mode === 'text' && to.kind !== 'news'
    const parts = text ? lineParts(d.own) : ownParts(d.own)
    const bad = parts.findIndex((x) => !x.script || x.chars > OWN_MAX)
    const name = parts.length > 1 ? `Bài của video ${bad + 1}` : 'Kịch bản'
    if (d.own.trim().length < 2) add('own', text ? 'Viết chữ sẽ hiện trên hình.' : 'Dán hoặc viết kịch bản.')
    else if (text && bad >= 0 && parts[bad].chars <= OWN_MAX) add('own', `${parts.length > 1 ? name : 'Video'} cần ít nhất hai dòng chữ, mỗi dòng là một câu trên hình.`)
    else if (parts.length > OWN_SCRIPTS) add('own', `Mỗi lần dựng tối đa ${OWN_SCRIPTS} kịch bản, bạn đang dán ${parts.length}.`)
    else if (bad >= 0 && parts[bad].chars > OWN_MAX) add('own', `${name} dài quá ${OWN_MAX} ký tự (khoảng 2,5 phút đọc). Rút gọn${parts.length > 1 ? ' giúp tôi' : ', hoặc chia thành nhiều video bằng dòng «Video 1», «Video 2»'}.`)
    else if (bad >= 0) add('own', `${name} cần câu mở đầu và ít nhất một đoạn nội dung.`)
  } else if (main.length < 2) add('topic', to.kind === 'news' ? 'Ghi câu mở đầu.' : takeTopics(d, to.kind).length ? 'Ghi chủ đề chung để AI biết các video nói về gì.' : 'Ghi chủ đề của video.')
  else if (to.kind === 'news' && main.length > 400) add('topic', 'Câu mở đầu dài quá 400 ký tự.')
  if (d.text.trim().length > 1000) add('text', 'Yêu cầu dài quá 1000 ký tự. Chuyển bớt sang «Thông tin sản phẩm».')
  if (!out.length && !TemplateJobSchema.safeParse(buildCommand(d, to, { capcut: true })).success) add(writerOf(d) === 'own' ? 'own' : 'topic', 'Có ô chưa hợp lệ, xem lại giúp tôi.')
  return out
}
