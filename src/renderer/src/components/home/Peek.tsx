/**
 * (0.18) XEM TRƯỚC MỘT CLIP: rê chuột vào ô nào thì clip đó phát ngay trong tấm kính nổi cạnh danh sách, kèm chỗ nào rung, chỗ nào máy lia đẹp.
 * Dùng chung cho source và cho kho mẫu.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { mediaUrl, type ClipSteady } from '@shared/ipc'
import { api } from '../../api'
import { usePicture } from '../../lib/media'

export interface PeekAt {
  path: string
  kind: 'video' | 'image'
  /** cả clip dài mấy giây, khi đã biết */
  len?: number
  /** phát từ giây này */
  sec?: number
  /** chỉ phát tới giây này rồi quay lại: xem đúng khúc app đã chọn */
  until?: number
  name: string
  note?: string
  /** clip mẫu: không đo chỗ rung, chỗ lia */
  plain?: boolean
  /** ô đang được trỏ vào */
  from: DOMRect
}

/** rê qua từng ô: ô đầu tiên đợi một chút cho khỏi nháy, đang xem rồi thì đổi clip ngay */
export function usePeek() {
  const [at, setAt] = useState<PeekAt | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const on = useRef(false)
  const show = useCallback((p: PeekAt): void => {
    clearTimeout(timer.current)
    timer.current = setTimeout(
      () => {
        on.current = true
        setAt(p)
      },
      on.current ? 40 : 180,
    )
  }, [])
  const hide = useCallback((): void => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      on.current = false
      setAt(null)
    }, 90)
  }, [])
  const drop = useCallback((): void => {
    clearTimeout(timer.current)
    on.current = false
    setAt(null)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])
  return { at, show, hide, drop }
}

