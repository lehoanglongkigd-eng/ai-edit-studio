/** Nút Job trên thanh trên + bảng tiến độ: job Mẫu nhanh của bạn và job Claude ra lệnh (MCP) */
import { Bot, CheckCircle2, Clapperboard, FolderOpen, Image as ImageIcon, ListVideo, Loader2, Smartphone, Trash2, X, XCircle } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { JobState } from '@shared/templates/job'
import { api, cleanError, isDesktop } from '../../api'
import { editor } from '../../store/editor'
import { isActive, useJobs } from '../../store/jobs'
import { CapcutIcon, CapcutResultNote, useCapcut } from '../CapcutButton'

const STATUS: Record<JobState['status'], string> = { queued: 'Đang chờ', running: 'Đang dựng', done: 'Xong', error: 'Lỗi', cancelled: 'Đã huỷ' }

const ago = (t: number): string => {
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 60) return 'vừa xong'
  if (s < 3600) return `${Math.round(s / 60)} phút trước`
  if (s < 86400) return `${Math.round(s / 3600)} giờ trước`
  return new Date(t).toLocaleDateString('vi-VN')
}

export function JobsButton({ onOpenProject }: { onOpenProject(file: string): void }) {
  const jobs = useJobs((s) => s.jobs)
  const open = useJobs((s) => s.open)
  const setOpen = useJobs((s) => s.setOpen)
  const ref = useRef<HTMLDivElement>(null)
  const active = jobs.filter(isActive)
  const running = active.find((j) => j.status === 'running')
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open, setOpen])
  if (!jobs.length) return null
  return (
    <div className="no-drag jobs-wrap" ref={ref}>
      <button className={`btn sm ${active.length ? 'outline' : 'ghost'}`} title="Job Mẫu nhanh (cả lệnh từ Claude)" onClick={() => setOpen(!open)}>
        {running ? <Loader2 size={13} className="spin" /> : <ListVideo size={13} />} Job
        {running ? ` ${Math.round(running.progress * 100)}%` : active.length ? ` · ${active.length}` : ''}
      </button>
      {open && (
        <div className="jobs-pop">
          <div className="jobs-head">
            <b>Job Mẫu nhanh</b>
            <span className="hint" style={{ margin: 0 }}>
              {active.length ? `${active.length} đang chạy/chờ` : 'không có job đang chạy'}
            </span>
            <button className="icon-btn" style={{ marginLeft: 'auto' }} onClick={() => setOpen(false)}>
              <X size={13} />
            </button>
          </div>
          <div className="jobs-list">
            {jobs.map((j) => (
              <JobRow key={j.id} j={j} onOpenProject={onOpenProject} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function JobRow({ j, onOpenProject }: { j: JobState; onOpenProject(file: string): void }) {
  const done = j.variants.filter((v) => v.status === 'done').length
  const act = isActive(j)
  const capcut = useCapcut()
  const firstVideo = j.variants.find((v) => v.videoFile)?.videoFile
  return (
    <div className={`job-row ${j.status}`}>
      <div className="job-top">
        {j.job.origin === 'mcp' && (
          <span className="job-origin" title="Claude ra lệnh qua MCP">
            <Bot size={11} /> Claude
          </span>
        )}
        {j.job.origin === 'phone' && (
          <span className="job-origin" title="Gửi từ điện thoại">
            <Smartphone size={11} /> Điện thoại
          </span>
        )}
        <b title={j.job.sourceFolders.join('\n')}>{j.job.name}</b>
        <span className={`job-status ${j.status}`}>
          {j.status === 'done' ? <CheckCircle2 size={11} /> : j.status === 'error' ? <XCircle size={11} /> : null} {STATUS[j.status]}
        </span>
        <span className="hint" style={{ margin: '0 0 0 auto' }}>
          {done}/{j.variants.length} video · {ago(j.createdAt)}
        </span>
      </div>
      {act && (
        <div className="job-prog">
          <div style={{ width: `${Math.round(j.progress * 100)}%` }} />
        </div>
      )}
      {(act || j.status === 'error') && <div className="job-msg">{j.error && j.status === 'error' ? j.message : j.message}</div>}
      <div className="job-variants">
        {j.variants.map((v) => (
          <span key={v.index} className={`job-v ${v.status}`} title={[v.title ? `«${v.title}»` : '', v.music ? `Nhạc: ${v.music.title}${v.music.why ? ` — ${v.music.why}` : ''}` : '', ...(v.speech?.length ? [`Lời mẫu (${v.speech.length} đoạn): ${v.speech.map((x) => `«${x.text}»`).join(' · ')}`] : []), ...v.warnings, v.error ?? ''].filter(Boolean).join('\n') || undefined}>
            v{v.index}
            {v.title && <em className="job-v-title">{v.title}</em>}
            {v.durationSec ? ` · ${Math.round(v.durationSec)}s` : ''}
            {v.videoFile && (
              <button className="icon-btn" title="Mở thư mục chứa video" onClick={() => void api.render.reveal(v.videoFile!)}>
                <FolderOpen size={11} />
              </button>
            )}
            {v.thumbnailFile && (
              <button className="icon-btn" title={`Thumbnail: ${v.thumbnailFile}`} onClick={() => void api.render.reveal(v.thumbnailFile!)}>
                <ImageIcon size={11} />
              </button>
            )}
            {v.projectFile && (
              <button className="job-edit" title="Mở bản này trên timeline: sửa chính tả (nút «Sửa chữ»), chỉnh nhạc, cắt ghép… rồi Xuất lại" onClick={() => onOpenProject(v.projectFile!)}>
                <Clapperboard size={11} /> Mở timeline
              </button>
            )}
            {v.projectFile && (
              <button className="job-edit" disabled={!isDesktop || Boolean(capcut.busy)} title="Tạo dự án CapCut mới từ bản này: hình, chữ, giọng, nhạc nằm từng lớp để sửa tiếp" onClick={() => void capcut.run(`v${v.index}`, { file: v.projectFile! })}>
                <CapcutIcon busy={capcut.busy === `v${v.index}`} size={11} /> {v.capcut ? 'Tạo lại trong CapCut' : 'Mở trong CapCut'}
              </button>
            )}
          </span>
        ))}
      </div>
      {j.variants.some((v) => v.capcut) && <div className="job-tip">Đã có trong CapCut: {j.variants.flatMap((v) => (v.capcut ? [`«${v.capcut.name}»`] : [])).join(', ')}</div>}
      {(j.notes?.length ?? 0) > 0 && (
        <details className="cmd-facts">
          <summary>{j.notes!.length} lưu ý</summary>
          <ul className="hint">
            {j.notes!.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </details>
      )}
      {j.status === 'done' && j.variants.some((v) => v.projectFile && !v.capcut) && <div className="job-tip">Sai chính tả, nhạc to / nhỏ, muốn cắt thêm? Bấm «Mở timeline» ở từng bản → sửa → Xuất lại.</div>}
      {capcut.result && <CapcutResultNote r={capcut.result} />}
      <div className="job-actions">
        {act ? (
          <button className="btn sm ghost" onClick={() => void api.jobs.cancel(j.id).catch((e) => editor().notify(cleanError(e), 'error'))}>
            Huỷ
          </button>
        ) : (
          <>
            {firstVideo && (
              <button className="btn sm ghost" onClick={() => void api.render.reveal(firstVideo)}>
                <FolderOpen size={12} /> Mở thư mục
              </button>
            )}
            <button
              className="btn sm ghost"
              title="Xoá khỏi danh sách (video đã xuất vẫn giữ)"
              onClick={() =>
                void api.jobs.remove(j.id).then(
                  (ok) => ok && useJobs.getState().remove(j.id),
                  (e) => editor().notify(cleanError(e), 'error'),
                )
              }
            >
              <Trash2 size={12} />
            </button>
          </>
        )}
      </div>
    </div>
  )
}
