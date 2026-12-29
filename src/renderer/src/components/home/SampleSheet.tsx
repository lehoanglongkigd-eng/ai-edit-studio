/**
 * (0.17) TẤM 2, MẪU: gửi một clip mẫu (link hoặc file), app học xong tự đặt tên, tự lưu và dùng luôn. Lần sau chỉ bấm chọn lại.
 * (0.18) Chia ngăn: mẫu đã học, ba mẫu gốc, rồi mẫu có sẵn theo từng dạng video; muốn nữa thì mở «Kho mẫu» trên mạng.
 */
import { Check, Film, LayoutGrid, Pencil, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { fromVideo, styleLine, type CapcutStyle } from '@shared/capcut-style'
import { coverOf, emptyCommand, pickOf, targetOf } from '@shared/command'
import { VideoFormSchema, type VideoForm } from '@shared/templates/form'
import { PRESETS, presetOf } from '@shared/templates/presets'
import { READY, readyNote, SHELF, type CardArt } from '@shared/templates/say'
import { api } from '../../api'
import { editor } from '../../store/editor'
import { SHEET, useGlass } from '../Glass'
import { Art } from './Art'
import { Frame } from './Frame'
import { Gallery } from './Gallery'
import { Peek, usePeek } from './Peek'
import type { Command } from './useCommand'
import { CLIP_EXTS, useLearn } from './useLearn'

interface CardOf {
  id: string
  name: string
  /** câu vẽ trên hình đại diện */
  say: string
  /** mẫu này chỉ hợp một dạng video */
  form?: VideoForm
  /** hình vẽ của mẫu có sẵn */
  art?: CardArt
  /** mẫu đã học từ video: hình và clip thật */
  style?: CapcutStyle
}

function Card({ c, x, on, locked, peek }: { c: Command; x: CardOf; on: boolean; locked?: boolean; peek: ReturnType<typeof usePeek> }) {
  const ref = useRef<HTMLButtonElement>(null)
  const mode = x.form ?? 'voice'
  const to = targetOf(x.id, c.styles, mode)
  const look = coverOf({ ...emptyCommand(), pick: x.id, mode, topic: x.say }, to)
  const { cover, clip } = x.style ?? {}
  const show = (): void => {
    if (!ref.current || !(clip ?? cover)) return
    peek.show({ path: (clip ?? cover)!, kind: clip ? 'video' : 'image', plain: true, name: x.name, note: x.style?.from[0] ?? '', from: ref.current.getBoundingClientRect() })
  }
  return (
    <button ref={ref} type="button" className={`card ${on ? 'on' : ''}`} aria-pressed={on} title={x.name} disabled={locked && !on} onClick={() => !locked && c.pick(x.id)} onPointerEnter={show} onPointerLeave={peek.hide}>
      <Frame cover={{ ...look, text: cover ? '' : x.say }} shot={cover ? { path: cover } : null} art={x.art && <Art of={x.art} />} />
      {on && (
        <i>
          <Check size={14} strokeWidth={3.4} />
        </i>
      )}
      <span>{x.name}</span>
    </button>
  )
}

/** mẫu có sẵn, xếp theo ngăn */
const SHELVES: { name: string; cards: CardOf[] }[] = [
  { name: SHELF.base, cards: READY.map((x) => ({ id: x.id, name: x.name, say: x.say, art: x })) },
  ...VideoFormSchema.options.flatMap((form) => {
    const cards = PRESETS.filter((x) => x.form === form).map((x) => ({ id: x.id, name: x.name, say: x.say, form, art: x }))
    return cards.length && form !== 'live' ? [{ name: SHELF[form], cards }] : []
  }),
]

/** mẫu đang chọn là gì; mẫu đã học thì đổi tên, xoá được */
function About({ c, id, locked }: { c: Command; id: string; locked?: boolean }) {
  const [ask, setAsk] = useState<'name' | 'drop' | null>(null)
  const [name, setName] = useState('')
  const mine = c.styles.find((s) => s.id === id)
  const ready = presetOf(id)
  const base = READY.find((x) => x.id === id)
  useEffect(() => setAsk(null), [id])
  if (!mine)
    return (
      <div className="about">
        <b>{ready?.name ?? base?.name}</b>
        <p>{ready ? `${ready.note} ${styleLine(ready.style, false)}` : base && readyNote(base, c.d.mode)}</p>
      </div>
    )
  const save = (): void => {
    if (name.trim() && name.trim() !== mine.name) void c.renameStyle(mine, name)
    setAsk(null)
  }
  return (
    <div className="about">
      {ask === 'name' ? (
        <form
          className="paste"
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <input autoFocus value={name} maxLength={56} aria-label="Tên mẫu" onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setAsk(null)} />
          <button type="submit" className="do">
            Lưu tên
          </button>
        </form>
      ) : (
        <b>{mine.name}</b>
      )}
      <p>{styleLine(mine)}</p>
      {!locked && ask === 'drop' ? (
        <div className="acts">
          <button type="button" className="do" onClick={() => (setAsk(null), void c.dropStyle(mine))}>
            Xoá mẫu này
          </button>
          <button type="button" className="soft" onClick={() => setAsk(null)}>
            Giữ lại
          </button>
        </div>
      ) : (
        !locked &&
        ask === null && (
          <div className="acts">
            <button type="button" className="link" onClick={() => (setName(mine.name), setAsk('name'))}>
              <Pencil size={14} /> Đổi tên
            </button>
            <button type="button" className="link" onClick={() => setAsk('drop')}>
              <Trash2 size={14} /> Xoá mẫu
            </button>
          </div>
        )
      )}
    </div>
  )
}

