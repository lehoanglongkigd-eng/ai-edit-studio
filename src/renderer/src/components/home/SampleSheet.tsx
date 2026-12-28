/** (0.17) TẤM 2, MẪU: gửi một clip mẫu (link hoặc file), app học xong tự lưu thành mẫu và dùng luôn. Lần sau chỉ bấm chọn lại */
import { Check, Film, Trash2 } from 'lucide-react'
import { useState, type DragEvent, type ReactNode } from 'react'
import { styleLine, type CapcutStyle } from '@shared/capcut-style'
import { coverOf, emptyCommand, targetOf } from '@shared/command'
import { READY } from '@shared/templates/say'
import { api } from '../../api'
import { editor } from '../../store/editor'
import { Art } from './Art'
import { Frame } from './Frame'
import type { Command } from './useCommand'
import { CLIP_EXTS, useLearn } from './useLearn'

function Card({ c, id, name, say, style, art, locked }: { c: Command; id: string; name: string; say: string; style?: CapcutStyle; art?: ReactNode; locked?: boolean }) {
  const on = c.d.pick === id
  const to = targetOf(id, c.styles)
  const look = coverOf({ ...emptyCommand(), pick: id, topic: say }, to)
  return (
    <button type="button" className={`card ${on ? 'on' : ''} ${to.kind}`} aria-pressed={on} title={name} disabled={locked && !on} onClick={() => !locked && c.pick(id)}>
      <Frame cover={{ ...look, text: style?.cover ? '' : say }} shot={style?.cover ? { path: style.cover } : null} art={art} />
      {on && (
        <i>
          <Check size={15} strokeWidth={3.4} />
        </i>
      )}
      <span>{name}</span>
    </button>
  )
}

export function SampleSheet({ c, locked }: { c: Command; locked?: boolean }) {
  const [url, setUrl] = useState('')
  const [over, setOver] = useState(false)
  const [drop, setDrop] = useState<string | null>(null)
  const learn = useLearn((s) => {
    c.learned(s)
    setUrl('')
  })
  const link = url.trim()
  const good = learn.isLink(link)
  const go = (): void => void (good && void learn.fromLink(link))
  const mine = c.styles.find((s) => s.id === c.d.pick)
  const ready = READY.find((x) => x.id === c.d.pick)
  const drag = locked
    ? {}
    : {
        onDragOver: (e: DragEvent): void => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setOver(true)
        },
        onDragLeave: (e: DragEvent): void => void (e.currentTarget.contains(e.relatedTarget as Node) || setOver(false)),
        onDrop: (e: DragEvent): void => {
          e.preventDefault()
          setOver(false)
          const path = [...e.dataTransfer.files].map((f) => api.media.pathForFile(f)).find((p) => CLIP_EXTS.includes(p.split('.').pop()?.toLowerCase() ?? ''))
          if (path) void learn.fromFile(path)
          else editor().notify('Thả một file video (mp4, mov) làm clip mẫu.', 'error')
        },
      }

  return (
    <section className={`sheet sample ${over ? 'over' : ''}`} aria-labelledby="t-sample" {...drag}>
      <h2 id="t-sample">Mẫu</h2>
      {!locked && (
        <div className="learn">
          {learn.prog ? (
            <div className="learning" role="status">
              <b>{learn.prog.message}</b>
              <div className="bar">
                <span style={{ width: `${Math.max(3, Math.round(learn.prog.progress * 100))}%` }} />
              </div>
              <p>Mất khoảng 1 đến 2 phút. Bạn cứ soạn tiếp ở tấm bên phải.</p>
              <button type="button" className="link" onClick={learn.stop}>
                Dừng học
              </button>
            </div>
          ) : learn.install ? (
            <div className="learning" role="alert">
              <b>Lần đầu cần cài công cụ tải video</b>
              <p>Tên là yt-dlp, miễn phí, khoảng {learn.install.mb} MB. Cài xong app tải clip này và học luôn.</p>
              <div className="acts">
                <button type="button" className="do" onClick={() => void learn.fromLink(learn.install!.url, true)}>
                  Cài và tải
                </button>
                <button type="button" className="soft" onClick={learn.clear}>
                  Không
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="paste">
                <input value={url} aria-label="Link clip mẫu" placeholder="Dán link TikTok, YouTube" onChange={(e) => (setUrl(e.target.value), learn.clear())} onKeyDown={(e) => e.key === 'Enter' && go()} />
                <button type="button" className="do" disabled={!good} onClick={go}>
                  Học
                </button>
              </div>
              <button type="button" className="soft wide" onClick={() => void learn.pickFile()}>
                <Film size={17} /> Chọn hoặc thả clip mẫu
              </button>
              {link && !good && <p className="bad">App chỉ tải được link TikTok và YouTube. Clip chỗ khác thì tải về máy rồi thả vào đây.</p>}
              {learn.error && (
                <p className="bad" role="alert">
                  {learn.error}
                </p>
              )}
              {learn.done && (
                <p className="good" role="status">
                  <Check size={16} strokeWidth={3} /> Đã lưu mẫu «{learn.done.style.name}» và đang dùng. {learn.done.notes[0] ?? ''}
                </p>
              )}
            </>
          )}
        </div>
      )}
      <div className="cards" role="group" aria-label="Chọn mẫu">
        {c.styles.map((s) => (
          <Card key={s.id} c={c} id={s.id} name={s.name} say={s.name} style={s} locked={locked} />
        ))}
        {READY.map((x) => (
          <Card key={x.id} c={c} id={x.id} name={x.name} say={x.say} art={<Art id={x.id} />} locked={locked} />
        ))}
      </div>
      {mine ? (
        <div className="about">
          <p>{styleLine(mine)}</p>
          {!locked &&
            (drop === mine.id ? (
              <div className="acts">
                <button type="button" className="do" onClick={() => (setDrop(null), void c.dropStyle(mine))}>
                  Xoá mẫu này
                </button>
                <button type="button" className="soft" onClick={() => setDrop(null)}>
                  Giữ lại
                </button>
              </div>
            ) : (
              <button type="button" className="link" onClick={() => setDrop(mine.id)}>
                <Trash2 size={14} /> Xoá mẫu
              </button>
            ))}
        </div>
      ) : (
        ready && (
          <div className="about">
            <p>{ready.note}</p>
          </div>
        )
      )}
    </section>
  )
}
