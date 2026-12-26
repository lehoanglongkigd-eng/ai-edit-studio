/** Danh sách job Mẫu nhanh (cả job Claude ra lệnh qua MCP) — cập nhật trực tiếp từ main */
import { create } from 'zustand'
import type { JobState } from '@shared/templates/job'
import { api } from '../api'

interface JobsState {
  jobs: JobState[]
  open: boolean
  upsert(s: JobState): void
  remove(id: string): void
  setOpen(v: boolean): void
}

export const useJobs = create<JobsState>((set) => ({
  jobs: [],
  open: false,
  upsert: (s) =>
    set((st) => {
      const i = st.jobs.findIndex((j) => j.id === s.id)
      const jobs = i < 0 ? [s, ...st.jobs] : st.jobs.map((j) => (j.id === s.id ? s : j))
      // job mới do Claude / điện thoại ra lệnh → mở bảng job cho người dùng thấy; job vừa dựng xong → mở để thấy nút «Mở timeline» (đã sang CapCut thì thôi:
      // xong việc ở app rồi, màn hình ra lệnh có báo)
      const justDone = i >= 0 && isActive(st.jobs[i]) && s.status === 'done' && !s.variants.some((v) => v.capcut)
      return { jobs, open: st.open || (i < 0 && s.job.origin !== 'ui') || justDone }
    }),
  remove: (id) => set((st) => ({ jobs: st.jobs.filter((j) => j.id !== id) })),
  setOpen: (open) => set({ open }),
}))

let started = false
/** nạp danh sách + lắng nghe sự kiện (gọi một lần khi app mở) */
export function watchJobs(): () => void {
  if (started) return () => undefined
  started = true
  void api.jobs.list(30).then((list) => useJobs.setState({ jobs: list }), () => undefined)
  const off = api.jobs.onEvent((s) => useJobs.getState().upsert(s))
  return () => {
    started = false
    off()
  }
}

export const isActive = (s: JobState): boolean => s.status === 'running' || s.status === 'queued'
