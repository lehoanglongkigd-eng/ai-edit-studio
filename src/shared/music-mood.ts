/**
 * MOOD NHẠC cho «Mẫu nhanh»: người dùng chọn mood (kịch tích, vui vẻ, review, daily…), app tự tìm bài hợp mood
 * trong kho nhạc của mình (tự gắn mood theo đặc trưng âm thanh + tên bài), kho thiếu thì tìm online bài cho phép
 * dùng thương mại.
 *
 * File này THUẦN (không import node) — renderer dùng chung: chấm mood, chọn bài, khớp nhạc vào độ dài video
 * (vào/ra đúng nhịp mạnh, kết thúc tự nhiên nếu được, lặp theo ô nhịp khi bài ngắn).
 */
import { z } from 'zod'

export const MusicMoodSchema = z.enum(['dramatic', 'happy', 'review', 'daily', 'news', 'calm', 'epic'])
export type MusicMood = z.infer<typeof MusicMoodSchema>

export interface MoodDef {
  id: MusicMood
  label: string
  hint: string
}

export const MOODS: MoodDef[] = [
  { id: 'dramatic', label: 'Kịch tính', hint: 'căng, dồn dập — tin nóng, bóc phốt, giật tít' },
  { id: 'news', label: 'Tin tức', hint: 'nhịp đều, nghiêm túc — bản tin, thông báo' },
  { id: 'happy', label: 'Vui vẻ', hint: 'tươi, nhịp nhanh — khuyến mãi, sự kiện vui' },
  { id: 'review', label: 'Review', hint: 'nhẹ, hiện đại — giới thiệu, đánh giá sản phẩm' },
  { id: 'daily', label: 'Daily', hint: 'đời thường, chill — vlog, một ngày của…' },
  { id: 'calm', label: 'Nhẹ nhàng', hint: 'chậm, êm — kể chuyện, cảm xúc' },
  { id: 'epic', label: 'Hùng tráng', hint: 'hoành tráng, cao trào — ra mắt, chiến dịch lớn' },
]

export const moodLabel = (m: MusicMood): string => MOODS.find((d) => d.id === m)?.label ?? m

/** nhãn nhỏ đè trên hộp tít khi Claude không viết (và để vẽ khung xem trước) */
export const MOOD_KICKER: Record<MusicMood, string> = { dramatic: 'CẢNH BÁO', news: 'TIN NÓNG', epic: 'ĐÁNG CHÚ Ý', happy: 'MẸO HAY', review: 'TRẢI NGHIỆM', daily: 'MẸO HAY', calm: 'BẠN CÓ BIẾT' }

const MOOD_IDS = MusicMoodSchema.options

// ───────── Đặc trưng nhạc (main/music-lib/features.ts tính, có cache) ─────────

export interface MusicFeatures {
  v: 1
  durationSec: number
  bpm: number
  /** giây (theo file nguồn) */
  beats: number[]
  /** độ dài 1 ô nhịp 4/4 (giây); 0 = không rõ nhịp */
  barSec: number
  /** phách mạnh (đầu ô nhịp) */
  downbeats: number[]
  /** độ to ngắn hạn theo từng giây, chuẩn hoá 0..1 theo chính bài */
  loudness: number[]
  /** 0..1 năng lượng tuyệt đối (từ độ to tích hợp LUFS) — so sánh được giữa các bài */
  energy: number
  /** 0..1 độ sáng (tỉ lệ năng lượng dải cao ~ trọng tâm phổ) */
  brightness: number
  /** 0..1 độ biến thiên độ to theo thời gian */
  dynamics: number
  /** đoạn ~8 ô nhịp sôi nhất */
  peak: { start: number; end: number }
  /** hết tiếng (đã bỏ khoảng lặng cuối) */
  endSec: number
  /** bài tự kết (nhỏ dần/ngân tắt về im lặng) chứ không bị cắt ngang */
  naturalEnd: boolean
  /** (bổ sung) độ tin cậy dò nhịp 0..1 — thấp thì không bám nhịp khi cắt nhạc */
  beatConfidence?: number
}

// ───────── Từ khoá theo mood (tên file / tên bài / thư mục) ─────────

