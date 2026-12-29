/** (0.16) KHUNG VIDEO: hình lấy từ source thật, trên đó là tít vẽ đúng kiểu chữ sẽ dựng. (0.18) Lúc chạy, hình dâng dần lên như nước trong ly */
import { Check } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { CoverLook } from '@shared/command'
import { fontCssById } from '@shared/fonts'
import { usePicture } from '../../lib/media'
import type { Shot } from './shots'

export interface Cover extends CoverLook {
  text: string
}

/** cỡ chữ CapCut → phần trăm bề ngang khung (5,9 px mỗi cỡ trên khung 1080, xem main/capcut/draft.ts) */
const perWidth = (size: number): number => (size * 5.9 * 100) / 1080

function Title({ c }: { c: Cover }) {
  if (!c.text || c.look === 'none') return null
  if (c.look === 'sample' && c.sample) {
    const s = c.sample
    const css: CSSProperties = {
      top: `${((1 - s.y) / 2) * 100}%`,
      transform: 'translateY(-50%)',
      color: s.color,
      fontSize: `${Math.min(12, Math.max(6, perWidth(s.size)))}cqw`,
      textTransform: s.upper ? 'uppercase' : 'none',
      ...(s.css ? { fontFamily: fontCssById(s.css.id), fontWeight: s.css.weight } : {}),
      ...(s.stroke ? { WebkitTextStroke: `${Math.max(0.05, s.stroke.width * 0.6)}em ${s.stroke.color}`, paintOrder: 'stroke fill' } : {}),
    }
    return (
      <span className="fr-text" style={css}>
        {s.background ? <span style={{ background: s.background.color, borderRadius: `${s.background.radius * 4}cqw`, padding: '.5cqw 2.4cqw', boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone' }}>{c.text}</span> : c.text}
      </span>
    )
  }
  if (c.look !== 'box') return <span className="fr-text">{c.text}</span>
  const p = c.paint
  return (
    <span className="fr-box" style={{ '--fr-red': p.red, '--fr-ink': p.ink, '--fr-paper': p.paper } as CSSProperties}>
      {c.text}
      {c.kicker && <i>{c.kicker}</i>}
    </span>
  )
}

export function Frame({ cover, shot, part = 1, busy, done, on, label, onClick, art }: { cover: Cover; shot: Shot; /** đã xong bao nhiêu phần: 0 = che hết, 1 = thấy cả khung */ part?: number; busy?: boolean; done?: boolean; on?: boolean; /** bỏ trống = nút chứa khung này đã có tên */ label?: string; /** bỏ trống = chưa có gì để mở */ onClick?(): void; /** hình vẽ khi không có ảnh thật */ art?: ReactNode }) {
  const pic = usePicture(shot)
  const hide = `${Math.round((1 - part) * 100)}%`
  const inside = (
    <>
      {pic ? <img src={pic} alt="" /> : art}
      <Title c={cover} />
      <span className={busy ? 'fr-veil run' : 'fr-veil'} style={{ height: part > 0 ? hide : 'calc(100% + 8px)' }} />
      {busy && <span className="fr-line" style={{ top: hide }} />}
      {done && (
        <span className="fr-done">
          <Check size={17} strokeWidth={3.2} />
        </span>
      )}
    </>
  )
  return onClick ? (
    <button type="button" className={`fr ${on ? 'on' : ''}`} aria-label={label} aria-pressed={on} onClick={onClick}>
      {inside}
    </button>
  ) : (
    <div className="fr" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      {inside}
    </div>
  )
}

/** một ô hình trong tấm Source. (0.18) kéo tới gần mới xin ảnh: thư mục vài trăm clip thì khỏi trích hết một lượt */
export function Thumb({ shot }: { shot: Shot }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (near || !ref.current) return
    const eye = new IntersectionObserver((x) => x.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '300px' })
    eye.observe(ref.current)
    return () => eye.disconnect()
  }, [near])
  const pic = usePicture(near ? shot : null, 320)
  return (
    <span ref={ref} className="fr-thumb">
      {pic && <img src={pic} alt="" />}
    </span>
  )
}