const steadySeen = new Map<string, ClipSteady | null>()
/** chỗ rung, chỗ lia: chỉ đo khi dừng chuột đủ lâu, và nhớ lại */
function useSteady(path: string | undefined): ClipSteady | null {
  const [got, setGot] = useState<{ path: string; s: ClipSteady | null } | null>(null)
  useEffect(() => {
    if (!path) return
    const known = steadySeen.get(path)
    if (known !== undefined) return setGot({ path, s: known })
    let alive = true
    const t = setTimeout(() => {
      void api.jobs.steady(path).then(
        (s) => {
          steadySeen.set(path, s)
          if (alive) setGot({ path, s })
        },
        () => undefined,
      )
    }, 500)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [path])
  return got && got.path === path ? got.s : null
}

/** bản nhỏ đã xin cho những clip máy không phát thẳng được */
const copies = new Map<string, string>()

function Clip({ p, onSize }: { p: PeekAt; onSize(wide: boolean): void }) {
  const ref = useRef<HTMLVideoElement>(null)
  const dot = useRef<HTMLElement>(null)
  const poster = usePicture({ path: p.path, ...(p.sec !== undefined ? { sec: p.sec } : {}) }, p.kind === 'image' ? 640 : 320)
  const steady = useSteady(p.kind === 'video' && !p.plain ? p.path : undefined)
  const [dur, setDur] = useState(0)
  /** phát từ giây nào: mấy giây đầu thì phát luôn từ đầu */
  const start = p.sec && (p.sec > 3 || p.until !== undefined) ? p.sec : 0
  /** bản nhỏ, chỉ xin khi máy không phát thẳng được clip gốc; null = chưa có gì để phát, chỉ hiện ảnh */
  const [small, setSmall] = useState<string | null | undefined>(() => copies.get(`${p.path}|${start}`))
  /** bản nhỏ chỉ có vài giây kể từ `start`, nên giây 0 của nó là giây `start` của clip */
  const zero = small ? start : 0
  const full = p.len || steady?.dur || dur
  const src = p.kind === 'image' || small === null ? '' : mediaUrl(small ?? p.path)
  useEffect(() => {
    // vạch chạy theo video; dưới một khung hình mỗi lần vẽ nên không đi qua React
    let id = 0
    const tick = (): void => {
      const v = ref.current
      if (v && dot.current && full) dot.current.style.left = `${Math.min(100, ((zero + v.currentTime) / full) * 100)}%`
      if (v && p.until !== undefined && zero + v.currentTime >= p.until) v.currentTime = start - zero
      id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [zero, full])
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (!v.hasAttribute('src')) v.src = src
    // thôi xem thì buông file ngay, kẻo người dùng muốn xoá hay đổi tên clip lại bị báo đang mở
    return () => {
      v.pause()
      v.removeAttribute('src')
      v.load()
    }
  }, [src])
  const asking = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(asking.current), [])
  const failed = (): void => {
    setSmall(null)
    // bản nhỏ cũng hỏng thì thôi. Rê lướt qua thì đừng xin: mỗi bản nhỏ là một lần chạy FFmpeg
    if (small !== undefined) return
    asking.current = setTimeout(() => {
      void api.media.peek(p.path, start).then((x) => x && (copies.set(`${p.path}|${start}`, x), setSmall(x)), () => undefined)
    }, 500)
  }
  return (
    <>
      <div className="peek-pic">
        {poster && <img src={poster} alt="" onLoad={(e) => onSize(e.currentTarget.naturalWidth > e.currentTarget.naturalHeight)} />}
        {src && (
          <video
            ref={ref}
            key={src}
            src={src}
            muted
            loop
            autoPlay
            playsInline
            disablePictureInPicture
            onLoadedMetadata={(e) => {
              const v = e.currentTarget
              // máy không giải mã được hình thì vẫn mở được phần tiếng: coi như không phát được
              if (!v.videoWidth) return failed()
              onSize(v.videoWidth > v.videoHeight)
              setDur(zero + v.duration)
              if (start > zero) v.currentTime = start
            }}
            onError={failed}
          />
        )}
      </div>
      {p.kind === 'video' && (
        <div className="peek-bar" aria-hidden="true">
          {steady?.marks.map((m) => <span key={m.from} className={m.kind} style={{ left: `${(m.from / steady.dur) * 100}%`, width: `${((m.to - m.from) / steady.dur) * 100}%` }} />)}
          {p.until !== undefined && full > 0 && <em style={{ left: `${(start / full) * 100}%`, width: `${((p.until - start) / full) * 100}%` }} />}
          <i ref={dot} />
        </div>
      )}
      <p className="peek-say">
        <b>{p.name}</b>
        <span className={p.until === undefined && steady?.bad ? 'bad' : ''}>{p.until === undefined && steady ? steady.say : (p.note ?? '')}</span>
      </p>
    </>
  )
}

/** tấm kính xem trước: đứng cạnh danh sách, không che ô nào trong đó và không bắt chuột */
export function Peek({ at, beside }: { at: PeekAt | null; /** đứng cạnh phần tử này; null = đứng ngay cạnh ô đang trỏ */ beside: HTMLElement | null }) {
  const ref = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const id = at ? `${at.path}|${at.sec ?? ''}|${at.until ?? ''}` : ''
  useEffect(() => setWide(false), [id])
  useLayoutEffect(() => {
    if (!at || !ref.current) return setPos(null)
    const box = ref.current.getBoundingClientRect()
    const side = beside ? beside.getBoundingClientRect() : at.from
    const gap = 12
    // bên phải không đủ chỗ thì sang bên trái
    const left = side.right + gap + box.width <= innerWidth - 8 ? side.right + gap : Math.max(8, side.left - gap - box.width)
    const top = Math.min(Math.max(8, at.from.top + at.from.height / 2 - box.height / 2), innerHeight - box.height - 8)
    setPos({ left, top })
  }, [id, wide, beside])
  if (!at) return null
  return createPortal(
    <div ref={ref} className={`peek ${wide ? 'wide' : ''}`} style={pos ? pos : { left: 0, top: 0, visibility: 'hidden' }} role="status" aria-label={`Đang xem trước ${at.name}`}>
      <Clip key={id} p={at} onSize={setWide} />
    </div>,
    document.body,
  )
}
