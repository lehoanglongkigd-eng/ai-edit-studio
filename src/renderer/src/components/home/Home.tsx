/**
 * (0.17) MÀN CHÍNH, và cũng là màn duy nhất: Source + Mẫu = Video. Gắn source, gửi clip mẫu, bấm Dựng; dựng xong thì mở CapCut. Tấm Video
 * đổi thành tiến độ của lượt vừa gửi, hai tấm kia hiện đúng source và mẫu của lượt đó
 */
import { useEffect, useMemo } from 'react'
import { draftOfJob, emptyCommand } from '@shared/command'
import { api, cleanError } from '../../api'
import { editor } from '../../store/editor'
import { useJobs } from '../../store/jobs'
import { JobSheet } from './JobSheet'
import { SampleSheet } from './SampleSheet'
import { SourceSheet } from './SourceSheet'
import { useCommand, withDraft } from './useCommand'
import { VideoSheet } from './VideoSheet'
import './home.css'

export function Home({ platform }: { platform: string }) {
  const c = useCommand(platform)
  const jobs = useJobs((s) => s.jobs)
  const view = useJobs((s) => s.view)
  const show = useJobs((s) => s.show)
  const job = jobs.find((j) => j.id === view) ?? null
  const { styles, scanAlso } = c
  const old = useMemo(() => (job ? draftOfJob(job.job, styles) : null), [job?.id, styles])
  useEffect(() => scanAlso(job ? job.job.sourceFolders : []), [job?.id])
  // lệnh gửi từ Claude có thể dùng thứ màn này không có: vẫn hiện đúng source và mẫu của nó
  const seen = job ? withDraft(c, old ?? { ...emptyCommand(), folders: job.job.sourceFolders, pick: job.job.capcut?.style ?? job.job.template.id }) : c
  const again = async (): Promise<void> => {
    if (!job) return
    try {
      const s = await api.jobs.submit(job.job)
      useJobs.getState().upsert(s)
      show(s.id)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  return (
    <main className="sum">
      <SourceSheet c={seen} locked={Boolean(job)} />
      <span className="op" aria-hidden="true">
        +
      </span>
      <SampleSheet c={seen} locked={Boolean(job)} />
      <span className="op" aria-hidden="true">
        =
      </span>
      {job ? (
        <JobSheet
          job={job}
          cover={seen.cover}
          files={job.job.sourceFolders.flatMap((f) => c.scans[f]?.files ?? [])}
          onNew={() => show(null)}
          onAgain={again}
          {...(old
            ? {
                onEdit: () => {
                  c.reuse(job.job)
                  show(null)
                },
                onVoice: () => {
                  c.reuse(job.job, true)
                  show(null)
                },
              }
            : {})}
        />
      ) : (
        <VideoSheet c={c} />
      )}
    </main>
  )
}