export const MOOD_KEYWORDS: Record<MusicMood, string[]> = {
  dramatic: [
    'dramatic', 'drama', 'epic trailer', 'trailer', 'tension', 'tense', 'suspense', 'suspenseful', 'thriller', 'intense', 'dark', 'action', 'chase',
    'urgent', 'mystery', 'mysterious', 'investigation', 'crime', 'horror', 'danger', 'conflict', 'hybrid trailer', 'countdown',
    'cinema trailer', 'undercover', 'spy', 'espionage', 'secret agent', 'detective', 'heist', 'pursuit', 'crisis',
    'kịch tính', 'gay cấn', 'căng thẳng', 'hồi hộp', 'bí ẩn', 'nguy hiểm', 'giật gân', 'kinh dị', 'bóc phốt', 'điều tra', 'phá án',
  ],
  news: [
    'news', 'newsroom', 'breaking news', 'news intro', 'broadcast', 'headline', 'headlines', 'bulletin', 'report', 'reportage', 'journal', 'newscast',
    'information', 'current affairs', 'world news', 'tv news',
    'tin tức', 'thời sự', 'bản tin', 'tin nóng', 'điểm tin', 'thông báo', 'phóng sự', 'tin mới', 'tin nhanh',
  ],
  happy: [
    'happy', 'happiness', 'joy', 'joyful', 'fun', 'funny', 'upbeat', 'cheerful', 'positive', 'summer', 'party', 'sunny', 'ukulele', 'whistle',
    'whistling', 'celebration', 'dance', 'kids', 'playful', 'bright', 'carefree', 'feel good', 'cute', 'kawaii', 'puppy', 'funk', 'funky', 'comedy',
    'tropical', 'energetic', 'holiday', 'christmas', 'new year', 'pop rock', 'disco', 'smiling', 'workout', 'fitness',
    'vui', 'vui vẻ', 'vui tươi', 'tươi vui', 'tươi sáng', 'sôi động', 'rộn ràng', 'lễ hội', 'khuyến mãi', 'tết', 'hài hước', 'năng động', 'tiệc tùng',
  ],
  review: [
    'review', 'unboxing', 'product', 'tech', 'technology', 'corporate', 'modern', 'minimal', 'commercial', 'advertising', 'advert', 'presentation',
    'showcase', 'business', 'startup', 'innovation', 'future bass', 'gadget', 'promo', 'marketing', 'fashion',
    'đánh giá', 'giới thiệu', 'sản phẩm', 'trải nghiệm', 'mở hộp', 'công nghệ', 'quảng cáo', 'thương mại',
  ],
  daily: [
    'vlog', 'daily', 'lofi', 'lo fi', 'chill', 'chillhop', 'chillout', 'acoustic', 'everyday', 'morning', 'coffee', 'cafe', 'walk', 'travel',
    'lifestyle', 'weekend', 'jazzy', 'hip hop', 'groove', 'routine', 'sunset', 'cozy', 'lounge', 'jazz', 'vacation', 'vibe', 'lazy', 'city pop',
    'hằng ngày', 'hàng ngày', 'đời thường', 'cà phê', 'buổi sáng', 'một ngày', 'du lịch', 'cuộc sống', 'thường ngày', 'dạo phố',
  ],
  calm: [
    'calm', 'peaceful', 'relax', 'relaxing', 'relaxed', 'ambient', 'soft', 'gentle', 'piano', 'meditation', 'sleep', 'emotional', 'sad', 'slow', 'tender',
    'nostalgic', 'nostalgia', 'dreamy', 'serene', 'lullaby', 'melancholy', 'reflective', 'healing', 'ethereal', 'whisper',
    'nhẹ nhàng', 'êm dịu', 'êm đềm', 'sâu lắng', 'cảm xúc', 'thư giãn', 'buồn', 'tĩnh lặng', 'du dương', 'kể chuyện', 'bình yên', 'chữa lành',
  ],
  epic: [
    'epic', 'heroic', 'hero', 'cinematic', 'orchestral', 'orchestra', 'anthem', 'triumph', 'triumphant', 'victory', 'inspiring', 'inspirational',
    'motivational', 'motivation', 'powerful', 'glory', 'legend', 'legendary', 'battle', 'majestic', 'uplifting', 'warrior', 'champion', 'conquer',
    'hùng tráng', 'hoành tráng', 'sử thi', 'chiến thắng', 'truyền cảm hứng', 'cao trào', 'ra mắt', 'hào hùng', 'khí thế',
  ],
}

/** (0.13) tên bài chữ Hán trong kho CapCut (`foldText` bỏ hết chữ Hán nên so riêng) */
const HAN_KEYWORDS: Record<MusicMood, string[]> = {
  dramatic: ['紧张', '悬疑', '惊悚', '恐怖', '危机', '诡异', '压迫', '追逐'],
  epic: ['史诗', '霸气', '热血', '激燃', '震撼', '大气', '战斗'],
  happy: ['欢快', '开心', '快乐', '可爱', '搞笑', '搞怪', '喜庆', '活力'],
  daily: ['日常', '轻松', '慵懒', '旅行'],
  calm: ['治愈', '温柔', '安静', '舒缓', '伤感', '唯美', '钢琴'],
  review: ['科技', '产品', '商务'],
  news: ['新闻'],
}

/** (0.13) người dùng dặn nhạc trong câu lệnh («nhạc kịch tính», «nhạc nền vui tươi»). «Đừng dùng nhạc vui» thì không tính (hàm thuần) */
export function moodAsked(text: string): MusicMood | null {
  const t = text.normalize('NFC').toLowerCase()
  const ASK: [MusicMood, string][] = [
    ['dramatic', 'kịch tính|kịch tích|căng|hồi hộp|gay cấn|dồn dập|drama|giật gân|cảnh báo'],
    ['epic', 'hùng tráng|hoành tráng|hào hùng|khí thế'],
    ['news', 'tin tức|thời sự|bản tin'],
    ['happy', 'vui(?! lòng)|tươi|sôi động|nhộn|rộn ràng|bắt tai'],
    ['daily', 'chill|lofi|đời thường'],
    ['calm', 'nhẹ|êm|du dương|sâu lắng|buồn|cảm xúc'],
  ]
  let best: { mood: MusicMood; at: number } | null = null
  for (const [mood, words] of ASK) {
    const m = new RegExp(`(?<!\\p{L})nhạc(?!\\p{L})[^.,;!?\\n]{0,24}?(?<!\\p{L})(?:${words})(?!\\p{L})`, 'u').exec(t)
    if (!m || /(?<!\p{L})(không|đừng|chớ|bớt|tránh|khỏi)(?!\p{L})[^.,;!?\n]{0,16}$/u.test(t.slice(0, m.index)) || /(?<!\p{L})(không|đừng|bớt)(?!\p{L})/u.test(m[0])) continue
    const at = m.index + m[0].length
    if (!best || at < best.at) best = { mood, at }
  }
  return best?.mood ?? null
}

/** (0.13) nhóm nhạc căng: ba mood này thay được cho nhau, còn lại là nhóm nhẹ / vui */
export const isTenseMood = (m: MusicMood): boolean => m === 'dramatic' || m === 'news' || m === 'epic'

/** câu tìm tiếng Anh cho Openverse (thử lần lượt) */
export const MOOD_QUERIES: Record<MusicMood, string[]> = {
  dramatic: ['dramatic tension', 'suspense', 'cinematic tension', 'dark action'],
  news: ['news', 'news background', 'broadcast', 'corporate background'],
  happy: ['happy upbeat', 'cheerful', 'ukulele', 'upbeat pop'],
  review: ['corporate', 'technology', 'modern upbeat', 'background corporate'],
  daily: ['lofi', 'chill', 'acoustic', 'chillhop'],
  calm: ['calm piano', 'ambient', 'relaxing', 'peaceful'],
  epic: ['epic', 'epic orchestral', 'cinematic epic', 'heroic'],
}

