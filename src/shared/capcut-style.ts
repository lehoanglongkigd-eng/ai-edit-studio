/** (0.10) «MẪU CỦA TÔI» — phong cách học từ dự án CapCut người dùng tự dựng: nhịp cắt, chuyển cảnh, chữ, nhạc, tiếng động */
import { z } from 'zod'
import { BoxToneSchema } from './box-tones'
import { CAPCUT_LINK } from './gallery'
import { moodLabel, MusicMoodSchema, type MusicMood } from './music-mood'
import { FORM_LABEL, VideoFormSchema, type VideoForm } from './templates/form'
import type { PointKind, TextLook } from './templates/job'
import { shortTitle } from './templates/own-script'

export const CapcutLookSchema = z.object({
  /** file phông trên máy */
  font: z.string().optional(),
  /** (0.18) mẫu có sẵn: một phông trong bộ phông của app (shared/fonts.ts), CapCut dùng file cùng họ trên máy */
  css: z.object({ id: z.string(), weight: z.number() }).optional(),
  /** cỡ chữ theo thang CapCut (đã nhân tỉ lệ phóng của đoạn chữ) */
  size: z.number().min(4).max(30),
  color: z.string(),
  /** width = tỉ lệ theo cỡ chữ (như CapCut) */
  stroke: z.object({ color: z.string(), width: z.number().min(0).max(0.3) }).optional(),
  background: z.object({ color: z.string(), radius: z.number().min(0).max(1) }).optional(),
  upper: z.boolean(),
  /** vị trí dọc của CapCut: 1 = mép trên, −1 = mép dưới */
  y: z.number().min(-1).max(1),
  /** hiệu ứng chạy vào (mã + tên trong kho CapCut); bỏ trống = người dùng không dùng */
  anim: z.object({ id: z.string(), name: z.string() }).optional(),
})
export type CapcutLook = z.infer<typeof CapcutLookSchema>

export const CapcutStyleSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(60),
  /** (0.18) người dùng tự đặt lại tên: học lại clip đó thì giữ tên này */
  named: z.boolean().optional(),
  /** cách kể: mẫu gốc dùng để viết lời + chia ý */
  kind: z.enum(['knowledge', 'beauty']),
  /** tên các dự án / video đã học */
  from: z.array(z.string()),
  /** (0.11) link video đã học */
  link: z.string().max(500).optional(),
  createdAt: z.string(),
  /** giây mỗi cảnh (trung vị) */
  shotSec: z.number().min(0.3).max(10),
  /** (0.13) riêng 3 giây đầu, khi video mẫu mở đầu nhanh hơn phần sau */
  hookShotSec: z.number().min(0.2).max(10).optional(),
  /** số chuyển cảnh mỗi phút (0 = cắt thẳng hết) */
  transPerMin: z.number().min(0),
  /** chuyển cảnh hay dùng, nhiều nhất trước */
  transitions: z.array(z.object({ id: z.string(), name: z.string() })).max(8),
  /** tít mở đầu / tít từng ý / phụ đề; thiếu = theo mẫu gốc */
  hook: CapcutLookSchema.optional(),
  title: CapcutLookSchema.optional(),
  sub: CapcutLookSchema.optional(),
  /** độ to nhạc khi có giọng + các bài đã dùng */
  musicVolume: z.number().min(0).max(1).optional(),
  music: z.array(z.object({ name: z.string(), path: z.string() })).max(12),
  sfxVolume: z.number().min(0).max(3).optional(),
  /** (0.13) không khí nhạc của video mẫu */
  mood: MusicMoodSchema.optional(),
  /** (0.13) tít của mẫu nằm trong hộp / thẻ có viền hay chữ đặt thẳng lên hình */
  boxed: z.boolean().optional(),
  /** (0.11) cách kể của video mẫu (Claude xem rồi ghi lại) — đưa vào lúc viết kịch bản */
  guide: z.array(z.string().max(400)).max(14).optional(),
  /** (0.17) mẫu là video đọc lời, chỉ nhạc và chữ, hay lời nói thật cắt từ video dài; bỏ trống = mẫu học từ bản cũ */
  form: VideoFormSchema.optional(),
  /** (0.17) một khung hình của video mẫu để nhận ra mẫu (file trong thư mục dữ liệu của app) */
  cover: z.string().max(600).optional(),
  /** (0.18) vài giây đầu của clip mẫu, bản nhỏ, để rê chuột vào là xem lại được */
  clip: z.string().max(600).optional(),
  /** (0.17) mẫu dùng bao nhiêu tiếng động, có dán nhãn hay không */
  sfx: z.enum(['none', 'few', 'many']).optional(),
  stickers: z.boolean().optional(),
  /** (0.18) mẫu có sẵn: kiểu chữ khi người dùng để «Tự chọn», bộ màu của hộp tít, các kiểu chuyển cảnh hay dùng */
  look: z.enum(['box', 'slim', 'sample']).optional(),
  tone: BoxToneSchema.optional(),
  moves: z.array(z.string()).max(6).optional(),
})
export type CapcutStyle = z.infer<typeof CapcutStyleSchema>

