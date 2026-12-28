/** (0.17) DẠNG VIDEO và mức tiếng động. Đứng riêng một file vì cả mẫu CapCut lẫn lệnh dựng đều cần (hàm thuần) */
import { z } from 'zod'

/**
 * 'voice' = giọng đọc kể chuyện · 'text' = chỉ nhạc và chữ trên hình, không giọng đọc · 'live' = cắt lời nói thật trong video dài
 * (livestream, buổi quay liền một mạch)
 */
export const VideoFormSchema = z.enum(['voice', 'text', 'live'])
export type VideoForm = z.infer<typeof VideoFormSchema>

/** tiếng động nhiều hay ít; 'auto' = theo mẫu đã học và theo lời */
export const SfxLevelSchema = z.enum(['auto', 'more', 'less', 'off'])
export type SfxLevel = z.infer<typeof SfxLevelSchema>

/** cắt livestream mà không ghi muốn lấy đoạn nào */
export const LIVE_TOPIC = 'Những đoạn đáng xem nhất'

/** (0.17.1) tên phải nói ngay có giọng đọc hay không: «Đọc lời» và «Nhạc và chữ» từng làm người dùng chọn nhầm dạng không giọng */
export const FORM_LABEL: Record<VideoForm, string> = { voice: 'Có giọng đọc', text: 'Chỉ nhạc và chữ', live: 'Cắt livestream' }
