/**
 * NHẠC & BẢN QUYỀN
 * - Nguồn nhạc có giấy phép mở ngay trong app (đăng nhập tài khoản 1 lần, nhớ đăng nhập): bài tải về tự vào dự án
 *   kèm nhãn giấy phép.
 * - Đánh giá bản quyền một file nhạc từ: giấy phép nguồn tải → kết quả nhận diện bài hát (AudD, tuỳ chọn) →
 *   thẻ trong file (ISRC, nhãn đĩa, bản quyền) → tên file.
 */
import type { MusicRights } from './schema/project'

export interface MusicSource {
  id: string
  name: string
  url: string
  /** đăng nhập bằng gì */
  login?: string
  /** tải bài về được (bài tải tự vào dự án) */
  download: boolean
  /** giấy phép ghi vào nhạc tải về */
  license: string
  hint: string
}

export const MUSIC_SOURCES: MusicSource[] = [
  {
    id: 'youtube-audio-library',
    name: 'YouTube Audio Library',
    url: 'https://studio.youtube.com/channel/UC/music',
    login: 'tài khoản Google / YouTube',
    download: true,
    license: 'YouTube Audio Library — dùng tự do trong video (bài gắn "Cần ghi nguồn" phải ghi tên tác giả)',
    hint: 'Kho nhạc miễn phí bản quyền của YouTube. Bấm Tải xuống ở bài muốn dùng → nhạc tự vào dự án.',
  },
  {
    id: 'tiktok-cml',
    name: 'TikTok Commercial Music Library',
    url: 'https://ads.tiktok.com/business/creativecenter/music/pc/en',
    login: 'tài khoản TikTok For Business',
    download: false,
    license: 'TikTok Commercial Music Library — được dùng cho nội dung thương mại trên TikTok',
    hint: 'Nhạc thương mại được phép cho tài khoản doanh nghiệp. TikTok chỉ cho nghe thử: chọn bài, ghi tên bài, khi đăng video trên TikTok thì gắn bài đó (xuất video không kèm nhạc).',
  },
  {
    id: 'tiktok-trending',
    name: 'TikTok — nhạc thịnh hành',
    url: 'https://ads.tiktok.com/business/creativecenter/inspiration/popular/music/pc/en',
    login: 'tài khoản TikTok',
    download: false,
    license: '',
    hint: 'Xem bài đang hot theo quốc gia. Bài có nhãn "Approved for business use" mới dùng được cho tài khoản doanh nghiệp.',
  },
  {
    id: 'youtube-music',
    name: 'YouTube Music',
    url: 'https://music.youtube.com',
    login: 'tài khoản YouTube Music',
    download: false,
    license: '',
    hint: 'Chỉ để nghe/tìm bài. Nhạc trên YouTube Music là nhạc thương mại có bản quyền — không tải về để dựng; dùng YouTube Audio Library thay thế.',
  },
  {
    id: 'pixabay-music',
    name: 'Pixabay Music',
    url: 'https://pixabay.com/music/',
    download: true,
    license: 'Pixabay Content License — miễn phí, dùng thương mại, không cần ghi nguồn',
    hint: 'Không cần đăng nhập. Bấm Download ở bài muốn dùng → nhạc tự vào dự án.',
  },
]

export const musicSource = (id: string | undefined): MusicSource | undefined => MUSIC_SOURCES.find((s) => s.id === id)

/** Bài hát nhận diện được (AudD) */
export interface SongMatch {
  artist: string
  title: string
  album?: string
  label?: string
  releaseDate?: string
  link?: string
}

export interface RightsInput {
  name: string
  /** thẻ trong file (khoá viết thường) */
  tags: Record<string, string>
  license?: string
  provider?: string
  /** đã nhận diện bằng vân tay âm thanh chưa; match = null là không khớp bài thương mại nào */
  fingerprinted?: boolean
  match?: SongMatch | null
}