/** (0.17) app nhận ra gì ở một clip mẫu ngoài kiểu chữ và nhịp cắt; `form` bỏ trống = chưa biết có ai nói hay không */
export interface SampleAbout {
  form?: VideoForm
  subject: CapcutStyle['kind']
  name: string
  /** khung hình dễ nhận ra nhất, giây */
  coverSec: number
  sfx: NonNullable<CapcutStyle['sfx']>
  stickers?: boolean
}

/** (0.18) tên mẫu app tự đặt dài tối đa chừng này chữ cái: đủ đọc trọn dưới hình đại diện */
export const NAME_MAX = 30
/**
 * (0.18) mẫu học từ bản cũ mang nguyên tên video («Đừng bao giờ chủ quan khi dùng bình gas, một phút lơ là có t»): đặt lại theo loại video Claude đã
 * ghi ở dòng đầu phần cách kể («Video tin tức pháp luật / an toàn dạng dọc của…» → «Tin tức pháp luật»), không có thì rút gọn tên video (hàm thuần)
 */
export function tidyName(s: CapcutStyle): string {
  const title = s.from[0] ?? ''
  if (s.named || !fromVideo(s) || s.name.length <= NAME_MAX || !title.startsWith(s.name.slice(0, NAME_MAX))) return s.name
  const kind = (s.guide?.[0] ?? '')
    .replace(/^(?:đây là |một |clip |video )+/iu, '')
    .split(/[:/,.;(–—]| - | dạng | của | với | kiểu | trên | nơi | có | mà | dọc| ngang/iu)[0]
    .trim()
  const words = kind.split(/\s+/).filter(Boolean)
  const named = words.length >= 2 && kind.length <= NAME_MAX ? kind : shortTitle(s.name, NAME_MAX)
  return named ? named[0].toUpperCase() + named.slice(1) : s.name
}
/** hai mẫu trùng tên thì thêm số cho khỏi lẫn (hàm thuần) */
export function freeName(name: string, taken: string[]): string {
  const has = new Set(taken.map((x) => x.toLowerCase()))
  let out = name
  for (let n = 2; has.has(out.toLowerCase()); n++) out = `${name} ${n}`
  return out
}

/** (0.13) mẫu học từ video (link / file) chứ không phải từ dự án CapCut người dùng tự dựng (hàm thuần) */
export const fromVideo = (s: Pick<CapcutStyle, 'link' | 'guide'>): boolean => Boolean(s.link || s.guide?.length)

/**
 * (0.13) không khí nhạc của mẫu (hàm thuần). Mẫu học từ bản cũ chưa lưu mood → đoán từ phần Claude ghi cách kể; chỉ nhận khi nói rõ
 * là video tin tức / cảnh báo / kịch tính, còn lại để trống cho app chọn theo nội dung.
 */
export function moodOfStyle(s: Pick<CapcutStyle, 'mood' | 'guide' | 'name'> | null): MusicMood | undefined {
  if (!s) return undefined
  if (s.mood) return s.mood
  const text = ` ${[s.name, ...(s.guide ?? [])].join(' ')} `.toLowerCase().normalize('NFC')
  if (/kịch tính|hồi hộp|căng thẳng|giật tít|hóng biến|gay cấn/.test(text)) return 'dramatic'
  return /tin tức|thời sự|bản tin|tin nóng|phóng sự/.test(text) ? 'news' : undefined
}

/** (0.13) video mẫu để nhạc thấp hơn giọng bao nhiêu dB; mẫu từ dự án CapCut thì đã có âm lượng thật nên không cần (hàm thuần) */
export const musicUnder = (s: Pick<CapcutStyle, 'musicVolume' | 'link' | 'guide'> | null): number | undefined => (s?.musicVolume && fromVideo(s) ? -20 * Math.log10(s.musicVolume) : undefined)

/** (0.13) giây mỗi cảnh trong 3 giây đầu của video mẫu; mẫu học từ bản cũ chỉ có trong phần ghi chú (hàm thuần) */
export function hookShotOf(s: Pick<CapcutStyle, 'hookShotSec' | 'guide'>): number | undefined {
  const m = s.hookShotSec ?? Number(/3 giây đầu cắt nhanh hơn phần sau: khoảng ([\d.]+) giây mỗi shot/.exec((s.guide ?? []).join('\n'))?.[1])
  return m > 0 ? m : undefined
}

/** (0.13) một câu tả video mẫu (Claude ghi lúc học) để Claude chọn nhạc cho giống (hàm thuần) */
export const vibeOf = (s: Pick<CapcutStyle, 'guide'> | null): string => s?.guide?.[0]?.trim().slice(0, 300) ?? ''

/**
 * (0.13) kiểu chữ thật sự dùng (hàm thuần). «Tự chọn»: mẫu học từ dự án CapCut của chính người dùng → đúng chữ của họ; Kiến thức →
 * hộp chữ như «Mẫu nhanh»; Beauty → theo mẫu nếu có (hộp khi mẫu cũng dùng hộp), không có mẫu thì chữ gọn.
 */
export function textLookOf(choice: TextLook, kind: PointKind, style: CapcutStyle | null): 'box' | 'slim' | 'sample' {
  const plain = kind === 'beauty' ? 'slim' : 'box'
  if (choice === 'sample') return style ? (style.look ?? 'sample') : plain
  if (choice !== 'auto') return choice
  if (!style) return plain
  if (style.look) return style.look
  if (!fromVideo(style)) return 'sample'
  return kind === 'knowledge' || style.boxed ? 'box' : 'sample'
}

/** một dự án CapCut trong danh sách để chọn học */
export interface CapcutDraftInfo {
  name: string
  durationSec: number
  updatedAt: number
  cover?: string
  /** do app này tạo ra */
  mine?: boolean
}
export interface CapcutLearnRequest {
  drafts: string[]
  name: string
  kind: CapcutStyle['kind']
}

/** (0.11) học từ một video trên máy (vừa tải từ link hoặc người dùng chọn file) */
/** link video học được: TikTok, YouTube, (0.18) mẫu trên trang CapCut */
const CLIP_LINK = /^(?:https?:\/\/)?(?:www\.|m\.|vm\.|vt\.)?(?:tiktok\.com|youtube\.com|youtu\.be)\/\S+$/i
export const isLearnLink = (s: string): boolean => CLIP_LINK.test(s) || CAPCUT_LINK.test(s)
/** nút «Chia sẻ» của TikTok, CapCut hay chép kèm cả lời giới thiệu: lấy riêng cái link */
export const linkIn = (s: string): string => (/https?:\/\/\S+/.exec(s)?.[0] ?? s).trim()
export interface CapcutLearnVideoRequest {
  runId: string
  path: string
  title?: string
  link?: string
  /** trống = lấy tên video */
  name: string
  /** (0.17) bỏ trống = app tự nhận ra clip nói về làm đẹp hay kiến thức */
  kind?: CapcutStyle['kind']
}
export interface CapcutLearnVideoResult {
  style: CapcutStyle
  usedClaude: boolean
  costUsd: number
  warnings: string[]
}

const vn = (v: number, d = 1): string => v.toFixed(d).replace(/\.0+$/, '').replace('.', ',')
export const fontLabel = (path: string): string => (path.split(/[\\/]/).pop() ?? path).replace(/\.(ttf|otf)$/i, '')

const colorName = (c: string): string => ({ '#ffffff': 'chữ trắng', '#000000': 'chữ đen' })[c.toLowerCase()] ?? `chữ màu ${c.toUpperCase()}`

/** (0.17) mẫu này ra sao, gọn trong một hai câu ai đọc cũng hiểu; `form` = nói cả dạng video (hàm thuần) */
export function styleLine(s: CapcutStyle, form = true): string {
  const mood = moodOfStyle(s)
  const pace = s.shotSec <= 1.5 ? 'Cắt rất nhanh' : s.shotSec <= 2.8 ? 'Cắt nhanh' : s.shotSec <= 4.5 ? 'Nhịp vừa' : 'Nhịp chậm'
  return [
    form && s.form ? `${FORM_LABEL[s.form]}.` : '',
    `${pace}, khoảng ${vn(s.shotSec)} giây một cảnh.`,
    mood ? `Nhạc ${moodLabel(mood).toLowerCase()}.` : '',
    s.sfx === 'many' ? 'Nhiều tiếng động.' : s.sfx === 'none' ? 'Không tiếng động.' : '',
    s.stickers ? 'Có nhãn dán.' : '',
    s.boxed ? 'Tít trong hộp.' : '',
  ].filter(Boolean).join(' ')
}

/** những gì app đã học, viết cho người dùng đọc (hàm thuần) */
export function styleSummary(s: CapcutStyle): string[] {
  const mood = moodOfStyle(s)
  const fast = hookShotOf(s)
  const look = (l: CapcutLook): string => [l.font && !/^font$/i.test(fontLabel(l.font)) ? fontLabel(l.font) : '', colorName(l.color), l.stroke ? 'có viền' : '', l.background ? 'có nền' : '', l.anim ? `hiệu ứng ${l.anim.name}` : ''].filter(Boolean).join(', ')
  return [
    `Khoảng ${vn(s.shotSec)} giây một cảnh${fast && fast < s.shotSec ? `, mở đầu nhanh hơn (${vn(fast)} giây)` : ''}`,
    s.transPerMin >= 0.5 ? `${Math.round(s.transPerMin)} chuyển cảnh mỗi phút${s.transitions.length ? ` (${s.transitions.slice(0, 3).map((t) => t.name).join(', ')})` : ''}` : 'Cắt thẳng, không chuyển cảnh',
    ...(s.hook ? [`${s.title && look(s.title) === look(s.hook) ? 'Tít' : 'Tít mở đầu'}: ${look(s.hook)}`] : []),
    ...(s.title && (!s.hook || look(s.title) !== look(s.hook)) ? [`Tít: ${look(s.title)}`] : []),
    ...(s.sub ? [`Phụ đề: ${look(s.sub)}`] : []),
    ...(s.boxed ? ['Tít nằm trong hộp'] : []),
    ...(mood ? [`Nhạc ${moodLabel(mood).toLowerCase()}`] : []),
    ...(s.musicVolume !== undefined ? [fromVideo(s) ? 'Nhạc nhỏ hơn giọng, app cân theo từng bài cho nghe rõ' : `Nhạc để ${Math.round(s.musicVolume * 100)}% khi có giọng`] : []),
    ...(s.music.length ? [`${s.music.length} bài nhạc đã dùng`] : []),
    ...(s.guide?.length ? ['Viết lời theo cách kể của video mẫu'] : []),
  ]
}