/** bỏ dấu tiếng Việt, tách camelCase, gộp ký tự lạ thành khoảng trắng */
export function foldText(s: string): string {
  return s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** chuyện tai nạn / cảnh báo: chỉ cần một cụm mạnh ở câu mở đầu, tít hay chủ đề là biết phải dùng nhạc căng */
const ALARM = [
  'vụ nổ', 'cháy nổ', 'nổ bình gas', 'nổ gas', 'rò rỉ gas', 'rò rỉ khí', 'vụ cháy', 'cháy nhà', 'hoả hoạn', 'hỏa hoạn', 'tai nạn', 'thương tâm', 'tử vong', 'thiệt mạng',
  'chết người', 'nhập viện', 'cấp cứu', 'ngộ độc', 'điện giật', 'bỏng nặng', 'nạn nhân', 'khẩn cấp', 'cảnh báo', 'lừa đảo',
]
const ALARM_SOFT = ['nguy hiểm', 'hoang mang', 'hiểm hoạ', 'hiểm họa', 'nguy cơ', 'mất an toàn', 'chủ quan', 'kinh hoàng', 'đáng sợ', 'báo động', 'hậu quả']
/** chữ có dấu thì so nguyên dấu («cảnh báo» khác «canh bào ngư»); người dùng gõ không dấu thì so không dấu */
function cues(text: string, list: string[]): number {
  const t = ` ${text.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `
  const bare = /^[\x00-\x7f]*$/.test(t)
  return list.filter((c) => t.includes(` ${bare ? foldText(c) : c} `)).length
}
// ───────── độ to nhạc dưới giọng (0.13) ─────────

/** nhạc còn bấy nhiêu lúc có lời: bản MP4 của app tự hạ chừng 9 dB, dự án CapCut thì app ghi sẵn mức đã hạ cho nghe giống nhau */
export const DUCK = 0.36

const meanDb = (xs: number[]): number => 10 * Math.log10(xs.reduce((a, n) => a + 10 ** (3 * n - 3), 0) / Math.max(1, xs.length) || 1e-3)

/** độ to thật (LUFS) của đoạn nhạc sẽ phát, suy từ số đo của cả bài (hàm thuần) */
export function windowLufs(f: Pick<MusicFeatures, 'energy' | 'loudness'>, segments: { in: number; out: number }[]): number {
  const all = f.energy * 22 - 30
  const part = segments.flatMap((s) => f.loudness.slice(Math.max(0, Math.floor(s.in)), Math.ceil(s.out)))
  return part.length ? all + meanDb(part) - meanDb(f.loudness) : all
}

/**
 * Âm lượng nhạc sao cho lúc có lời nhạc thấp hơn giọng đúng một khoảng, bài thu to hay nhỏ đều như nhau (hàm thuần): nhạc căng
 * 10 dB cho thấy rõ không khí, nhạc khác 13 dB (đo trong dự án người dùng tự dựng: 8–19 dB). `under` = khoảng đo ở video mẫu, mẫu để
 * nhạc quá nhỏ thì vẫn giữ mức trên. Trả mức lúc KHÔNG có lời; lúc có lời nhân thêm DUCK.
 */
export function musicVolume(o: { music: number; voice?: number | null; mood: MusicMood; under?: number }): number {
  const most = isTenseMood(o.mood) ? 10 : 13
  const under = Math.min(most, Math.max(6, o.under ?? most))
  const v = 10 ** (((o.voice ?? -17) - under - o.music) / 20)
  return Math.round((Math.min(DUCK, Math.max(0.04, v)) / DUCK) * 1000) / 1000
}

/** (0.17) video không có giọng đọc: nhạc là tiếng chính, đưa về mức các nền tảng đang phát (−14 LUFS). Không đo được thì để vừa phải (hàm thuần) */
export const musicAlone = (lufs?: number): number => (lufs === undefined || !Number.isFinite(lufs) ? 0.7 : Math.round(Math.min(1, Math.max(0.1, 10 ** ((-14 - lufs) / 20))) * 1000) / 1000)

/** (0.13) chuyện tai nạn / cảnh báo: `head` = câu mở đầu + tít + chủ đề, `body` = lời các ý (hàm thuần) */
export function alarming(head: string, body = ''): boolean {
  const score = (t: string): number => 2 * cues(t, ALARM) + cues(t, ALARM_SOFT)
  const h = score(head)
  return h >= 2 || (h >= 1 && score(body) >= 3) || score(body) >= 6
}

/**
 * (0.13) không khí nhạc đã rõ thì chốt luôn, không để đoán: người dùng chọn → video mẫu vui / nhẹ (họ muốn giống mẫu) → chuyện tai nạn,
 * cảnh báo = kịch tính → không khí của mẫu. null = chưa rõ, để Claude (hoặc từ khoá) quyết (hàm thuần).
 */
export function moodLean(o: { user?: MusicMood; sample?: MusicMood; head: string; body?: string }): { mood: MusicMood; by: 'user' | 'topic' | 'sample' } | null {
  if (o.user) return { mood: o.user, by: 'user' }
  if (o.sample && !isTenseMood(o.sample)) return { mood: o.sample, by: 'sample' }
  if (alarming(o.head, o.body)) return { mood: 'dramatic', by: 'topic' }
  return o.sample ? { mood: o.sample, by: 'sample' } : null
}

const FOLDED_KEYWORDS: Record<MusicMood, { kw: string; w: number }[]> = Object.fromEntries(
  MOOD_IDS.map((m) => [m, [...new Set(MOOD_KEYWORDS[m].map(foldText))].filter(Boolean).map((kw) => ({ kw, w: 1 + 0.5 * (kw.split(' ').length - 1) }))]),
) as Record<MusicMood, { kw: string; w: number }[]>

/** prototype đặc trưng theo mood: [trung bình, độ lệch] */
const PROTO: Record<MusicMood, { bpm: [number, number]; energy: [number, number]; brightness: [number, number]; dynamics: [number, number] }> = {
  dramatic: { bpm: [128, 26], energy: [0.7, 0.2], brightness: [0.38, 0.22], dynamics: [0.6, 0.22] },
  news: { bpm: [116, 14], energy: [0.62, 0.18], brightness: [0.55, 0.18], dynamics: [0.25, 0.16] },
  happy: { bpm: [124, 14], energy: [0.72, 0.18], brightness: [0.72, 0.16], dynamics: [0.25, 0.18] },
  review: { bpm: [104, 14], energy: [0.58, 0.18], brightness: [0.6, 0.18], dynamics: [0.22, 0.16] },
  daily: { bpm: [88, 14], energy: [0.48, 0.18], brightness: [0.45, 0.18], dynamics: [0.25, 0.18] },
  calm: { bpm: [72, 18], energy: [0.3, 0.2], brightness: [0.3, 0.2], dynamics: [0.35, 0.25] },
  epic: { bpm: [100, 28], energy: [0.78, 0.18], brightness: [0.45, 0.22], dynamics: [0.72, 0.2] },
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x))
const r3 = (x: number): number => Math.round(x * 1000) / 1000

