/**
 * (0.15) CHỦ ĐỀ RIÊNG TỪNG VIDEO: dựng từ 2 video thì mỗi video chọn một chủ đề có sẵn («Nguyên nhân», «Tính năng», «Lý do»…) và / hoặc
 * tự ghi, Claude viết kịch bản video đó đúng chủ đề ấy. Dùng chung cho màn hình ra lệnh, hộp Kiến thức / Beauty, điện thoại (hàm thuần)
 */
import { foldText } from '../music-mood'
import type { VideoForm } from './form'
import type { TemplateId } from './job'

export interface TakeTopic {
  /** chủ đề chọn trong danh sách; '' = chưa chọn */
  pick: string
  /** chủ đề tự ghi, hoặc ghi rõ hơn cho chủ đề đã chọn */
  text: string
}
/** trần của ô tự ghi, và của cả chủ đề (chọn + ghi) */
export const TAKE_TEXT_MAX = 200
export const TOPIC_MAX = 260

/** chủ đề gợi ý để chọn nhanh; muốn khác thì tự ghi */
export const TOPIC_CHOICES: Record<TemplateId, string[]> = {
  knowledge: ['Nguyên nhân', 'Tính năng', 'Lý do', 'Dấu hiệu nhận biết', 'Cách xử lý', 'Cách phòng tránh', 'Từng bước làm', 'So sánh', 'Hiểu lầm hay gặp', 'Mẹo hay', 'Hỏi đáp'],
  beauty: ['Nguyên nhân', 'Tính năng', 'Lý do', 'Cách dùng', 'Lỗi hay mắc', 'Cách chọn', 'So sánh', 'Hiểu lầm hay gặp', 'Mẹo hay', 'Hỏi đáp'],
  news: ['Diễn biến', 'Nguyên nhân', 'Hậu quả', 'Cách xử lý', 'Cách phòng tránh', 'Dấu hiệu nhận biết', 'Hiểu lầm hay gặp', 'Tính năng', 'Lý do', 'Hỏi đáp'],
}

/** (0.18) video chỉ có nhạc thì mỗi video một kiểu cảnh, không phải một phần của câu chuyện */
const REEL_CHOICES = ['Trước và sau', 'Cận cảnh sản phẩm', 'Từng bước làm', 'Thành phẩm', 'Khuôn mặt, biểu cảm', 'Đôi tay, chi tiết', 'Toàn cảnh', 'Hậu trường']
export const topicChoices = (kind: TemplateId, form?: VideoForm): string[] => (form === 'music' && kind !== 'news' ? REEL_CHOICES : TOPIC_CHOICES[kind])
/** những chủ đề của dạng kia: kiểu cảnh chỉ để cho video chỉ nhạc, phần của câu chuyện thì chỉ để cho video có lời */
export function topicStrays(kind: TemplateId, form?: VideoForm): string[] {
  const story = [...new Set(Object.values(TOPIC_CHOICES).flat())]
  const [here, there] = topicChoices(kind, form) === REEL_CHOICES ? [REEL_CHOICES, story] : [story, REEL_CHOICES]
  return there.filter((x) => !here.includes(x))
}
/** đổi dạng video mà chủ đề đã chọn là của dạng kia thì coi như chưa chọn, quay lại dạng cũ là có lại */
export const pickFor = (pick: string, kind: TemplateId, form?: VideoForm): string => (topicStrays(kind, form).includes(pick) ? '' : pick)

/** chủ đề gửi cho Claude: «Nguyên nhân: bình gas mini nổ khi nấu lẩu» */
export function topicOf(t: TakeTopic | undefined): string {
  const [pick, text] = [t?.pick ?? '', t?.text ?? ''].map((x) => x.replace(/\s+/g, ' ').trim())
  return pick && text ? (foldText(text).startsWith(foldText(pick)) ? text : `${pick}: ${text}`) : pick || text
}

/** (0.16) ngược với `topicOf`: chủ đề đã gửi → ô chọn + ô tự ghi, để sửa lại lệnh cũ */
export function takeOf(topic: string, kind: TemplateId, form?: VideoForm): TakeTopic {
  const t = topic.trim()
  const pick = topicChoices(kind, form).find((c) => t === c || t.startsWith(`${c}: `))
  return pick ? { pick, text: t.slice(pick.length + 2) } : { pick: '', text: t.slice(0, TAKE_TEXT_MAX) }
}

/** chủ đề của `count` video theo thứ tự ('' = Claude tự chọn); các video trước `from` đọc bài người dùng viết. Không video nào ghi → [] */
export function topicList(takes: TakeTopic[], count: number, from = 0): string[] {
  const list = Array.from({ length: count }, (_, i) => (i < from ? '' : topicOf(takes[i])))
  return list.some(Boolean) ? list : []
}

/** sửa hàng của video `i`, các hàng khác giữ nguyên (kể cả hàng đang ẩn vì vừa giảm số video) */
export const setTake = (takes: TakeTopic[], i: number, patch: Partial<TakeTopic>): TakeTopic[] =>
  Array.from({ length: Math.max(takes.length, i + 1) }, (_, k) => ({ ...(takes[k] ?? { pick: '', text: '' }), ...(k === i ? patch : {}) }))

/** có video nào mang chủ đề riêng không */
export const hasTopics = (p: { topics?: string[] }): boolean => Boolean(p.topics?.some((t) => t.trim()))

/** lời dặn Claude khi viết cho các video số `at` (tính từ 0) của loạt có chủ đề riêng; không video nào có thì rỗng */
export function topicBrief(topics: string[] | undefined, at: number[]): string[] {
  const all = (topics ?? []).map((t) => t.trim())
  const mine = at.map((i) => all[i] ?? '')
  // video khác trùng đúng chủ đề này thì không tính là «phần của video khác», kẻo vừa bảo viết vừa bảo tránh
  const others = all.filter((t, i) => t && !at.includes(i) && !mine.some((m) => foldText(m) === foldText(t)))
  const same = all.map(foldText).filter(Boolean)
  return [
    ...(mine.some(Boolean)
      ? [
          'CHỦ ĐỀ RIÊNG người dùng đã chọn cho từng video. Đây là yêu cầu chính, viết đúng theo thứ tự này:',
          ...mine.map((t, k) => `${k + 1}. ${t || '(để trống: bạn tự chọn một góc khác hẳn các video kia)'}`),
          '- Câu mở đầu, tít, lời đọc và câu kết của mỗi video đều phải nói về đúng chủ đề riêng của nó. Chủ đề ghi ngắn (VD «Nguyên nhân», «Lý do») thì hiểu theo chuyện chung của cả loạt.',
          '- Không đổi chủ đề, không lấn sang chủ đề của video khác. Thiếu thông tin cho chủ đề nào thì chỉ nói phần chắc chắn đúng.',
        ]
      : []),
    ...(others.length ? [`- Video khác trong loạt đã lo phần: ${others.join('; ')}. Đừng nói lại.`] : []),
    ...(new Set(same).size < same.length ? ['- Hai video trùng chủ đề riêng thì mỗi video kể một cách khác hẳn.'] : []),
  ]
}
