/** (0.18) tô màu nhấn lên cả app. Màu dùng lần trước nhớ ngay trong cửa sổ, để mở app lên là đúng màu chứ không chớp màu mặc định rồi mới đổi */
import { accentOf } from '@shared/accent'
import { relight } from './glass'

const KEEP = 'accent'

export function wearAccent(id: string | null | undefined, keep = true): void {
  const a = accentOf(id)
  const css = document.documentElement.style
  css.setProperty('--key', a.key)
  css.setProperty('--key-say', a.say)
  css.setProperty('--key-top', a.top)
  css.setProperty('--key-low', a.low)
  css.setProperty('--key-on', a.on)
  if (keep) localStorage.setItem(KEEP, a.id)
  relight()
}

export const wearLastAccent = (): void => wearAccent(localStorage.getItem(KEEP), false)
