/**
 * (0.18) KHO MẪU: lướt những clip đang được nhiều người dùng, rê chuột là xem thử, ưng thì bấm «Học mẫu này». Từ đó đi đúng đường của một link
 * dán tay: app tải clip, xem, tự đặt tên rồi lưu vào «Mẫu đã học». TikTok không cho app đọc danh sách nên chỉ mở giúp trang tìm của họ.
 */
import { ExternalLink, LayoutGrid, Loader2, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { countText, GALLERY_SITES, GALLERY_THEMES, tagOf, type GalleryItem, type GallerySite } from '@shared/gallery'
import { api, cleanError } from '../../api'
import { Modal } from '../ui'
import { Picks, Seg } from './bits'

const TIKTOK = 'https://www.tiktok.com/search/video?q='
const TIKTOK_ADS = 'https://ads.tiktok.com/business/creativecenter/inspiration/topads/pc/vi?region=VN'
/** clip của YouTube không phát thẳng được: lật qua vài khung hình của nó */
const FLIP_MS = 650
/** mở lại thì vẫn ở chỗ đang xem dở */
const memo: { site: GallerySite; theme: string; words: string } = { site: 'capcut', theme: GALLERY_THEMES.capcut[0].id, words: '' }

function Clip({ x, busy, onLearn }: { x: GalleryItem; busy: boolean; onLearn(): void }) {
  const [on, setOn] = useState(false)
  const [n, setN] = useState(0)
  const frames = x.frames ?? []
  useEffect(() => {
    if (!on || x.video || frames.length < 2) return
    const t = setInterval(() => setN((k) => (k + 1) % frames.length), FLIP_MS)
    return () => (clearInterval(t), setN(0))
  }, [on])
  const about = [x.uses > 0 && `${countText(x.uses)} lượt ${x.site === 'capcut' ? 'dùng' : 'xem'}`, x.sec > 0 && `${Math.round(x.sec)}\u00a0giây`, x.clips > 0 && `${x.clips}\u00a0cảnh`].filter(Boolean).join(', ')
  return (
    <li onPointerEnter={() => setOn(true)} onPointerLeave={() => setOn(false)} onFocus={() => setOn(true)} onBlur={() => setOn(false)}>
      <div className="fr">
        {x.cover && <img src={x.cover} alt="" loading="lazy" />}
        {on && !x.video && frames.map((f, i) => <img key={f} src={f} alt="" style={{ opacity: i === n ? 1 : 0 }} onError={(e) => void (e.currentTarget.style.visibility = 'hidden')} />)}
        {on && x.video && <video src={x.video} poster={x.cover} muted loop autoPlay playsInline disablePictureInPicture />}
        <button type="button" className="round" title="Mở trang gốc" aria-label={`Mở trang gốc của ${x.title}`} onClick={() => window.open(x.link)}>
          <ExternalLink size={15} />
        </button>
        <button type="button" className="do" disabled={busy} onClick={onLearn}>
          {busy ? 'Đang học mẫu khác' : 'Học mẫu này'}
        </button>
      </div>
      <b title={x.title}>{x.title || 'Clip không tên'}</b>
      <span>{about}</span>
    </li>
  )
}

export function Gallery({ busy, onLearn, onClose }: { /** đang học một mẫu khác */ busy: boolean; onLearn(x: GalleryItem): void; onClose(): void }) {
  const [at, setAt] = useState({ ...memo })
  const [text, setText] = useState(memo.words)
  const [got, setGot] = useState<{ items: GalleryItem[] } | { error: string } | null>(null)
  const [again, setAgain] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const go = (to: Partial<typeof memo>): void => setAt((x) => ({ ...x, ...to }))
  useEffect(() => {
    Object.assign(memo, at)
    let alive = true
    setGot(null)
    list.current?.scrollTo({ top: 0 })
    void api.ai.gallery({ site: at.site, theme: at.theme, ...(at.words ? { words: at.words } : {}) }).then(
      (items) => alive && setGot({ items }),
      (e) => alive && setGot({ error: cleanError(e) }),
    )
    return () => {
      alive = false
    }
  }, [at, again])
  const find = (): void => {
    const words = text.trim()
    if (tagOf(words)) go({ site: 'youtube', words })
  }
  const themes = GALLERY_THEMES[at.site]
  const theme = themes.find((t) => t.id === at.theme) ?? themes[0]
  const items = got && 'items' in got ? got.items : []
  return (
    <Modal
      title="Kho mẫu"
      icon={<LayoutGrid size={19} />}
      className="gallery"
      width={1120}
      onClose={onClose}
      footer={
        <>
          <p>Học một mẫu mất 1 đến 2 phút, phí Claude khoảng 0,35 USD. Xong app tự đặt tên và lưu lại.</p>
          <button type="button" className="link" onClick={() => window.open(TIKTOK + encodeURIComponent(at.words || theme.name))}>
            Tìm trên TikTok <ExternalLink size={14} />
          </button>
          <button type="button" className="link" onClick={() => window.open(TIKTOK_ADS)}>
            Quảng cáo TikTok nổi bật <ExternalLink size={14} />
          </button>
        </>
      }
    >
      <div className="gallery-top">
        <Seg label="Lấy mẫu từ" value={at.site} options={GALLERY_SITES.map((s) => ({ value: s.id, label: s.name }))} onPick={(site) => (setText(''), go({ site, theme: GALLERY_THEMES[site][0].id, words: '' }))} />
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            find()
          }}
        >
          <Search size={17} aria-hidden />
          <input type="search" value={text} maxLength={60} aria-label="Tìm clip trên YouTube Shorts" placeholder="Tìm trên YouTube, vd máy sấy tóc" onChange={(e) => setText(e.target.value)} />
        </form>
      </div>
      <Picks label="Chủ đề" value={at.words ? null : theme.id} options={themes.map((t) => ({ value: t.id, label: t.name }))} onPick={(id) => (setText(''), go({ theme: id, words: '' }))} />
      {got && 'error' in got ? (
        <div className="gallery-none" role="alert">
          <p>{got.error}</p>
          <button type="button" className="soft" onClick={() => setAgain((n) => n + 1)}>
            Thử lại
          </button>
        </div>
      ) : got && !items.length ? (
        <div className="gallery-none" role="status">
          <p>{at.words ? `Không thấy clip nào cho «${at.words}». Thử từ ngắn hơn.` : 'Chủ đề này đang trống. Chọn chủ đề khác nhé.'}</p>
        </div>
      ) : (
        <ul ref={list} className="gallery-list" aria-busy={!got}>
          {got ? (
            items.map((x) => <Clip key={x.id} x={x} busy={busy} onLearn={() => onLearn(x)} />)
          ) : (
            <li className="wait" role="status">
              <Loader2 size={20} className="spin" /> Đang mở {at.site === 'capcut' ? 'trang mẫu CapCut' : 'YouTube Shorts'}
            </li>
          )}
        </ul>
      )}
    </Modal>
  )
}
