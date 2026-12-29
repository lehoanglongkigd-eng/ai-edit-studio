/** (0.17) CHỮ DÙNG CHUNG cho màn chính và trang điện thoại: ba mẫu có sẵn, lời mời ở từng ô, tên các lựa chọn. Hai nơi phải nói y như nhau */
import type { SfxLevel, VideoForm } from './form'
import type { PointsParams, TextLook } from './job'

/** hình đại diện của mẫu có sẵn: nét vẽ trong khung 24 × 24 trên nền chuyển hai màu */
export interface CardArt {
  art: string
  tint: readonly [string, string]
}
/** ba mẫu gốc, dạng video nào cũng dùng được; `say` = câu vẽ trên hình đại diện của mẫu */
export const READY = [
  { id: 'knowledge', name: 'Kiến thức', say: '3 lỗi khi dùng bếp ga', note: 'Mở đầu gây tò mò, 3 đến 5 ý, mỗi ý một tít và một cảnh khớp.', art: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4', tint: ['#f7cf8a', '#d98a4e'] },
  { id: 'beauty', name: 'Beauty', say: 'Tóc phồng cả ngày', note: 'Như Kiến thức nhưng tông hồng dịu, nói đúng thông tin sản phẩm.', art: 'M9 4.5h6.2a5.25 5.25 0 0 1 0 10.5H9zM9 6 5.6 4.6v10.3L9 13.5M12.6 15l-1 6h3.7l1.1-6.1M2.6 7v5.5M15.2 8.2a1.55 1.55 0 1 0 0 3.1a1.55 1.55 0 1 0 0-3.1', tint: ['#f8cdd6', '#dc8ca1'] },
  { id: 'news', name: 'Thời sự', say: 'Nổ bình ga mini', note: 'Câu mở đầu giật gân trong hộp tít, nhịp nhanh, nhạc căng.', art: 'M15 18h-5M18 14h-8M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-4 0v-9a2 2 0 0 1 2-2h2M11 6h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z', tint: ['#b5455c', '#64122e'] },
] as const satisfies readonly (CardArt & { id: string; name: string; say: string; note: string })[]
/** (0.18) câu giới thiệu mẫu có sẵn: dạng chỉ nhạc thì không có lời nào nên chỉ nói về hình */
export const readyNote = (x: { id: string; note: string }, form: VideoForm): string => (form === 'music' && x.id === 'beauty' ? 'Nhịp vừa, mỗi cảnh chừng 2 giây, chuyển cảnh mềm.' : x.note)
/** (0.18) các ngăn trong tấm Mẫu */
export const SHELF = { mine: 'Mẫu đã học', base: 'Dùng cho mọi dạng', voice: 'Có giọng đọc', text: 'Nhạc và chữ', music: 'Chỉ nhạc' } as const

interface FormSay {
  /** dạng này là gì */
  about: string
  /** ô chủ đề */
  ask: string
  hint: string
  /** ô «kịch bản như nào» / dặn thêm */
  how: string
  tip: string
  /** ô tự viết */
  own: string
  sample: string
  /** (0.17.1) câu nhắc cạnh nút Dựng và ở màn dựng xong; rỗng = không có gì phải nhắc */
  quiet: string
}
/** (0.17.1) đang ở dạng không giọng mà lời dặn nói tới giọng đọc, và nút dựng lại một lượt không giọng thành có giọng */
export const VOICE_SAY = { ask: 'Bạn có dặn về giọng đọc, mà dạng này không có giọng.', /** (0.18) */ live: 'Bạn có dặn về giọng đọc, mà dạng này chỉ cắt lời nói có sẵn trong clip.', go: 'Đổi sang có giọng đọc', again: 'Dựng lại có giọng đọc' }
const OWN_LINES = 'Tóc xẹp sau 2 tiếng?\nSấy ngược từ gáy lên\nChốt bằng gió mát 10 giây\nKết: Thử tối nay nhé'
const OWN_TEXT = 'Dán nguyên bài vào đây. Đoạn đầu là câu mở đầu, mỗi đoạn sau là một ý.\n\nNhiều video thì mở mỗi bài bằng dòng «Video 1», «Video 2».'
export const FORM_SAY: Record<VideoForm, FormSay> = {
  voice: {
    about: 'Giọng đọc kể chuyện trên cảnh của bạn.',
    ask: 'Video nói về gì?',
    hint: 'VD: Vì sao bình ga mini phát nổ khi nấu lẩu',
    how: 'Muốn kịch bản như nào?',
    tip: 'VD: kể như nói chuyện với bạn, mở đầu bằng một câu hỏi',
    own: 'Kịch bản của bạn',
    sample: OWN_TEXT,
    quiet: '',
  },
  text: {
    about: 'Không có giọng đọc. Câu chữ hiện trên hình, đổi theo nhịp nhạc.',
    ask: 'Video giới thiệu gì?',
    hint: 'VD: Sấy tóc phồng cả ngày bằng máy sấy MAGIC',
    how: 'Muốn kịch bản như nào?',
    tip: 'VD: chữ ngắn, vui, câu cuối mời ghé shop',
    own: 'Chữ trên hình, mỗi dòng một câu',
    sample: OWN_LINES,
    quiet: 'Video không có giọng đọc.',
  },
  // (0.18) hình là tất cả nên mọi câu hỏi đều nói về cảnh
  music: {
    about: 'Không giọng, không chữ. App chọn khúc quay êm, lia đẹp rồi cắt theo nhịp nhạc.',
    ask: 'Muốn thấy cảnh gì?',
    hint: 'Để trống thì app tự chọn những cảnh đẹp nhất',
    how: 'Dặn thêm',
    tip: 'VD: mở đầu bằng cảnh cận sản phẩm, nhịp chậm, kết bằng thành phẩm',
    own: '',
    sample: '',
    quiet: 'Video chỉ có nhạc, không giọng, không chữ.',
  },
  live: {
    about: 'App nghe hết video dài, cắt lấy những đoạn nói hay nhất và giữ nguyên giọng thật.',
    ask: 'Muốn lấy đoạn nói về gì?',
    hint: 'Để trống thì app tự chọn những đoạn đáng xem nhất',
    how: 'Dặn thêm',
    tip: 'VD: bỏ đoạn đọc bình luận, ưu tiên lúc thử sản phẩm',
    own: '',
    sample: '',
    quiet: '',
  },
}
/** Thời sự đọc nguyên văn câu mở đầu nên ô chủ đề hỏi khác */
export const NEWS_SAY = { ask: 'Câu mở đầu', hint: 'VD: Bình ga mini phát nổ giữa bữa lẩu, 3 người nhập viện' }
export const FACTS_SAY = { ask: 'Thông tin sản phẩm AI được phép nói', hint: 'VD: công suất 1800W, bảo hành 24 tháng, giá 590.000 đồng' }

export const LOOK_NAME: Record<TextLook, string> = { auto: 'Tự chọn', box: 'Hộp trắng', slim: 'Chữ gọn', sample: 'Chữ của mẫu' }
export const SFX_NAME: Record<SfxLevel, string> = { auto: 'Theo nội dung', more: 'Nhiều', less: 'Ít', off: 'Tắt' }
export const IMAGE_NAME: Record<PointsParams['illustrate'], string> = { off: 'Tắt', missing: 'Khi thiếu cảnh', each: 'Mỗi ý một ảnh' }
