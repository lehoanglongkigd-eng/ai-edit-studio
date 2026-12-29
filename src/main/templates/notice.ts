/** (0.16) Khi nào thì hiện thông báo góc màn hình: người dùng hay sang việc khác trong lúc dựng nên không thấy app đang chờ mình (hàm thuần) */
import type { JobState } from '@shared/templates/job'
import { doneCount, jobTitle, leftCount } from '@shared/templates/progress'

export interface Notice {
  title: string
  body: string
  /** chỉ hiện vài giây: bộ tự bấm sắp nhìn và bấm trên màn hình, thông báo nằm đè lên góc CapCut */
  brief?: boolean
}

/** lượt dựng đang ở đâu; đổi chỗ này mới báo, tiến độ nhích lên thì thôi */
const place = (s: JobState): string => (s.status === 'running' && s.need ? s.need.kind : s.status)

/** (0.18) như `noticeOf` nhưng để đọc trên điện thoại, người dùng đang ở xa máy: chỉ báo khi xong, khi hỏng, và khi app cần người */
export function noticeFar(was: JobState | undefined, s: JobState): Notice | null {
  if (!was || place(was) === place(s)) return null
  const n = noticeOf(was, s)
  switch (place(s)) {
    case 'open':
      return { title: 'CapCut đang mở một dự án khác', body: 'Mở ra rồi bấm «Đóng dự án đó, làm tiếp» để app tạo giọng.' }
    case 'voice':
      return { title: 'App đang chờ tạo giọng', body: s.need?.retry ? 'Mở ra rồi bấm «Cho app bấm lại».' : 'Bước này cần người ngồi ở máy tính bấm trong CapCut.' }
    case 'done':
      return leftCount(s) ? { title: n!.title, body: 'Đã dựng xong. Mở ra để xem lý do.' } : n
    case 'error':
      return n
    default:
      return null
  }
}

/** `was` = trạng thái trước đó của chính lượt dựng này (chưa có = vừa thấy lần đầu, không báo chuyện cũ) */
export function noticeOf(was: JobState | undefined, s: JobState): Notice | null {
  if (!was || place(was) === place(s)) return null
  const done = doneCount(s)
  const left = leftCount(s)
  switch (place(s)) {
    case 'hands':
      return { title: 'Rời chuột khoảng 20 giây nhé', body: 'App đang tự bấm tạo giọng trong CapCut.', brief: true }
    case 'open':
      return { title: 'CapCut đang mở một dự án khác', body: 'Bấm vào đây để cho app đóng dự án đó rồi tạo giọng, hoặc về trang chủ CapCut.' }
    case 'voice':
      return { title: 'Đang chờ bạn tạo giọng', body: s.need?.retry ? 'App chưa tự bấm được trong CapCut. Bấm vào đây để cho app bấm lại, hoặc xem cách tự bấm.' : 'Bấm vào đây để xem các bước tạo giọng trong CapCut.' }
    case 'done':
      if (left) return { title: `${left} video chưa sang được CapCut`, body: 'Đã dựng xong. Bấm vào đây để xem lý do rồi đưa lại, không phải dựng lại.' }
      return { title: s.variants.some((v) => v.capcut) ? `${done} video đã nằm trong CapCut` : `Đã dựng xong ${done} video`, body: jobTitle(s.job) }
    case 'error':
      return { title: 'Chưa dựng được video', body: (s.message || s.error || '').slice(0, 180) }
    default:
      return null
  }
}
