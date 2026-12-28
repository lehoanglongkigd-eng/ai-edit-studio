/** Bản web xem thử: kết quả kiểm tra AI giả (máy có Claude + Vbee, chưa bật xem hình và nghe lời) */
import type { AiHealth } from '@shared/ai-health'

export async function mockHealth(): Promise<AiHealth> {
  await new Promise((r) => setTimeout(r, 900))
  return {
    checkedAt: new Date().toISOString(),
    items: [
      { id: 'claude', label: 'Claude (viết kịch bản, học clip mẫu)', state: 'ok', message: 'Đã kết nối Claude (claude-opus-5-5).' },
      { id: 'vision', label: 'Xem hình trong source', state: 'warn', message: 'Đang tắt nên cảnh ghép theo tên file, dễ lệch lời.', fix: 'vision-claude' },
      { id: 'asr', label: 'Nghe lời trong clip', state: 'warn', message: 'Đang tắt dù máy đã cài sẵn. Tắt thì không cắt được livestream và chữ chạy không khớp lời.', fix: 'asr-whisper' },
      { id: 'tts', label: 'Giọng đọc ngoài CapCut', state: 'ok', message: '214 giọng, đang dùng «Thảo Trinh (Sài Gòn)»' },
    ],
  }
}
