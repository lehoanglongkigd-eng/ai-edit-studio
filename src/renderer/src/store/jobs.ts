/** Danh sách lượt dựng (cả lệnh từ Claude và điện thoại), cập nhật trực tiếp từ main */
import { create } from 'zustand'
import type { JobState } from '@shared/templates/job'
import { api } from '../api'

interface JobsState {
  jobs: JobState[]
  /** lượt dựng đang xem; null = đang soạn lệnh */
  view: string | null
  /** (0.17) lượt vừa xong trong lúc đang soạn việc khác: thanh trên cùng báo cho tới khi bấm xem */
  fresh: string[]
  upsert(s: JobState): void
  remove(id: string): void
  show(id: string | null): void
}

export const isActive = (s: JobState): boolean => s.status === 'running' || s.status === 'queued'

export const useJobs = create<JobsState>((set) => ({
  jobs: [],
  view: null,
  fresh: [],
  upsert: (s) =>
    set((st) => {
      const old = st.jobs.find((j) => j.id === s.id)
      const ended = old && isActive(old) && !isActive(s) && s.status !== 'cancelled' && st.view !== s.id
      return { jobs: old ? st.jobs.map((j) => (j.id === s.id ? s : j)) : [s, ...st.jobs], fresh: ended ? [...st.fresh, s.id] : st.fresh }
    }),
  remove: (id) => set((st) => ({ jobs: st.jobs.filter((j) => j.id !== id), fresh: st.fresh.filter((x) => x !== id), view: st.view === id ? null : st.view })),
  show: (view) => set((st) => ({ view, fresh: st.fresh.filter((x) => x !== view) })),
}))

let started = false
/** nạp danh sách + lắng nghe sự kiện (gọi một lần khi app mở) */
export function watchJobs(): () => void {
  if (started) return () => undefined
  started = true
  // mở app mà lượt dựng của mình đang chạy dở → thấy nó ngay
  void api.jobs.list(30).then((jobs) => useJobs.setState({ jobs, view: jobs.find((j) => isActive(j) && j.job.origin === 'ui')?.id ?? null }), () => undefined)
  const off = api.jobs.onEvent((s) => useJobs.getState().upsert(s))
  return () => {
    started = false
    off()
  }
}
