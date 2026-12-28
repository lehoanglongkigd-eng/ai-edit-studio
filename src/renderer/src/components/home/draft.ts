/** nháp của lệnh đang soạn, nhớ giữa các lần mở app nên mẫu vừa học vẫn được chọn sẵn lần sau */
import { emptyCommand, type CommandDraft } from '@shared/command'

export const COMMAND_KEY = 'nsv.command.v1'

export function loadCommand(): CommandDraft {
  try {
    const raw = localStorage.getItem(COMMAND_KEY)
    if (raw) {
      const old = JSON.parse(raw) as Partial<CommandDraft>
      // (0.17) giọng CapCut luôn do app bấm: nháp cũ để «Tôi tự bấm» (tên giọng rỗng) → giọng hay dùng nhất
      const voice = old.voice?.type === 'capcut' && !old.voice.voice ? { voice: { type: 'capcut' as const } } : {}
      return { ...emptyCommand(), ...old, ...voice }
    }
  } catch {
    // nháp hỏng → mở trống
  }
  return emptyCommand()
}
