/** (0.17) TẤM 3, VIDEO (đang dựng / đã xong): cùng chỗ với lúc soạn. Mỗi hàng là một video, hình dâng dần theo tiến độ; cần bạn thì nói rõ cần gì */
import { Check, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { CoverLook } from '@shared/command'
import { formOfJob, type JobState } from '@shared/templates/job'
import { jobHead, leftCount, needCopy, stepAt, stepNames, videoAt, videoLine, videoPart, videoTitle } from '@shared/templates/progress'
import { FORM_SAY, VOICE_SAY } from '@shared/templates/say'
import { api, cleanError } from '../../api'
import { editor } from '../../store/editor'
import { isActive } from '../../store/jobs'
import { SHEET, useGlass } from '../Glass'
import { Frame } from './Frame'
import { ScriptText } from './ScriptText'
import { jobShot, planFiles, scriptAt, type SourceFile } from './shots'

const say = (e: unknown): void => editor().notify(cleanError(e), 'error')
const openCapcut = (): void => void api.capcut.open().catch(say)

/** giờ hiện tại, tự nhích trong lúc đang dựng để «còn khoảng mấy phút» chạy theo */
function useNow(on: boolean): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 5000)
    return () => clearInterval(t)
  }, [on])
  return now
}

function Need({ job }: { job: JobState }) {
  const [sent, setSent] = useState(false)
  const need = job.need!
  // app bấm lại mà vẫn chưa được thì cho bấm tiếp
  useEffect(() => setSent(false), [need.kind, need.why])
  const x = needCopy(need)
  const again = async (): Promise<void> => {
    setSent(true)
    const ok = await api.jobs.retryVoice(job.id).catch((e) => (say(e), false))
    if (!ok) setSent(false)
  }
  return (
    <div className="need-box" role="alert">
      <h3>{x.title}</h3>
      <p>{x.body}</p>
      {x.steps.length > 0 && (
        <ol>
          {x.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      )}
      {need.kind !== 'hands' && (
        <div className="acts">
          {x.go && (
            <button type="button" className="do" disabled={sent} onClick={() => void again()}>
              {sent && <Loader2 size={16} className="spin" />} {x.go}
            </button>
          )}
          {need.kind === 'voice' && (
            <button type="button" className={x.go ? 'soft' : 'do'} onClick={openCapcut}>
              Mở CapCut, tôi tự bấm
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function JobSheet({ job, cover, files, onNew, onAgain, onEdit, onVoice }: { job: JobState; /** kiểu chữ của lệnh này */ cover: CoverLook; /** source đã quét, dùng khi app chưa kịp xem source */ files: SourceFile[]; /** soạn lượt khác */ onNew(): void; /** dựng lại đúng lệnh này */ onAgain(): Promise<void>; /** lấy lệnh ra sửa; bỏ trống = lệnh không lấy lại được */ onEdit?(): void; /** (0.17.1) lượt không có giọng: lấy lệnh ra cho có giọng đọc */ onVoice?(): void }) {
  const box = useRef<HTMLElement>(null)
  useGlass(box, SHEET)
  const [open, setOpen] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const act = isActive(job)
  const head = jobHead(job, useNow(act))
  const n = job.variants.length
  const form = formOfJob(job.job)
  const seen = planFiles(job)
  const pics = seen.length ? seen : files
  const at = stepAt(job)
  const done = job.status === 'done'
  const inCapcut = job.variants.some((x) => x.capcut)
  const file = job.variants.find((x) => x.videoFile)?.videoFile
  const covers = job.variants.filter((x) => x.thumbnailFile)
  const left = leftCount(job) > 0
  useEffect(() => setOpen(null), [job.id])
  const again = async (): Promise<void> => {
    setSending(true)
    await onAgain()
    setSending(false)
  }
  const resend = async (): Promise<void> => {
    setSending(true)
    await api.jobs.toCapcut(job.id).catch(say)
    setSending(false)
  }
  return (
    <section ref={box} className="sheet video job" aria-labelledby="t-video">
      <header>
        <div>
          <h2 id="t-video">{head.title}</h2>
          <p role={act ? 'status' : undefined}>{head.note}</p>
        </div>
      </header>
      <div className="body">
        {FORM_SAY[form].quiet && (
          <p className="quiet">
            {FORM_SAY[form].quiet}
            {!act && form === 'text' && onVoice && (
              <button type="button" className="link" onClick={onVoice}>
                {VOICE_SAY.again}
              </button>
            )}
          </p>
        )}
        {job.need && <Need job={job} />}
        {act && (
          <ol className="steps" aria-label="Các bước">
            {stepNames(job.job).map((name, i) => (
              <li key={name} className={i < at ? 'done' : i === at ? (job.need ? 'now need' : 'now') : ''} aria-current={i === at ? 'step' : undefined}>
                {i < at ? <Check size={15} strokeWidth={3.4} /> : <span />}
                {name}
              </li>
            ))}
          </ol>
        )}
        <ol className={`rows ${n === 1 ? 'single' : ''}`}>
          {job.variants.map((v, i) => {
            const state = videoAt(job, i)
            const pic = jobShot(job, i, pics)
            const known = videoTitle(job, i)
            const title = known || `Video ${i + 1}`
            const line = videoLine(job, i)
            const part = videoPart(job, i)
            const more = Boolean(scriptAt(job.plan, i) || v.speech?.length)
            const toggle = (): void => setOpen(open === i ? null : i)
            return (
              <li key={v.index} className={state}>
                <div className={n === 1 ? 'fw-big' : 'fw-row'}>
                  <Frame
                    cover={{ ...cover, text: pic.real ? '' : known || 'AI tự chọn', kicker: scriptAt(job.plan, i)?.kicker || cover.kicker }}
                    shot={pic.shot}
                    part={part}
                    busy={state === 'run'}
                    done={state === 'done'}
                    on={open === i}
                    label={`Video ${i + 1}: ${title}. ${line}`}
                    {...(more ? { onClick: toggle } : {})}
                  />
                </div>
                <div>
                  <div className="row-head">
                    <b>{title}</b>
                    {more && (
                      <button type="button" className="link" aria-expanded={open === i} onClick={toggle}>
                        {open === i ? 'Gấp lại' : form === 'text' ? 'Đọc chữ' : form === 'music' ? 'Xem cảnh' : 'Đọc lời'}
                      </button>
                    )}
                  </div>
                  <p className={state === 'voice' || state === 'left' || state === 'error' ? 'bad' : ''}>{line}</p>
                  {act && part > 0 && part < 1 && (
                    <div className="bar">
                      <span style={{ width: `${Math.round(part * 100)}%` }} />
                    </div>
                  )}
                  {v.music && <p>Nhạc: {v.music.title}</p>}
                  {v.capcut && <p>Dự án CapCut: {v.capcut.name}</p>}
                  {(v.error || v.warnings.length > 0) && !act && (
                    <ul className="look">
                      {[...(v.error ? [v.error] : []), ...v.warnings].map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  )}
                  {open === i && (
                    <div className="read">
                      <ScriptText plan={job.plan} at={i} form={form}>
                        {(v.speech?.length ?? 0) > 0 && (
                          <li>
                            <span>Lời lấy từ clip</span>
                            {v.speech!.map((x) => (
                              <p key={`${x.clip}${x.in}`}>«{x.text}»</p>
                            ))}
                          </li>
                        )}
                      </ScriptText>
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
        {(job.notes?.length ?? 0) > 0 && !act && (
          <div className="recheck">
            <h3>Xem lại trước khi đăng</h3>
            <ul>
              {job.notes!.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <footer>
        <p />
        {act ? (
          <button type="button" className="soft big" onClick={() => void api.jobs.cancel(job.id).catch(say)}>
            Huỷ
          </button>
        ) : (
          !done &&
          onEdit && (
            <button type="button" className="soft big" onClick={onEdit}>
              Sửa lệnh
            </button>
          )
        )}
        {done && !left && covers.length > 0 && (
          <button type="button" className="soft big" onClick={() => void api.render.reveal(covers[0].thumbnailFile!)}>
            Mở ảnh bìa
          </button>
        )}
        <button type="button" className="soft big" onClick={onNew}>
          {act ? 'Soạn lượt tiếp theo' : 'Làm video mới'}
        </button>
        {done ? (
          left ? (
            <button type="button" className="do big" disabled={sending} onClick={() => void resend()}>
              {sending && <Loader2 size={16} className="spin" />} Đưa lại sang CapCut
            </button>
          ) : inCapcut ? (
            <button type="button" className="do big" onClick={openCapcut}>
              Mở CapCut
            </button>
          ) : (
            file && (
              <button type="button" className="do big" onClick={() => void api.render.reveal(file)}>
                Mở thư mục video
              </button>
            )
          )
        ) : (
          !act && (
            <button type="button" className="do big" disabled={sending} onClick={() => void again()}>
              Dựng lại
            </button>
          )
        )}
      </footer>
    </section>
  )
}
