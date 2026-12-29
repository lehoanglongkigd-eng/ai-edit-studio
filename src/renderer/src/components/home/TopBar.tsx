/** (0.17) thanh trên cùng: tên app, lượt đang dựng ở chỗ khác, điện thoại, cài đặt. Hết. */
import { Settings, Smartphone } from 'lucide-react'
import { useRef } from 'react'
import { APP_NAME } from '@shared/app'
import { doneCount, sizeOfJob } from '@shared/templates/progress'
import { editor } from '../../store/editor'
import { isActive, useJobs } from '../../store/jobs'
import { PILL, useGlass } from '../Glass'
import { UpdateButton } from '../Updates'
import { Mark } from './Mark'

/** lượt đang chạy (hoặc vừa xong) mà không nằm trên màn hình: lệnh gửi từ điện thoại, từ Claude, hay lượt trước trong lúc soạn lượt sau */
function Elsewhere() {
  const { jobs, view, fresh, show } = useJobs()
  const run = jobs.filter((j) => isActive(j) && j.id !== view)
  const done = jobs.find((j) => fresh.includes(j.id) && j.id !== view)
  const job = run.find((j) => j.need) ?? done ?? run.find((j) => j.status === 'running') ?? run[0]
  if (!job) return null
  const n = sizeOfJob(job.job, true).count
  const text = job.need ? 'Một lượt dựng đang chờ bạn' : !isActive(job) ? (job.status === 'done' ? `Vừa dựng xong ${doneCount(job)} video` : 'Một lượt dựng bị lỗi') : job.status === 'queued' ? `${n} video đang chờ tới lượt` : `Đang dựng ${n} video, ${Math.round(job.progress * 100)}%`
  return (
    <button type="button" className={`top-job ${job.need ? 'need' : ''}`} onClick={() => show(job.id)}>
      {text}
      {run.length > 1 && isActive(job) ? ` (còn ${run.length - 1} lượt)` : ''}
    </button>
  )
}

export function TopBar({ platform }: { platform: string }) {
  const nav = useRef<HTMLElement>(null)
  useGlass(nav, PILL)
  return (
    <header className={`top ${platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : ''}`}>
      <div className="brand">
        <Mark />
        <span>{APP_NAME}</span>
      </div>
      <Elsewhere />
      <nav ref={nav}>
        <UpdateButton />
        <button type="button" onClick={() => editor().set('dialog', 'phone')}>
          <Smartphone size={18} /> Điện thoại
        </button>
        <button type="button" onClick={() => editor().openSettings()}>
          <Settings size={18} /> Cài đặt
        </button>
      </nav>
    </header>
  )
}
