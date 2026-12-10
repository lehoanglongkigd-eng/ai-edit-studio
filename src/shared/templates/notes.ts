/**
 * (0.9.4) Ghi chú khi dựng — CHỈ tạo cảnh AI (Seedance / ảnh AI, tốn phí) khi ghi chú YÊU CẦU RÕ chèn / tạo cảnh.
 * Nội dung có nhắc tới thứ không có trong source (VD lời đọc nói «nổ bình ga» mà không có clip nổ) KHÔNG tự tạo cảnh.
 */
import { foldText } from '../music-mood'

/** câu ghi chú yêu cầu chèn / tạo cảnh (so khớp bỏ dấu) */
const ASK_SCENE =
  /(thieu (canh|hinh|shot|footage|video|clip)|(chen|them|bo sung|tim va chen|tim chen|tim them) (them |giup |vao |1 |mot |cac )?(canh|hinh|shot|footage|clip|video|anh)|tao (them )?(canh|video|hinh|anh|clip)|(canh|video|hinh|anh|clip) (bang |tao bang |do )?ai\b|seedance|chen (vao )?giup)/

/** ghi chú có yêu cầu chèn / tạo cảnh không (hàm thuần) */
export function notesAskForScenes(notes: string | undefined): boolean {
  return ASK_SCENE.test(foldText(notes ?? ''))
}

/** các câu ghi chú yêu cầu chèn / tạo cảnh (giữ nguyên chữ người dùng) */
export function sceneAskSentences(notes: string | undefined): string[] {
  return (notes ?? '')
    .split(/[.!?\n;]+/)
    .map((s) => s.trim())
    .filter((s) => s && notesAskForScenes(s))
}