/** độ giống prototype 0..1 theo đặc trưng (tempo xét cả nửa/gấp đôi vì máy dò nhịp hay nhầm quãng tám) */
function featureSim(f: MusicFeatures, m: MusicMood): number {
  const p = PROTO[m]
  const z2 = (x: number, [mu, sd]: [number, number]): number => ((x - mu) / sd) ** 2
  let tempo: number
  if (f.bpm > 0) {
    tempo = Infinity
    for (const [x, pen] of [[f.bpm, 0], [f.bpm * 2, 0.35], [f.bpm / 2, 0.35]] as const) if (x >= 50 && x <= 200) tempo = Math.min(tempo, z2(x, p.bpm) + pen)
    if (!Number.isFinite(tempo)) tempo = z2(f.bpm, p.bpm)
  } else tempo = 0.5 * z2(70, p.bpm) // không có nhịp ~ chậm/êm
  const d2 = (1 * tempo + 1.2 * z2(f.energy, p.energy) + 0.8 * z2(f.brightness, p.brightness) + 1 * z2(f.dynamics, p.dynamics)) / 4
  return Math.exp(-d2)
}

/** điểm từ khoá 0..1 theo tên; (0.13) nhận cả tên dính số («Trailer01»), số nhiều («Legends») và chữ Hán */
function moodWords(name: string): Record<MusicMood, number> {
  const words = foldText(name.replace(/(\p{L})(?=\d)/gu, '$1 ').replace(/(\d)(?=\p{L})/gu, '$1 '))
  const single = words.replace(/\b([a-z]{3,}[^s\s])s\b/g, '$1')
  const text = ` ${words}  ${single} `
  const kw = {} as Record<MusicMood, number>
  for (const m of MOOD_IDS) {
    let w = 0
    for (const k of FOLDED_KEYWORDS[m]) if (text.includes(` ${k.kw} `)) w += k.w
    for (const k of HAN_KEYWORDS[m]) if (name.includes(k)) w += 1
    kw[m] = w > 0 ? 1 - Math.exp(-1.5 * w) : 0
  }
  return kw
}
/** (0.13) tên bài tự nói lên mood nào; null = tên không nói gì */
export function moodOfName(name: string): MusicMood | null {
  const kw = moodWords(name)
  const best = topMood(kw)
  return kw[best] > 0 ? best : null
}

/**
 * Điểm hợp mood 0..1. Từ khoá trong tên (tiếng Việt/Anh) quyết định mạnh: mood có từ khoá luôn > 0.5 và luôn hơn mood
 * không có; đặc trưng âm thanh (tempo, năng lượng, độ sáng, biến thiên) định phần còn lại.
 */
export function scoreMoods(f: MusicFeatures | null, name: string): Record<MusicMood, number> {
  const kw = moodWords(name)
  const anyKw = MOOD_IDS.some((m) => kw[m] > 0)
  const feat = {} as Record<MusicMood, number>
  if (f) {
    const sims = MOOD_IDS.map((m) => featureSim(f, m))
    const top = Math.max(...sims, 1e-9)
    MOOD_IDS.forEach((m, i) => (feat[m] = 0.6 * sims[i] + 0.4 * (sims[i] / top)))
  }
  const out = {} as Record<MusicMood, number>
  for (const m of MOOD_IDS) {
    const fm = f ? feat[m] : 0.5
    const v = anyKw ? 0.6 * kw[m] + 0.35 * fm + 0.05 : f ? 0.9 * fm : 0.25
    out[m] = r3(clamp(v, 0, 1))
  }
  return out
}

export function topMood(scores: Record<MusicMood, number>): MusicMood {
  let best: MusicMood = MOOD_IDS[0]
  for (const m of MOOD_IDS) if ((scores[m] ?? 0) > (scores[best] ?? 0)) best = m
  return best
}

// ───────── Bài trong kho ─────────

export interface TrackLicense {
  code: 'cc0' | 'pdm' | 'by' | 'by-sa'
  url?: string
  creator?: string
  title?: string
  sourceUrl?: string
  attribution: string
}

export interface LibTrack {
  path: string
  title: string
  durationSec: number
  bpm: number
  mood: MusicMood
  scores: Record<MusicMood, number>
  /** người dùng tự gán mood */
  manual?: boolean
  /** 'capcut' = kho CapCut trên máy (0.10) */
  source: 'library' | 'folder' | 'openverse' | 'capcut'
  license?: TrackLicense
  /** (0.10) số lần người dùng đã dùng bài này trong CapCut */
  uses?: number
  naturalEnd: boolean
  energy: number
  /** độ sáng âm (0..1) — để Claude đọc khi chọn nhạc */
  brightness?: number
  /** độ biến thiên âm lượng (0..1) */
  dynamics?: number
  /** thể loại / thẻ (Openverse) */
  tags?: string[]
}

