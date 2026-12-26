/** (0.10) RA LỆNH TỪ ĐIỆN THOẠI — dữ liệu đi lại giữa trang trên điện thoại (cùng Wi-Fi) và app trên PC */
import { z } from 'zod'
import { MoodChoiceSchema, TextLookSchema } from './templates/job'
import { OWN_MAX, OWN_SCRIPTS } from './templates/own-script'
import { TAKE_TEXT_MAX } from './templates/takes'

/** lệnh điện thoại gửi: chỉ mã thư mục PC đã cho phép, không bao giờ là đường dẫn */
export const PhoneCommandSchema = z.object({
  folder: z.string().max(1400).default(''),
  pick: z.string().max(40).default('knowledge'),
  /** 1 = Vbee · 2 = giọng CapCut; chưa chọn = null (không có mặc định) */
  voice: z.enum(['vbee', 'capcut']).nullable().default(null),
  vbee: z.string().max(120).optional(),
  script: z.enum(['ai', 'own']).default('ai'),
  topic: z.string().max(400).default(''),
  text: z.string().max(1000).default(''),
  /** (0.14) dán được nhiều bài một lần («Video 1», «Video 2»…) */
  own: z.string().max(OWN_MAX * OWN_SCRIPTS).default(''),
  /** (0.14) một bài mà nhiều video: true = mọi video đọc y nguyên bài đó */
  same: z.boolean().default(false),
  /** (0.15) chủ đề riêng của từng video khi dựng từ 2 video */
  takes: z.array(z.object({ pick: z.string().max(60).default(''), text: z.string().max(TAKE_TEXT_MAX).default('') })).max(10).default([]),
  facts: z.string().max(6000).default(''),
  /** (0.13) kiểu chữ, không khí nhạc */
  look: TextLookSchema.default('auto'),
  mood: MoodChoiceSchema.default('auto'),
  sec: z.number().int().min(15).max(120).nullable().default(null),
  count: z.number().int().min(1).max(5).nullable().default(null),
})
export type PhoneCommand = z.infer<typeof PhoneCommandSchema>
/** `once`: mã riêng mỗi lần bấm — mạng chập chờn gửi lại thì không dựng hai lần */
export const PhoneSendSchema = PhoneCommandSchema.extend({ once: z.string().min(8).max(64) })

export interface PhoneOptions {
  pc: string
  capcut: boolean
  claude: boolean
  /** đã có khoá Vbee */
  vbee: boolean
  vbeeVoices: { id: string; name: string }[]
  /** thư mục mở được trên điện thoại: thư mục PC cho phép + source đã dựng trên PC gần đây */
  folders: { id: string; name: string; recent: boolean }[]
  templates: { id: string; name: string; hint: string; mine: boolean }[]
  /** (0.13) các không khí nhạc để chọn */
  moods: { id: string; name: string }[]
  secs: number[]
  counts: number[]
}
/** một thư mục đang mở trên điện thoại */
export interface PhoneFolder {
  id: string
  name: string
  /** tên hiện khi đã chọn, kèm thư mục cha (nhiều bộ cùng tên «Gốc») */
  label: string
  /** thư mục cha; null = về danh sách đầu */
  up: string | null
  videos: number
  images: number
  kids: { id: string; name: string }[]
}
export interface PhoneCheck {
  sec: number
  count: number
  news: boolean
  /** (0.13) chữ và nhạc sẽ ra sao */
  look: string
  music: string
  /** (0.14) nhiều video thì lời khác nhau ra sao; `how` như `varietyOf` */
  how: 'one' | 'each' | 'vary' | 'ai' | 'same'
  variety: string
  /** (0.15) chọn chủ đề từng video: từ video nào (0 = video 1), có sẵn những chủ đề gì; null = lệnh này không chọn được */
  takes: { from: number; choices: string[] } | null
  problems: string[]
  /** điều nên biết trước khi bấm (tốn phí, cần người ở máy…) */
  notes: string[]
}
export interface PhoneJob {
  id: string
  name: string
  text: string
  active: boolean
  ok: boolean
  progress: number
  message: string
  /** dự án đã có trong CapCut */
  capcut: string[]
  notes: string[]
  at: number
}

/** trạng thái cho cửa sổ «Điện thoại» trên PC */
export interface PhoneInfo {
  on: boolean
  running: boolean
  problem?: string
  /**
   * link kèm mã ghép, cái nên dùng đứng đầu:
   * anywhere = địa chỉ Tailscale (cố định, dùng được cả 4G) · fixed = tên máy (cố định, cùng mạng) · ip = địa chỉ số (đổi theo mạng)
   */
  links: { name: string; url: string; kind: 'anywhere' | 'fixed' | 'ip' }[]
  folders: string[]
  /** lần cuối có điện thoại kết nối */
  seenAt?: number
}
