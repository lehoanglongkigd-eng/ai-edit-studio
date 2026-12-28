/** (0.17) TẤM 1, SOURCE: thả thư mục clip vào là thấy ngay hình trong đó */
import { FileVideo2, FolderPlus, Loader2, X } from 'lucide-react'
import { useState, type DragEvent } from 'react'
import { lengthText } from '@shared/templates/progress'
import { api } from '../../api'
import { Thumb } from './Frame'
import { spread } from './shots'
import { base, type Command, type Scan } from './useCommand'

const TILES = 12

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

/** «6 video, 2 ảnh»; cắt livestream thì thêm độ dài, vì nghe lâu hay mau là do nó */
function inside(s: Scan, live: boolean): string {
  const sec = s.files.reduce((a, f) => a + (f.kind === 'video' ? f.sec : 0), 0)
  const n = [s.video && `${s.video} video`, s.image && !live && `${s.image} ảnh`].filter(Boolean)
  if (live && s.video && sec >= 1) n.push(`dài ${lengthText(sec)}`)
  return n.join(', ') || (live ? 'Không có video' : 'Không có video hay ảnh')
}

export function SourceSheet({ c, locked }: { c: Command; /** đang xem một lượt đã gửi */ locked?: boolean }) {
  const [over, setOver] = useState(false)
  const { folders } = c.d
  const files = folders.flatMap((f) => c.scans[f]?.files ?? [])
  const reading = folders.some((f) => c.scans[f] === null || c.scans[f] === undefined)
  const need = c.ask?.at === 'folders' && !folders.length
  const live = c.d.mode === 'live' && c.to.kind !== 'news'
  // một phiên live chỉ có một file nhưng dài: lấy nhiều lúc khác nhau cho dễ nhận ra. Còn lại chỉ vẽ đủ hàng ba ô, khỏi hở góc
  const n = live && files.some((f) => f.kind === 'video') ? TILES : files.length < 3 ? files.length : Math.min(TILES, Math.floor(files.length / 3) * 3)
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
  return (
    <section className={`sheet source ${over ? 'over' : ''} ${need ? 'need' : ''}`} aria-labelledby="t-source" {...drag}>
      <h2 id="t-source">Source</h2>
      {!folders.length ? (
        <button type="button" className="drop" onClick={() => void (live ? c.addClips() : c.addFolder())}>
          {live ? <FileVideo2 size={40} strokeWidth={1.6} /> : <FolderPlus size={40} strokeWidth={1.6} />}
          <b>{live ? 'Thả video livestream vào đây' : 'Thả thư mục clip vào đây'}</b>
          <span>hoặc bấm để chọn</span>
        </button>
      ) : (
        <>
          <div className={`mosaic ${n === 1 || n === 2 ? 'few' : ''}`} role="img" aria-label={n ? `Hình trong source: ${files.length} file` : 'Đang đọc source'}>
            {n ? (
              Array.from({ length: n }, (_, i) => <Thumb key={i} shot={spread(files, i, n)} />)
            ) : reading ? (
              <p>
                <Loader2 size={18} className="spin" /> Đang đọc thư mục
              </p>
            ) : (
              <p>Thư mục này không có video hay ảnh nào.</p>
            )}
          </div>
          <ul className="folders">
            {folders.map((f) => {
              const s = c.scans[f]
              return (
                <li key={f} title={f}>
                  <div>
                    <b>{base(f)}</b>
                    <span className={s?.error ? 'bad' : ''}>{!s ? 'Đang đọc…' : (s.error ?? inside(s, live))}</span>
                  </div>
                  {!locked && (
                    <button type="button" className="x" aria-label={`Bỏ ${base(f)}`} title="Bỏ khỏi lệnh" onClick={() => c.set('folders', folders.filter((x) => x !== f))}>
                      <X size={16} />
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
          {!locked && (
            <button type="button" className="soft wide" onClick={() => void (live ? c.addClips() : c.addFolder())}>
              {live ? <FileVideo2 size={17} /> : <FolderPlus size={17} />} {live ? 'Thêm video' : 'Thêm thư mục'}
            </button>
          )}
        </>
      )}
      {need && (
        <p className="say-need" role="alert">
          {live ? 'Chọn video livestream trước đã.' : 'Chọn thư mục chứa clip của bạn trước đã.'}
        </p>
      )}
    </section>
  )
}