/**
 * (0.13) bài có cùng phía với không khí `mood` không. Phía căng = kịch tính, tin tức, hùng tráng; còn lại là phía nhẹ / vui.
 * 'yes' / 'no' = mood gán tay, tên bài hoặc thể loại nói rõ; 'maybe' = không có gì để biết. Không dựa vào số đo: đo trên kho CapCut
 * thật thì «Cute life», «Vacation Vibe» ra «tin tức», «hùng tráng» vì cùng nhịp và độ to (hàm thuần).
 */
export function moodFit(t: Pick<LibTrack, 'title' | 'mood' | 'manual' | 'tags'>, mood: MusicMood): 'yes' | 'maybe' | 'no' {
  const say = (hard: boolean): 'yes' | 'no' => (hard === isTenseMood(mood) ? 'yes' : 'no')
  if (t.manual) return say(isTenseMood(t.mood))
  for (const words of [t.title, (t.tags ?? []).join(' ')]) {
    const kw = moodWords(words)
    const side = (want: boolean): number => Math.max(...MOOD_IDS.filter((m) => isTenseMood(m) === want).map((m) => kw[m]))
    const [hard, soft] = [side(true), side(false)]
    if (hard !== soft) return say(hard > soft)
  }
  return 'maybe'
}

/** mức hợp của bài với mood + độ dài cần (0 = không hợp) */
function trackFit(t: LibTrack, mood: MusicMood, needSec: number): number {
  let m: number
  if (t.manual) {
    if (t.mood !== mood) return 0
    m = 1.3 // người dùng đã chọn tay → luôn ưu tiên
  } else {
    const s = t.scores?.[mood] ?? 0
    const isTop = t.mood === mood
    if (isTop ? s < 0.3 : s < 0.55) return 0
    m = s + (isTop ? 0.15 : 0)
  }
  const dur = t.durationSec
  let len: number
  if (dur >= needSec) len = t.naturalEnd ? 1 : 0.88
  else if (t.bpm > 0 && dur >= 8) len = 0.5 + 0.3 * Math.min(1, dur / Math.max(1, needSec)) // lặp theo ô nhịp được
  else len = (0.2 * dur) / Math.max(1, needSec)
  // bài người dùng hay dùng thì hợp gu họ hơn (không vượt mức làm lệch mood)
  return 0.65 * m + 0.35 * len + Math.min(0.16, 0.04 * Math.log2(1 + (t.uses ?? 0)))
}

