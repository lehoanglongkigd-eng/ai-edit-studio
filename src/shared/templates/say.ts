/** (0.17) CHỮ DÙNG CHUNG cho màn chính và trang điện thoại: ba mẫu có sẵn, lời mời ở từng ô, tên các lựa chọn. Hai nơi phải nói y như nhau */
import type { SfxLevel, VideoForm } from './form'
import type { PointsParams, TextLook } from './job'

/** ba mẫu có sẵn; `say` = câu vẽ trên hình đại diện của mẫu */
export const READY = [
  { id: 'knowledge', name: 'Kiến thức', say: '3 lỗi khi dùng bếp ga', note: 'Mở đầu gây tò mò, 3 đến 5 ý, mỗi ý một tít và một cảnh khớp.' },
  { id: 'beauty', name: 'Beauty', say: 'Tóc phồng cả ngày', note: 'Như Kiến thức nhưng tông hồng dịu, nói đúng thông tin sản phẩm.' },
  { id: 'news', name: 'Thời sự', say: 'Nổ bình ga mini', note: 'Câu mở đầu giật gân trong hộp tít, nhịp nhanh, nhạc căng.' },
] as const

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
export const VOICE_SAY = { ask: 'Bạn có dặn về giọng đọc, mà dạng này không có giọng.', go: 'Đổi sang có giọng đọc', again: 'Dựng lại có giọng đọc' }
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
