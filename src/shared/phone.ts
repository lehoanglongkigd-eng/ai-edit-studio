/** (0.10) RA LỆNH TỪ ĐIỆN THOẠI — dữ liệu đi lại giữa trang trên điện thoại (cùng Wi-Fi) và app trên PC */
import { z } from 'zod'
import type { CoverLook, GapAt } from './command'
import { SfxLevelSchema, VideoFormSchema, type VideoForm } from './templates/form'
import { MoodChoiceSchema, TextLookSchema, type PointKind } from './templates/job'
import { OWN_MAX, OWN_SCRIPTS } from './templates/own-script'
import type { VideoAt } from './templates/progress'
import type { FORM_SAY, VOICE_SAY } from './templates/say'
import { TAKE_TEXT_MAX } from './templates/takes'

/** lệnh điện thoại gửi: chỉ mã thư mục PC đã cho phép, không bao giờ là đường dẫn */
export const PhoneCommandSchema = z.object({
  /** (0.17) cắt livestream thì có khi là mã của một file video */
  folder: z.string().max(1400).default(''),
  pick: z.string().max(40).default('knowledge'),
  /** (0.17) đọc lời · nhạc và chữ · cắt livestream */
  mode: VideoFormSchema.default('voice'),
  /** Vbee · giọng CapCut · dịch vụ khác đã chọn trong Cài đặt trên PC; chưa chọn = null (không có mặc định) */
  voice: z.enum(['vbee', 'capcut', 'other']).nullable().default(null),
  vbee: z.string().max(120).optional(),
  /** (0.16) tên giọng CapCut để app tự bấm; '' = người ngồi ở PC tự bấm, bỏ trống = giọng hay dùng */
  capcut: z.string().max(80).optional(),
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
  /** (0.16) ảnh AI minh hoạ */
  images: z.enum(['off', 'missing', 'each']).default('off'),
  /** (0.17) tiếng động nhiều hay ít, nhãn dán, ảnh bìa */
  sfx: SfxLevelSchema.default('auto'),
  stickers: z.boolean().default(true),
  cover: z.boolean().default(true),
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
  /** (0.16) giọng CapCut hay dùng trên PC */
  capcutVoices: string[]
  /** (0.16) dịch vụ giọng khác đang chọn trong Cài đặt trên PC, kèm tên giọng; null = không có */
  otherVoice: string | null
  /** (0.16) đang vẽ ảnh AI bằng gì (null = PC chưa có khoá vẽ ảnh), mỗi lần dựng vẽ tối đa mấy ảnh */
  imageBy: string | null
  imageMax: number
  /** (0.16) học mẫu từ link ngay trên điện thoại được chưa (PC đã cài công cụ tải video) */
  canLearn: boolean
  /** thư mục mở được trên điện thoại: thư mục PC cho phép + source đã dựng trên PC gần đây */
  folders: { id: string; name: string; recent: boolean }[]
  /** mẫu đã học đứng trước. (0.17) kèm kiểu chữ để vẽ hình đại diện; `form`, `stickers` = mẫu học kéo theo dạng video và nhãn dán, như `withPick` */
  templates: { id: string; name: string; note: string; mine: boolean; kind: PointKind | 'news'; say: string; cover: CoverLook; form?: VideoForm; stickers?: boolean }[]
  /** (0.17) ba dạng video: tên, độ dài chọn nhanh, lời mời ở từng ô (shared/templates/say.ts) */
  forms: ({ id: VideoForm; label: string; secs: number[] } & (typeof FORM_SAY)[VideoForm])[]
  /** (0.17.1) câu hỏi lại khi dạng không giọng mà lời dặn nói tới giọng đọc, chữ trên hai nút */
  voiceSay: typeof VOICE_SAY
  news: { ask: string; hint: string }
  facts: { ask: string; hint: string }
  /** (0.17) tên các lựa chọn, y như trên PC */
  names: Record<'look' | 'sfx' | 'images', Record<string, string>>
  /** (0.13) các không khí nhạc để chọn */
  moods: { id: string; name: string }[]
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
  /** (0.17) các video nằm thẳng trong thư mục: cắt livestream thì chọn đúng một file */
  files: { id: string; name: string }[]
}
/** (0.16) source đã chọn có gì, kèm hình cho các khung. Thư mục lớn đọc lâu thì `ready` = false, hỏi lại sau */
export type PhoneSource =
  | { ready: false }
  | {
      ready: true
      videos: number
      images: number
      /** (0.17) tổng độ dài các video («6 phút»), rỗng = không có video */
      long: string
      /** ảnh nhỏ dạng data: cho từng khung video, null = clip đó không chụp được */
      pics: (string | null)[]
      /** (0.17) hàng hình trong tấm Source */
      tiles: (string | null)[]
    }
export interface PhoneCheck {
  sec: number
  count: number
  news: boolean
  /** (0.17) dạng video đang dùng thật */
  mode: VideoForm
  /** (0.16) chữ trên khung: kiểu chữ, và câu của từng video */
  cover: CoverLook
  titles: string[]
  /** (0.16) «Tự chọn» đang là nhạc gì; rỗng = chọn theo nội dung lúc dựng */
  moodNow: string
  /** (0.16) mất chừng bao lâu, giọng tốn thêm gì (rỗng = không biết, không tốn) */
  minutes: string
  cost: string
  /** (0.13) chữ và nhạc sẽ ra sao */
  look: string
  music: string
  /** (0.14) nhiều video thì lời khác nhau ra sao; `how` như `varietyOf` */
  how: 'one' | 'each' | 'vary' | 'ai' | 'same'
  variety: string
  /** (0.15) chọn chủ đề từng video: từ video nào (0 = video 1), có sẵn những chủ đề gì; null = lệnh này không chọn được */
  takes: { from: number; choices: string[] } | null
  /** (0.17.1) dạng không giọng mà lời dặn nói tới giọng đọc */
  wantsVoice: boolean
  /** chỗ còn thiếu, kèm tên ô để đưa người dùng tới đó */
  problems: { at: GapAt | 'claude' | 'ear'; say: string }[]
  /** điều nên biết trước khi bấm (cần mở khoá màn hình, tốn phí cảnh AI…) */
  notes: string[]
}
/** (0.16) một lượt dựng, nói đúng như màn chính trên PC (shared/templates/progress.ts) */
export interface PhoneJob {
  id: string
  name: string
  active: boolean
  ok: boolean
  /** câu to, câu nhỏ ở đầu màn theo dõi */
  title: string
  note: string
  /** bước đang chạy từ 0, 5 = xong cả năm */
  step: number
  steps: string[]
  /** đang cần người dùng; `go` = chữ trên nút cho app làm tiếp */
  need: { title: string; body: string; go?: string } | null
  /** `real` = hình lấy từ ảnh bìa hoặc video đã xuất nên đã có sẵn chữ; `cover` = (0.17) có ảnh bìa để xem to và lưu về điện thoại */
  videos: { title: string; kicker: string; line: string; state: VideoAt; part: number; real: boolean; cover: boolean }[]
  cover: CoverLook
  /** đổi = hình của các khung đã khác, trang cần tải lại hình */
  pics: string
  /** lấy lại lệnh này để sửa được */
  reuse: boolean
  /** (0.17.1) câu nhắc lượt này không có giọng đọc; rỗng = có giọng */
  quiet: string
  /** mới xong gần đây: mở trang ra là thấy ngay kết quả */
  fresh: boolean
  /** dự án đã có trong CapCut */
  capcut: string[]
  notes: string[]
}
/** (0.16) PC đang học mẫu từ link điện thoại gửi: đang tới đâu, xong thì là mẫu nào, hỏng thì vì sao */
export interface PhoneLesson {
  message: string
  progress: number
  error?: string
  done?: { id: string; name: string }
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