export function SampleSheet({ c, locked }: { c: Command; locked?: boolean }) {
  const [url, setUrl] = useState('')
  const [over, setOver] = useState(false)
  const [shop, setShop] = useState(false)
  const box = useRef<HTMLElement>(null)
  useGlass(box, SHEET)
  const shelves = useRef<HTMLDivElement>(null)
  const peek = usePeek()
  const learn = useLearn((s) => {
    c.learned(s)
    setUrl('')
  })
  const link = url.trim()
  const good = learn.isLink(link)
  const go = (): void => void (good && void learn.fromLink(link))
  /** mẫu thật sự dùng: «Kiến thức» mà dựng chỉ nhạc thì là Beauty */
  const using = pickOf(c.d.pick, c.styles, c.d.mode)
  // mẫu đang chọn nằm khuất thì kéo tới; mẫu vừa học xong nằm ở đầu ngăn
  useEffect(() => {
    shelves.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [using, c.styles.length])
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
  const shelf = (name: string, cards: CardOf[]) => (
    <section key={name}>
      <h3>{name}</h3>
      <div className="cards" role="group" aria-label={`Chọn mẫu: ${name}`}>
        {cards.map((x) => (
          <Card key={x.id} c={c} x={x} on={x.id === using} locked={locked} peek={peek} />
        ))}
      </div>
    </section>
  )

  return (
    <section ref={box} className={`sheet sample ${over ? 'over' : ''}`} aria-labelledby="t-sample" {...drag}>
      <header>
        <h2 id="t-sample">Mẫu</h2>
        {!locked && (
          <button type="button" className="soft" onClick={() => setShop(true)}>
            <LayoutGrid size={16} /> Kho mẫu
          </button>
        )}
      </header>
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
                <input value={url} aria-label="Link clip mẫu" placeholder="Dán link clip mẫu" onChange={(e) => (setUrl(e.target.value), learn.clear())} onKeyDown={(e) => e.key === 'Enter' && go()} />
                {good ? (
                  <button type="button" className="do" onClick={go}>
                    Học
                  </button>
                ) : (
                  <button type="button" className="soft" title="Chọn clip mẫu trong máy, hoặc thả file vào tấm này" onClick={() => void learn.pickFile()}>
                    <Film size={16} /> Chọn clip
                  </button>
                )}
              </div>
              {link && !good && <p className="bad">App tải được link TikTok, YouTube và mẫu CapCut. Clip chỗ khác thì tải về máy rồi thả vào đây.</p>}
              {learn.error && (
                <p className="bad" role="alert">
                  {learn.error}
                </p>
              )}
              {learn.done && (
                <p className="good" role="status">
                  <Check size={16} strokeWidth={3} /> Đã lưu mẫu «{c.styles.find((s) => s.id === learn.done!.style.id)?.name ?? learn.done.style.name}» và đang dùng. {learn.done.notes[0] ?? ''}
                </p>
              )}
            </>
          )}
        </div>
      )}
      <div ref={shelves} className="shelves" onScroll={peek.drop}>
        {c.styles.length > 0 && shelf(SHELF.mine, c.styles.map((s) => ({ id: s.id, name: s.name, say: s.name, ...(s.form ? { form: s.form } : {}), art: READY.find((x) => x.id === s.kind), ...(fromVideo(s) || s.cover ? { style: s } : {}) })))}
        {SHELVES.map((x) => shelf(x.name, x.cards))}
      </div>
      <About c={c} id={using} locked={locked} />
      <Peek at={peek.at} beside={box.current} />
      {shop && (
        <Gallery
          busy={Boolean(learn.prog)}
          onClose={() => setShop(false)}
          onLearn={(x) => {
            setShop(false)
            setUrl(x.link)
            void learn.fromLink(x.link)
          }}
        />
      )}
    </section>
  )
}
