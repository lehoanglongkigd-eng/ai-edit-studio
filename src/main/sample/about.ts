/**
 * (0.17) CLIP MẪU THUỘC DẠNG NÀO: ghép điều Claude nhìn thấy với số đo được (có lời bao nhiêu phần, nghe thấy mấy tiếng động) → video đọc
 * lời, chỉ nhạc và chữ, hay lời nói thật; nói về làm đẹp hay chuyện khác; tên ngắn; khung hình làm bìa (hàm thuần)
 */
import type { SampleAbout } from '@shared/capcut-style'
import { shortTitle } from '@shared/templates/own-script'
import type { SampleAnalysis } from './claude'

const BEAUTY = /làm đẹp|trang điểm|make ?up|skincare|beauty|dưỡng (?:da|tóc|môi)|mỹ phẩm|serum|kem (?:nền|chống nắng|dưỡng)|son (?:môi|lì|bóng|dưỡng|tint)|(?:uốn|sấy|nhuộm|duỗi|gội|kẹp|làm) tóc|tóc (?:phồng|xoăn|khô|dầu)|tạo kiểu|nước hoa|móng tay|nail/iu

export interface AboutInput {
  title: string
  /** số giây đã xem */
  sec: number
  /** đã nghe lời bằng whisper; false = máy chưa cài nên không biết có ai nói hay không */
  heard: boolean
  /** 0..1 thời lượng có lời */
  speechRatio: number
  /** số tiếng động nghe được */
  sounds: number
  see: Pick<SampleAnalysis, 'about' | 'stickers' | 'sfx'> | null
}

export function sampleAbout(o: AboutInput): SampleAbout {
  const a = o.see?.about
  // gần như không có lời thì chắc chắn là video nhạc, dù hình trông thế nào. Có lời thì tin mắt Claude: lời đó có khi là lời bài hát
  const quiet = o.heard && o.speechRatio < 0.08
  const form = quiet ? 'text' : (a?.form ?? (o.heard ? 'voice' : undefined))
  const name = (a?.name ?? '').replace(/[«»"“”]/g, '').replace(/\s+/g, ' ').trim()
  const last = Math.max(0, o.sec - 0.3)
  const perMin = o.sec > 0 ? (o.sounds * 60) / o.sec : 0
  // Claude không thấy chỗ nào cần tiếng động mà tai máy cũng chỉ nghe một hai tiếng lạc thì coi như không có
  const none = !o.sounds || (o.see !== null && !o.see.sfx.length && perMin < 4)
  return {
    ...(form ? { form } : {}),
    subject: a?.subject ?? (BEAUTY.test(o.title) ? 'beauty' : 'knowledge'),
    name: (name.length > 40 ? shortTitle(name, 40) : name) || shortTitle(o.title, 40) || 'Clip mẫu',
    coverSec: Math.round((a && Number.isFinite(a.coverSec) && a.coverSec >= 0 ? Math.min(a.coverSec, last) : Math.min(1.2, last)) * 100) / 100,
    sfx: none ? 'none' : perMin >= 12 ? 'many' : 'few',
    ...(o.see ? { stickers: o.see.stickers !== 'none' } : {}),
  }
}