/** PRNG nhỏ, tất định theo seed */
function mulberry32(seed: number): () => number {
  let a = (Math.floor(seed) * 2654435761) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Bài app được TỰ chọn: không lấy bài CC BY-SA (chia sẻ tương tự) — ghép nhạc vào video là tác phẩm phái sinh, cả video
 * phải chia sẻ theo BY-SA. Bài này vẫn nằm trong kho, người dùng chọn tay (musicPath) được.
 */
export const autoPickable = (t: Pick<LibTrack, 'license'>): boolean => t.license?.code !== 'by-sa'

/**
 * Chọn bài cho mood: ưu tiên mood gán tay / mood chính, đủ dài (hoặc lặp được), tự kết. Bài trong `exclude` chỉ dùng khi
 * không còn bài nào hợp. Cùng seed → cùng bài; nhiều bài tốt ngang nhau thì seed khác cho bài khác. null = kho thiếu mood.
 * `near` (0.13) nhận cả bài cùng phía. (0.14) Bài đúng mood đã dùng hết thì lấy bài cùng phía chưa dùng trước khi lặp lại; phải lặp thì
 * lấy bài dùng lâu nhất (`exclude` theo thứ tự đã dùng, bài vừa dùng nằm cuối).
 */
export function pickTrack(tracks: LibTrack[], mood: MusicMood, needSec: number, opts: { exclude?: Iterable<string>; seed?: number; near?: boolean } = {}): LibTrack | null {
  const excl = new Set(opts.exclude ?? [])
  const free = tracks.filter(autoPickable)
  let fits = free.map((t) => ({ t, s: trackFit(t, mood, needSec) })).filter((x) => x.s > 0)
  // (0.13) không có bài đúng mood → bài cùng phía gần nhất (VD cần tin tức, kho chỉ có kịch tính), còn hơn là không có nhạc
  const side = (want: 'yes' | 'maybe' | 'no'): typeof fits =>
    free.filter((t) => moodFit(t, mood) === want && !fits.some((x) => x.t === t)).map((t) => ({ t, s: 0.2 + 0.6 * (t.scores?.[mood] ?? 0) + 0.2 * Math.min(1, t.durationSec / Math.max(1, needSec)) }))
  const unused = (list: typeof fits): typeof fits => list.filter((x) => !excl.has(x.t.path))
  let fresh = unused(fits)
  if (opts.near) {
    if (!fresh.length) {
      const yes = side('yes')
      fresh = unused(yes)
      fits = [...fits, ...yes]
    }
    for (const want of ['maybe', 'no'] as const) {
      if (fits.length) break
      fits = side(want)
      fresh = unused(fits)
    }
    // dùng hết rồi: bài nào phát lâu nhất thì quay lại bài đó
    if (!fresh.length && fits.length) {
      const order = [...excl]
      return [...fits].sort((a, b) => order.indexOf(a.t.path) - order.indexOf(b.t.path))[0].t
    }
  }
  if (!fits.length) return null
  const pool = (fresh.length ? fresh : fits).sort((a, b) => b.s - a.s || (a.t.path < b.t.path ? -1 : a.t.path > b.t.path ? 1 : 0))
  const floor = pool[0].s - 0.1
  const top = pool.filter((x) => x.s >= floor).slice(0, 6)
  if (top.length === 1) return top[0].t
  const rnd = mulberry32((opts.seed ?? 0) + 1)
  rnd()
  const w = top.map((x) => 0.04 + x.s - floor)
  let r = rnd() * w.reduce((a, b) => a + b, 0)
  for (let i = 0; i < top.length; i++) {
    r -= w[i]
    if (r <= 0) return top[i].t
  }
  return top[top.length - 1].t
}

// ───────── Khớp nhạc vào độ dài video ─────────

export interface MusicWindow {
  mode: 'backtime' | 'peak' | 'loop' | 'head'
  /** các đoạn nguồn phát nối nhau từ 0 trên timeline; tổng = needSec */
  segments: { in: number; out: number }[]
  fadeInSec: number
  fadeOutSec: number
  endsNaturally: boolean
}

type Seg = { in: number; out: number }

interface Grid {
  downs: number[]
  beats: number[]
  bar: number
  beat: number
}

const EPS = 1e-6
/** lệch tối đa (giây) để coi là downbeat rơi đúng anchor */
const ANCHOR_TOL = 0.06
/** dưới mức này coi như không rõ nhịp */
export const MIN_BEAT_CONFIDENCE = 0.15

function gridOf(f: MusicFeatures): Grid | null {
  if (!(f.bpm >= 40 && f.bpm <= 240) || !(f.barSec >= 0.8 && f.barSec <= 8) || (f.beatConfidence ?? 1) < MIN_BEAT_CONFIDENCE) return null
  const end = f.endSec + 0.05
  const downs = f.downbeats.filter((d) => d >= -EPS && d <= end)
  if (downs.length < 2) return null
  return { downs, beats: f.beats.filter((b) => b >= -EPS && b <= end), bar: f.barSec, beat: 60 / f.bpm }
}

/** độ to trung bình (0..1) của đoạn nguồn [a, b) */
function meanLoud(f: MusicFeatures, a: number, b: number): number {
  const L = f.loudness
  if (!L.length || b <= a) return 0
  let s = 0
  let w = 0
  for (let i = Math.max(0, Math.floor(a)); i < Math.min(L.length, Math.ceil(b)); i++) {
    const o = Math.min(b, i + 1) - Math.max(a, i)
    if (o > 0) {
      s += L[i] * o
      w += o
    }
  }
  return w ? s / w : 0
}

const nearestDist = (arr: number[], x: number): number => arr.reduce((best, v) => Math.min(best, Math.abs(v - x)), Infinity)

/** độ dài phần đuôi (nhỏ dần) cuối bài, ước từ độ to theo giây */
function tailLen(f: MusicFeatures): number {
  const n = Math.min(f.loudness.length, Math.ceil(f.endSec))
  if (n < 2) return 1
  const sorted = f.loudness.slice(0, n).sort((a, b) => a - b)
  const body = sorted[Math.floor(0.8 * (n - 1))]
  let i = n - 1
  while (i >= 0 && f.loudness[i] < body - 0.15) i--
  return Math.max(0, f.endSec - (i + 1))
}

type StartKind = 'zero' | 'down' | 'beat' | 'off'
const START_BONUS: Record<StartKind, number> = { zero: 0.6, down: 0.5, beat: 0.25, off: 0 }

function startKind(g: Grid | null, t: number): StartKind {
  if (t <= 0.02) return 'zero'
  if (!g) return 'off'
  const tol = Math.min(0.06, g.beat * 0.15)
  if (nearestDist(g.downs, t) <= tol) return 'down'
  if (nearestDist(g.beats, t) <= tol) return 'beat'
  return 'off'
}

function fadeInFor(k: StartKind, g: Grid | null): number {
  if (k === 'zero') return 0
  if (k === 'down') return 0.05
  if (k === 'beat') return 0.15
  return clamp(g ? g.beat : 0.5, 0.3, 0.8) // vào giữa câu nhạc → mở dần lâu hơn
}

/** downbeat (trên timeline) gần anchor nhất: độ lệch có dấu (timeline − anchor) + thời điểm nguồn */
function nearestTimelineDown(segs: Seg[], g: Grid, a: number): { off: number; src: number } | null {
  let t0 = 0
  let best: { off: number; src: number } | null = null
  for (const s of segs) {
    for (const d of g.downs) {
      if (d < s.in - EPS || d >= s.out - EPS) continue
      const off = t0 + d - s.in - a
      if (!best || Math.abs(off) < Math.abs(best.off)) best = { off, src: d }
    }
    t0 += s.out - s.in
  }
  return best
}

/** điểm cộng khi một downbeat mạnh rơi đúng anchor (đầu CTA) */
function anchorScore(f: MusicFeatures, segs: Seg[], g: Grid, a: number): number {
  const n = nearestTimelineDown(segs, g, a)
  if (!n || Math.abs(n.off) > ANCHOR_TOL) return 0
  const rise = meanLoud(f, n.src, n.src + 2) - meanLoud(f, n.src - 2, n.src)
  return 2 + 0.5 * clamp(rise * 3, 0, 1)
}

function finish(mode: MusicWindow['mode'], segs: Seg[], fadeIn: number, fadeOut: number, endsNaturally: boolean, T: number): MusicWindow {
  const segments = segs.filter((s) => s.out - s.in > 1e-4).map((s) => ({ in: Math.max(0, s.in), out: s.out }))
  const fo = Math.min(fadeOut, T / 3)
  const fi = Math.min(fadeIn, Math.max(0, T * 0.8 - fo))
  return { mode, segments, fadeInSec: r3(fi), fadeOutSec: r3(fo), endsNaturally }
}

/** khoảng có thể xê dịch điểm kết: đệm vào khoảng lặng cuối file / cắt bớt đuôi ngân */
function endSlack(f: MusicFeatures, g: Grid | null): { padMax: number; cutMax: number } {
  const D = Math.max(f.durationSec, f.endSec)
  return {
    padMax: clamp(D - f.endSec, 0, g ? Math.max(0.5, g.bar / 2) : 0.5),
    cutMax: clamp(tailLen(f) * 0.35, 0, g ? Math.min(1, g.bar / 2) : 0.5),
  }
}

/** xê dịch điểm kết: đệm lặng (e > 0) nhẹ, cắt đuôi ngân (e < 0) nặng hơn */
const endPenalty = (e: number): number => 0.4 * Math.abs(e) + (e < 0 ? 1.2 * -e : 0)
/** cắt quá 0.12 s đuôi ngân → không còn tính là kết tự nhiên, fade nhẹ phần cắt */
const CUT_OK = 0.12
const tailCutFade = (e: number): number => (e < -CUT_OK ? clamp(-e + 0.3, 0.3, 1.5) : 0)

/** BACKTIME: kết tự nhiên rơi đúng cuối video; điểm vào bám downbeat, căn anchor nếu xê dịch trong 1 ô nhịp được */
function backtime(f: MusicFeatures, T: number, g: Grid | null, a: number | undefined): MusicWindow | null {
  const in0 = f.endSec - T
  if (in0 < -EPS) return null
  const { padMax, cutMax } = endSlack(f, g)
  const es = new Set<number>([0])
  if (in0 <= cutMax + EPS) es.add(-in0)
  if (g) {
    for (const d of g.downs) if (Math.abs(d - in0) <= g.bar) es.add(d - in0)
    for (const b of g.beats) if (Math.abs(b - in0) <= g.beat) es.add(b - in0)
    if (a !== undefined) for (const d of g.downs) if (Math.abs(d - a - in0) <= g.bar) es.add(d - a - in0)
  }
  let best: { score: number; segs: Seg[]; e: number; kind: StartKind } | null = null
  for (const e of es) {
    if (e < -cutMax - EPS || e > padMax + EPS || in0 + e < -EPS) continue
    const inn = Math.max(0, in0 + e)
    const segs = [{ in: inn, out: inn + T }]
    const kind = startKind(g, inn)
    const score = START_BONUS[kind] - endPenalty(e) + (g && a !== undefined ? anchorScore(f, segs, g, a) : 0)
    if (!best || score > best.score + 1e-9) best = { score, segs, e, kind }
  }
  if (!best) return null
  return finish('backtime', best.segs, fadeInFor(best.kind, g), tailCutFade(best.e), best.e >= -CUT_OK, T)
}

/**
 * PEAK: bài đủ dài nhưng bị cắt ở cuối → đặt đoạn sôi nhất ở nửa sau/anchor, vào trên downbeat, fade ~1 ô nhịp; né đoạn `skip`.
 * (0.14) Không rõ nhịp (`g` null) thì dò từng giây và mở dần, để bài dùng lại vẫn sang được đoạn khác.
 */
function peakWindow(f: MusicFeatures, T: number, g: Grid | null, a: number | undefined, skip: Seg[] = []): MusicWindow {
  const maxIn = Math.max(0, f.endSec - T)
  const cands = new Set<number>([0])
  if (g) {
    for (const d of g.downs) if (d <= maxIn + EPS) cands.add(Math.min(d, maxIn))
    if (a !== undefined) for (const d of g.downs) if (d - a >= -EPS && d - a <= maxIn + EPS) cands.add(clamp(d - a, 0, maxIn))
  } else {
    for (let t = 1; t < maxIn; t++) cands.add(t)
    cands.add(maxIn)
  }
  const ps = f.peak.start
  const pe = Math.max(f.peak.end, ps + 1e-3)
  let best: { score: number; segs: Seg[]; kind: StartKind } | null = null
  for (const inn of cands) {
    const segs = [{ in: inn, out: inn + T }]
    const late = meanLoud(f, inn + T / 2, inn + T)
    const cover = Math.max(0, Math.min(pe, inn + T) - Math.max(ps, inn + T * 0.35)) / (pe - ps)
    const kind = startKind(g, inn)
    let score = late + 0.8 * cover + 0.5 * START_BONUS[kind]
    if (a !== undefined) score += (g ? anchorScore(f, segs, g, a) : 0) + 0.3 * meanLoud(f, inn + a, inn + Math.min(T, a + 2 * (g?.bar ?? 2)))
    score -= 4 * Math.max(0, ...skip.map((s) => (Math.min(s.out, inn + T) - Math.max(s.in, inn)) / T))
    if (!best || score > best.score + 1e-9) best = { score, segs, kind }
  }
  const b = best ?? { segs: [{ in: 0, out: T }], kind: 'zero' as StartKind }
  return finish('peak', b.segs, fadeInFor(b.kind, g), g ? clamp(g.bar, 1, 3) : 2, false, T)
}

/** LOOP: bài ngắn hơn video → lặp nguyên ô nhịp (vào/ra trên downbeat); kết tự nhiên nếu được, không thì fade */
function loopWindow(f: MusicFeatures, T: number, g: Grid, a: number | undefined): MusicWindow | null {
  const A = f.endSec
  const ds = g.downs
  const limit = f.naturalEnd ? Math.max(A - tailLen(f), ds[1]) : A
  // vùng lặp: ưu tiên bội 4 ô nhịp (một câu nhạc), đoạn sôi
  let reg: { ls: number; le: number; score: number } | null = null
  for (let i = 0; i < ds.length - 1; i++) {
    for (const nb of [16, 8, 4, 2, 1]) {
      const j = i + nb
      if (j >= ds.length || ds[j] > limit + EPS || ds[j] - ds[i] < 1.5) continue
      const score = meanLoud(f, ds[i], ds[j]) + (nb % 4 === 0 ? 0.3 : 0) + 0.25 * Math.min(1, nb / 8) - 0.01 * i
      if (!reg || score > reg.score + 1e-9) reg = { ls: ds[i], le: ds[j], score }
    }
  }
  if (!reg) return null
  const { ls, le } = reg
  const body = le - ls
  type Plan = { segs: Seg[]; score: number; natural: boolean; e: number }
  const plans: Plan[] = []
  const evaluate = (segs: Seg[] | null, natural: boolean, e: number): void => {
    if (!segs?.length) return
    let score = START_BONUS[startKind(g, segs[0].in)] - 0.02 * segs.length
    if (natural) score += 2.5 - endPenalty(e)
    if (a !== undefined) score += anchorScore(f, segs, g, a)
    plans.push({ segs, score, natural, e })
  }

  // kết tự nhiên: dựng ngược từ cuối — [ls, hết bài] ← các vòng [ls, le] ← đoạn mở đầu [le − phần dư, le]
  if (f.naturalEnd) {
    const { padMax, cutMax } = endSlack(f, g)
    const build = (e: number): Seg[] | null => {
      const endN = A + e
      if (endN <= ls + 0.5) return null
      let rem = T - (endN - ls)
      if (rem <= EPS) return null
      const mids: Seg[] = []
      while (rem > le + EPS) {
        mids.push({ in: ls, out: le })
        rem -= body
      }
      return rem > 1e-3 ? [{ in: le - rem, out: le }, ...mids, { in: ls, out: endN }] : [...mids, { in: ls, out: endN }]
    }
    const es = new Set<number>([0])
    const base = build(0)
    if (base) {
      const first = base[0].in
      es.add(-first)
      for (const d of ds) if (Math.abs(d - first) <= g.bar) es.add(d - first)
      if (a !== undefined) {
        const n = nearestTimelineDown(base, g, a)
        if (n) for (const x of [n.off, n.off - g.bar, n.off + g.bar]) es.add(x)
      }
    }
    for (const e of es) if (e >= -cutMax - EPS && e <= padMax + EPS) evaluate(build(e), true, e)
  }

  // kết bằng fade: dựng xuôi — [vào, le] → các vòng [ls, le] → [ls, ls + phần dư] (có thể chạy quá le)
  const buildFade = (in1: number): Seg[] | null => {
    if (in1 < -EPS || in1 >= le - 0.25) return null
    const segs: Seg[] = [{ in: Math.max(0, in1), out: le }]
    let rem = T - (le - segs[0].in)
    if (rem <= EPS) return null
    while (rem > A - ls + EPS) {
      segs.push({ in: ls, out: le })
      rem -= body
    }
    if (rem > 1e-3) segs.push({ in: ls, out: ls + rem })
    return segs
  }
  const ins = new Set<number>([0, ds[0]])
  if (a !== undefined) {
    for (const b0 of [0, ds[0]]) {
      const n = nearestTimelineDown(buildFade(b0) ?? [], g, a)
      if (n) for (const x of [n.off, n.off - g.bar, n.off + g.bar]) ins.add(b0 + x)
    }
  }
  for (const in1 of ins) evaluate(buildFade(in1), false, 0)

  if (!plans.length) return null
  const best = plans.reduce((p, q) => (q.score > p.score + 1e-9 ? q : p))
  const fadeIn = fadeInFor(startKind(g, best.segs[0].in), g)
  if (best.natural) return finish('loop', best.segs, fadeIn, tailCutFade(best.e), best.e >= -CUT_OK, T)
  return finish('loop', best.segs, fadeIn, clamp(g.bar, 1, 3), false, T)
}

/** HEAD: không rõ nhịp → phát từ đầu bài (lặp cả bài nếu ngắn), fade cuối */
function headWindow(f: MusicFeatures, T: number): MusicWindow {
  const A = f.endSec > 0.5 ? f.endSec : f.durationSec
  if (!(A >= 1)) return { mode: 'head', segments: [], fadeInSec: 0, fadeOutSec: 0, endsNaturally: false } // < 1 s: không phải bài nhạc
  const segs: Seg[] = []
  let rem = T
  while (rem > A + EPS) {
    segs.push({ in: 0, out: A })
    rem -= A
  }
  segs.push({ in: 0, out: rem })
  return finish('head', segs, 0, Math.min(2, T / 4), false, T)
}

/**
 * Khớp bài vào độ dài video `needSec`. Các đoạn phát nối nhau từ 0, tổng đúng needSec. `anchorSec` (thời điểm trên
 * timeline, thường là đầu CTA) — cố cho một downbeat mạnh rơi đúng đó.
 *  - backtime: bài tự kết & đủ dài → chọn điểm vào để kết tự nhiên rơi ở cuối video (không cần fade)
 *  - peak: đủ dài nhưng bị cắt → đoạn sôi nhất phủ nửa sau/anchor, fade ~1 ô nhịp
 *  - loop: bài ngắn → lặp nguyên ô nhịp trên downbeat
 *  - head: nhịp yếu/không rõ → từ đầu bài
 * (0.14) `skip` = các đoạn của bài này đã phát ở video khác cùng lượt → lấy đoạn khác nếu bài đủ dài
 */
export function chooseMusicWindow(f: MusicFeatures, needSec: number, opts: { anchorSec?: number; skip?: { in: number; out: number }[] } = {}): MusicWindow {
  const T = needSec
  if (!(T > 0)) return { mode: 'head', segments: [], fadeInSec: 0, fadeOutSec: 0, endsNaturally: false }
  const a = opts.anchorSec !== undefined && opts.anchorSec > 0.05 && opts.anchorSec < T - 0.05 ? opts.anchorSec : undefined
  const g = gridOf(f)
  if (f.endSec >= T - EPS) {
    if (opts.skip?.length) return peakWindow(f, T, g, a, opts.skip)
    if (f.naturalEnd && tailLen(f) <= 0.4 * T + 1) {
      const w = backtime(f, T, g, a)
      if (w) return w
    }
    return g ? peakWindow(f, T, g, a) : headWindow(f, T)
  }
  if (g) {
    const w = loopWindow(f, T, g, a)
    if (w) return w
  }
  return headWindow(f, T)
}
