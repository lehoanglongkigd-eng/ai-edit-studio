/**
 * (0.17) TẤM 1, SOURCE: thả thư mục clip vào là thấy ngay hình trong đó.
 * (0.18) Kéo xem được hết source, rê chuột vào clip nào thì clip đó phát, dấu X để bỏ clip không muốn dùng.
 */
import { FileVideo2, FolderPlus, Loader2, Undo2, X } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { lengthText } from '@shared/templates/progress'
import { api } from '../../api'
import { SHEET, useGlass } from '../Glass'
import { Thumb } from './Frame'
import { Peek, usePeek, type PeekAt } from './Peek'
import { gather, keepFiles, spread, type Shot, type SourceFile } from './shots'
import { base, type Command } from './useCommand'

/** một phiên live chỉ có một file nhưng dài: lấy từng này lúc khác nhau cho dễ nhận ra */
const MOMENTS = 12

/** thứ vừa thả vào: thư mục thì lấy nguyên thư mục, file lẻ thì lấy thư mục chứa nó; cắt livestream thì lấy đúng file đó */
function foldersOf(e: DragEvent, live: boolean): string[] {
  const out: string[] = []
  for (const it of [...e.dataTransfer.items]) {
    const f = it.getAsFile()
    const path = f ? api.media.pathForFile(f) : ''
    if (path) out.push(live || it.webkitGetAsEntry()?.isDirectory ? path : path.replace(/[\\/][^\\/]+$/, ''))
  }
  return [...new Set(out)]
}

/** «55 video, 2 ảnh, dài 9 phút» */
function inside(files: SourceFile[]): string {
  const video = files.filter((f) => f.kind === 'video')
  const sec = video.reduce((a, f) => a + f.sec, 0)
  const image = files.length - video.length
  return [video.length && `${video.length} video`, image && `${image} ảnh`, sec >= 1 && `dài ${lengthText(sec)}`].filter(Boolean).join(', ')
}

const secText = (s: number): string => (s >= 60 ? lengthText(s) : `${s.toFixed(1).replace('.', ',')} giây`)

interface TileProps {
  file: SourceFile
  shot: Shot
  /** bấm Tab thì vào ô này: cả lưới chỉ dừng một lần, đi giữa các ô bằng phím mũi tên */
  tab: boolean
  show(p: PeekAt): void
  hide(): void
  /** bỏ trống = không bỏ được từng ô */
  onX?(file: SourceFile): void
  /** ô này đang nằm trong danh sách đã bỏ */
  back: boolean
}
/** một ô: hình của clip, rê chuột (hoặc đưa con trỏ bàn phím tới dấu X) thì phát thử. Source có khi cả nghìn clip nên ô nào không đổi thì khỏi vẽ lại */
const Tile = memo(function Tile({ file, shot, tab, show, hide, onX, back }: TileProps) {
  const ref = useRef<HTMLLIElement>(null)
  const name = base(file.path)
  const open = (): void => {
    if (!ref.current) return
    show({ path: file.path, kind: file.kind, len: file.sec, name, note: file.kind === 'video' ? secText(file.sec) : 'Ảnh', from: ref.current.getBoundingClientRect(), ...(shot?.sec !== undefined ? { sec: shot.sec } : {}) })
  }
  // con trỏ bàn phím sang ô đang khuất thì lưới cuộn trước đã, cuộn xong mới biết ô nằm đâu
  const reach = (): void => void requestAnimationFrame(() => ref.current?.contains(document.activeElement) && open())
  return (
    <li ref={ref} className={back ? 'out' : ''} onPointerEnter={open} onPointerLeave={hide} onFocus={reach} onBlur={hide}>
      <Thumb shot={shot} />
      {onX && (
        <button type="button" tabIndex={tab ? 0 : -1} aria-label={`${back ? 'Lấy lại' : 'Bỏ'} ${name}`} title={back ? 'Lấy lại clip này' : 'Bỏ clip này'} onClick={() => onX(file)}>
          {back ? <Undo2 size={13} strokeWidth={2.6} /> : <X size={13} strokeWidth={2.8} />}
        </button>
      )}
    </li>
  )
})

