/** (0.10) nháp của màn hình ra lệnh trên PC; phần đọc lệnh, dựng job nằm ở @shared/command (dùng chung với điện thoại) */
import { emptyCommand, type CommandDraft } from '@shared/command'

export const COMMAND_KEY = 'nsv.command.v1'

export function loadCommand(): CommandDraft {
  try {
    const raw = localStorage.getItem(COMMAND_KEY)
    if (raw) {
      const old = JSON.parse(raw) as Partial<CommandDraft>
      // nháp trước 0.11 ghi hết vào ô «Yêu cầu» → coi là chủ đề
      const moved = old.topic === undefined && old.text && old.text.length <= 400 ? { topic: old.text, text: '' } : {}
      return { ...emptyCommand(), ...old, ...moved }
    }
  } catch {
    // nháp hỏng → mở trống
  }
  return emptyCommand()
}
