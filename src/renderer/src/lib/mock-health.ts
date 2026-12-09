/** Bản web xem thử: kết quả kiểm tra AI giả (giống máy có Claude + Vbee + Replicate, AI thị giác & whisper chưa nối) */
import type { AiHealth } from '@shared/ai-health'

export async function mockHealth(): Promise<AiHealth> {
  await new Promise((r) => setTimeout(r, 900))
  return {
    checkedAt: new Date().toISOString(),
    items: [
      { id: 'claude', label: 'Claude (đạo diễn, viết kịch bản, học mẫu)', state: 'ok', message: 'Đã kết nối Claude (claude-opus-5-5).' },
      { id: 'vision', label: 'AI thị giác', state: 'warn', message: 'Đang tắt → media khớp theo TÊN FILE. Bật để Claude nhìn nội dung từng clip (dùng chung khoá Claude)', fix: 'vision-claude' },
      { id: 'asr', label: 'Nhận lời nói', state: 'warn', message: 'Đang tắt dù whisper.cpp đã có trên máy → không nghe được lời trong clip, phụ đề chỉ ước lượng', fix: 'asr-whisper' },
      { id: 'tts', label: 'Giọng đọc AI', state: 'ok', message: 'Vbee OK — 214 giọng, đang dùng «Thảo Trinh (Sài Gòn)»' },
      { id: 'replicate', label: 'Video AI (Replicate)', state: 'ok', message: 'Replicate OK (demo) — model bytedance/seedance-1-lite, tối đa 6 clip / lần dựng' },
    ],
    links: [
      { from: 'claude', to: 'brain', label: 'Claude → đạo diễn dựng video, Edit theo mẫu, Montage, Mẫu nhanh', state: 'ok', message: 'Claude đọc kịch bản, chọn lần quay, viết tít, học kiểu edit từ clip mẫu' },
      { from: 'claude', to: 'vision', label: 'Claude → AI thị giác (khớp hình theo nội dung)', state: 'warn', message: 'Chưa nối — media ghép theo tên file', fix: 'vision-claude' },
      { from: 'tts', to: 'asr', label: 'Giọng Vbee → whisper (mốc từng chữ cho phụ đề / karaoke)', state: 'warn', message: 'Chưa nối → phụ đề của giọng AI chỉ chia đều theo độ dài câu', fix: 'asr-whisper' },
      { from: 'asr', to: 'brain', label: 'whisper → nghe lời trong clip (chọn lần quay, phụ đề, Edit theo mẫu)', state: 'warn', message: 'Chưa nối → chọn lần quay theo khoảng lặng, không biết host nói gì', fix: 'asr-whisper' },
      { from: 'footage', to: 'brain', label: 'Bộ não → Replicate (lấp cảnh thiếu B-roll)', state: 'ok', message: 'Cảnh thiếu hình → Claude viết mô tả hình → Replicate tạo / tìm footage lấp vào' },
    ],
  }
}