export function SourceSheet({ c, locked }: { c: Command; /** đang xem một lượt đã gửi */ locked?: boolean }) {
  const [over, setOver] = useState(false)
  /** đang xem lại những clip đã bỏ */
  const [out, setOut] = useState(false)
  const box = useRef<HTMLElement>(null)
  const grid = useRef<HTMLUListElement>(null)
  useGlass(box, SHEET)
  const peek = usePeek()
  const { folders, drop } = c.d
  const { files, gone } = useMemo(() => {
    const all = gather(folders, c.scans)
    const files = keepFiles(all, drop)
    const kept = new Set(files)
    return { files, gone: all.filter((f) => !kept.has(f)) }
  }, [folders, c.scans, drop])
  const reading = folders.some((f) => !c.scans[f])
  const errors = folders.flatMap((f) => (c.scans[f]?.error ? [`${base(f)}: ${c.scans[f]!.error}`] : []))
  const notes = folders.flatMap((f) => (c.scans[f]?.notes ?? []).map((x) => (folders.length > 1 ? `${base(f)}: ${x}` : x)))
  const need = !locked && c.ask?.at === 'folders' && (!folders.length || c.noClip)
  const live = c.d.mode === 'live' && c.to.kind !== 'news'
  const review = out && gone.length > 0 && !locked
  const tiles = useMemo<{ file: SourceFile; shot: Shot; part?: number }[]>(
    () =>
      files.length === 1 && files[0].kind === 'video' && files[0].sec > 60 && !review
        ? Array.from({ length: MOMENTS }, (_, i) => ({ file: files[0], shot: spread(files, i, MOMENTS), part: i }))
        : (review ? gone : files).map((f) => ({ file: f, shot: f.kind === 'image' ? { path: f.path } : { path: f.path, sec: Math.round(Math.min(1, f.sec / 2) * 10) / 10 } })),
    [files, gone, review],
  )
  /** ô nhận phím Tab */
  const [at, setAt] = useState(0)
  useEffect(() => {
    if (!gone.length) setOut(false)
  }, [gone.length])
  useEffect(() => peek.drop(), [review, folders])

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
          c.addFolders(foldersOf(e, live))
        },
      }
  const add = (): void => void (live ? c.addClips() : c.addFolder())
  const marks = (): HTMLElement[] => [...(grid.current?.querySelectorAll<HTMLElement>('li button') ?? [])]
  /** bỏ hay lấy lại xong thì con trỏ bàn phím sang ô kế bên, khỏi nhảy về đầu trang */
  const cross = (file: SourceFile): void => {
    const now = document.activeElement
    const i = now?.matches(':focus-visible') ? marks().indexOf(now as HTMLElement) : -1
    if (review) c.takeBack(file.path)
    else c.dropFile(file.path)
    peek.drop()
    if (i >= 0)
      requestAnimationFrame(() => {
        const left = marks()
        left[Math.min(i, left.length - 1)]?.focus()
      })
  }
  const crossNow = useRef(cross)
  crossNow.current = cross
  const onX = useCallback((file: SourceFile): void => crossNow.current(file), [])
  /** mũi tên đi giữa các ô, phím Delete bỏ clip đang đứng */
  const keys = (e: KeyboardEvent): void => {
    const all = marks()
    const i = all.indexOf(e.target as HTMLElement)
    if (i < 0 || !grid.current) return
    const row = getComputedStyle(grid.current).gridTemplateColumns.split(' ').length
    const to: Record<string, number> = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + row, ArrowUp: i - row, Home: 0, End: all.length - 1 }
    if (e.key === 'Delete' && !review) all[i].click()
    else if (e.key in to) all[to[e.key]]?.focus()
    else return
    e.preventDefault()
  }
  return (
    <section ref={box} className={`sheet source ${over ? 'over' : ''} ${need ? 'need' : ''}`} aria-labelledby="t-source" {...drag}>
      <header>
        <h2 id="t-source">Source</h2>
        {folders.length > 0 && <p>{review ? `Đã bỏ ${gone.length} clip` : reading && !files.length ? 'Đang đọc…' : inside(files)}</p>}
      </header>
      {!folders.length ? (
        <button type="button" className="drop" onClick={add}>
          {live ? <FileVideo2 size={40} strokeWidth={1.4} /> : <FolderPlus size={40} strokeWidth={1.4} />}
          <b>{live ? 'Thả video livestream vào đây' : 'Thả thư mục clip vào đây'}</b>
          <span>hoặc bấm để chọn</span>
        </button>
      ) : (
        <>
          {tiles.length ? (
            <ul
              ref={grid}
              className="tiles"
              aria-label={review ? 'Các clip đã bỏ' : 'Các clip trong source'}
              onScroll={peek.drop}
              onKeyDown={keys}
              onFocus={(e) => setAt(Math.max(0, marks().indexOf(e.target as HTMLElement)))}
            >
              {tiles.map((t, i) => (
                <Tile key={t.part ?? t.file.path} file={t.file} shot={t.shot} tab={i === Math.min(at, tiles.length - 1)} show={peek.show} hide={peek.hide} back={review} {...(locked || t.part !== undefined ? {} : { onX })} />
              ))}
            </ul>
          ) : (
            <p className="tiles-none">
              {reading ? (
                <>
                  <Loader2 size={18} className="spin" /> Đang đọc thư mục
                </>
              ) : gone.length ? (
                'Bạn đã bỏ hết clip.'
              ) : live ? (
                'Không có video nào ở đây.'
              ) : (
                'Thư mục này không có video hay ảnh nào.'
              )}
            </p>
          )}
          {!locked && gone.length > 0 && (
            <p className="gone">
              {review ? (
                <>
                  <button type="button" className="link" onClick={() => c.takeBack()}>
                    Lấy lại hết
                  </button>
                  <button type="button" className="link" onClick={() => setOut(false)}>
                    Xong
                  </button>
                </>
              ) : (
                <>
                  <span>Đã bỏ {gone.length} clip</span>
                  <button type="button" className="link" onClick={() => setOut(true)}>
                    Xem lại
                  </button>
                </>
              )}
            </p>
          )}
          {errors.map((e) => (
            <p key={e} className="bad">
              {e}
            </p>
          ))}
          {notes.map((x) => (
            <p key={x} className="mode-say">
              {x}
            </p>
          ))}
          <ul className="folders" aria-label="Thư mục source">
            {folders.map((f) => (
              <li key={f} title={f}>
                <span>{base(f)}</span>
                {!locked && (
                  <button type="button" aria-label={`Bỏ thư mục ${base(f)}`} title="Bỏ thư mục này" onClick={() => c.dropFolder(f)}>
                    <X size={14} strokeWidth={2.4} />
                  </button>
                )}
              </li>
            ))}
            {!locked && (
              <li className="add">
                <button type="button" onClick={add}>
                  {live ? <FileVideo2 size={16} /> : <FolderPlus size={16} />} {live ? 'Thêm video' : 'Thêm thư mục'}
                </button>
              </li>
            )}
          </ul>
        </>
      )}
      {need && (
        <p className="say-need" role="alert">
          {c.noClip ? 'Bạn đã bỏ hết clip. Lấy lại vài clip hoặc thêm thư mục khác.' : live ? 'Chọn video livestream trước đã.' : 'Chọn thư mục chứa clip của bạn trước đã.'}
        </p>
      )}
      <Peek at={peek.at} beside={box.current} />
    </section>
  )
}