const MAJOR_LABELS = /\b(sony|universal|warner|umg|emi|columbia|atlantic|interscope|republic|capitol|def jam|island|rca|epic|parlophone|yg|hybe|sm entertainment|jyp|big hit|spinnin|monstercat|ncs|kakao|genie|stone music|đông tây|dong tay|vafaco|pops|yeah1|thuy nga|phương nam)\b/i
const FREE_HINT = /(pixabay|youtube audio library|audio library|free music archive|creative commons|\bcc[- ]?by\b|\bcc0\b|royalty[- ]free|no copyright|epidemic sound|artlist|musicbed|uppbeat|bensound|incompetech|mixkit|envato)/i
const RIPPED = /(\bofficial\b|\blyrics?\b|\bm\/?v\b|music video|karaoke|vietsub|engsub|\bremix\b|\bcover\b|\bft\.|\bfeat\b|tiktok|y2mate|savefrom|ssyoutube|ytmp3|x2convert|320kbps|\[mp3\])/i

export function assessRights(r: RightsInput, now = new Date().toISOString()): MusicRights {
  const t = r.tags
  const tag = (...keys: string[]): string | undefined => keys.map((k) => t[k]?.trim()).find((v) => v)
  const title = tag('title')
  const artist = tag('artist', 'album_artist')
  const base = { checkedAt: now, ...(title ? { title } : {}), ...(artist ? { artist } : {}) }

  if (r.license) return { ...base, status: 'licensed', basis: 'license', note: r.license }

  if (r.match) {
    const m = r.match
    return {
      ...base,
      status: 'copyrighted',
      basis: 'fingerprint',
      title: m.title,
      artist: m.artist,
      ...(m.label ? { label: m.label } : {}),
      ...(m.link ? { link: m.link } : {}),
      note: `Nhận diện: ${m.artist} – ${m.title}${m.label ? ` (${m.label})` : ''}. Bài hát phát hành thương mại → TikTok/YouTube/Facebook có thể tắt tiếng, chặn hoặc bị khiếu nại bản quyền nếu dùng không có giấy phép.`,
    }
  }

  const blob = Object.entries(t)
    .map(([k, v]) => `${k}=${v}`)
    .join(' | ')
  if (FREE_HINT.test(blob) || FREE_HINT.test(r.name)) {
    const m = FREE_HINT.exec(blob) ?? FREE_HINT.exec(r.name)
    return { ...base, status: 'licensed', basis: 'tags', note: `File ghi nguồn nhạc miễn phí bản quyền (${m?.[1] ?? 'royalty-free'}) — kiểm tra lại điều kiện giấy phép của nguồn đó.` }
  }

  const isrc = tag('tsrc', 'isrc')
  const label = tag('label', 'publisher', 'organization', 'copyright', 'tcop', 'tpub')
  if (isrc || (label && MAJOR_LABELS.test(label))) {
    return {
      ...base,
      status: 'copyrighted',
      basis: 'tags',
      ...(label ? { label } : {}),
      note: `${isrc ? `File có mã ISRC ${isrc}` : `Nhãn đĩa/bản quyền: ${label}`} → bài hát phát hành thương mại, có bản quyền.`,
    }
  }

  if (RIPPED.test(r.name) || (title && RIPPED.test(title))) {
    return { ...base, status: 'copyrighted', basis: 'filename', note: 'Tên file giống nhạc tải từ YouTube/TikTok (Official, MV, Lyrics, Remix…) → gần như chắc chắn là nhạc thương mại có bản quyền.' }
  }

  if (r.fingerprinted && r.match === null) {
    return { ...base, status: 'unknown', basis: 'fingerprint', note: 'Không khớp bài hát thương mại nào trong cơ sở dữ liệu nhận diện. Vẫn nên dùng nhạc có giấy phép rõ ràng.' }
  }
  if (label) return { ...base, status: 'unknown', basis: 'tags', label, note: `File ghi bản quyền/nhãn: ${label}. Kiểm tra bạn có quyền dùng không.` }
  if (artist && title) return { ...base, status: 'unknown', basis: 'tags', note: `File ghi ${artist} – ${title}. Nếu là bài phát hành thương mại thì có bản quyền.` }
  return { ...base, status: 'unknown', basis: 'tags', note: 'Chưa rõ nguồn gốc. Chỉ dùng khi chắc chắn bạn có quyền (tự sáng tác, đã mua giấy phép, hoặc tải từ thư viện nhạc miễn phí).' }
}

export const RIGHTS_LABEL: Record<MusicRights['status'], string> = {
  licensed: 'Có giấy phép',
  copyrighted: 'Có bản quyền',
  unknown: 'Chưa rõ',
}
