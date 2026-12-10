/**
 * (0.9.3) XEM TRƯỚC & THAY THẾ CLIP kiểu CapCut.
 *  - «Thay thế clip»: kéo media (bảng Media hoặc Finder) thả lên clip trên timeline, hoặc chuột phải → Thay thế clip…
 *    → xem trước file mới, dải khung hình, khung chọn dài đúng bằng clip (kéo để chọn đoạn), phát thử đoạn chọn,
 *    «Giữ hiệu ứng của clip gốc», Hủy / Thay thế clip. Vị trí & độ dài clip trên timeline không đổi.
 *  - «Xem trước»: bấm nút xem trên thẻ media → xem có tiếng, tua bằng dải khung hình, chèn vào timeline / thay clip đang chọn.
 */
import { Film, Pause, Play, Plus, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { create } from 'zustand'
import type { Asset, Clip } from '@shared/schema/project'
import { formatClock, formatSeconds } from '@shared/time'
import { mediaUrl } from '@shared/ipc'
import { assetFromProbe } from '@shared/timeline/factory'
import { clampSourceIn, findClip, insertMedia, replaceClipMedia } from '@shared/timeline/ops'
import { absPath, api, cleanError, isDesktop } from '../api'
import { usePreviewResolver } from '../lib/proxy'
import { editor, useEditor } from '../store/editor'
import { Modal } from './ui'

interface PopState {
  replace: { clipId: string; asset: Asset } | null
  preview: Asset | null
}
export const useMediaPop = create<PopState>(() => ({ replace: null, preview: null }))
export const openPreview = (asset: Asset): void => useMediaPop.setState({ preview: asset })

/** clip này thay được bằng media loại này không (hình ↔ video/ảnh, tiếng ↔ audio) */
export function canReplace(clip: Clip, kind: Asset['kind']): boolean {
  if (clip.type === 'video' || clip.type === 'image') return kind === 'video' || kind === 'image'
  if (clip.type === 'audio') return kind === 'audio'
  return false
}

/** mở hộp «Thay thế clip» (kiểm loại media trước) */
export function openReplace(clipId: string, asset: Asset): void {
  const s = editor()
  const ref = s.project ? findClip(s.project, clipId) : null
  if (!ref) return
  if (ref.track.locked) return s.notify('Track đang khoá — mở khoá rồi thay.', 'error')
  if (!canReplace(ref.clip, asset.kind))
    return s.notify(ref.clip.type === 'audio' ? 'Clip âm thanh chỉ thay được bằng file âm thanh.' : 'Clip hình chỉ thay được bằng video hoặc ảnh.', 'error')
  s.setPlaying(false)
  useMediaPop.setState({ replace: { clipId, asset } })
}

/** thay bằng file trên máy (đường dẫn) → đọc thông tin rồi mở hộp */
export async function openReplaceFromPath(clipId: string, path: string): Promise<void> {
  try {
    const [pr] = await api.media.probe([path])
    if (!pr) throw new Error('Không đọc được file')
    openReplace(clipId, assetFromProbe(pr.path, pr.kind, pr.meta))
  } catch (e) {
    editor().notify(cleanError(e), 'error')
  }
}

/** chuột phải → «Thay thế clip…»: chọn file rồi mở hộp */
export async function pickReplaceFile(clipId: string): Promise<void> {
  const files = await api.dialog.openFiles({ title: 'Chọn media thay thế', filters: [{ name: 'Media', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'jpg', 'jpeg', 'png', 'webp', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'] }] })
  if (files[0]) await openReplaceFromPath(clipId, files[0])
}

// ───────── dải khung hình ─────────

const stripCache = new Map<string, Promise<string | null>>()
function stripFrame(path: string, t: number): Promise<string | null> {
  const k = `${path}|${t.toFixed(2)}`
  let pr = stripCache.get(k)
  if (!pr) {
    pr = api.media.thumbnail(path, t).catch(() => null)
    stripCache.set(k, pr)
  }
  return pr
}

/** N khung hình đều nhau của file (ảnh: lặp lại 1 ảnh) */
function useStrip(path: string, kind: Asset['kind'], durUs: number, n: number): (string | null)[] {
  const [frames, setFrames] = useState<(string | null)[]>([])
  useEffect(() => {
    let alive = true
    if (!isDesktop || kind === 'audio') {
      setFrames([])
      return
    }
    if (kind === 'image') {
      const u = mediaUrl(path)
      setFrames(Array.from({ length: n }, () => u))
      return
    }
    const out: (string | null)[] = Array.from({ length: n }, () => null)
    setFrames([...out])
    const dur = durUs / 1e6
    Array.from({ length: n }, (_, i) => i).forEach((i) => {
      const t = Math.max(0, Math.min(dur - 0.05, ((i + 0.5) / n) * dur))
      void stripFrame(path, t).then((p) => {
        if (!alive || !p) return
        out[i] = mediaUrl(p)
        setFrames([...out])
      })
    })
    return () => {
      alive = false
    }
  }, [path, kind, durUs, n])
  return frames
}

/**
 * Trình xem + dải khung hình. `need` (µs) = có khung chọn dài đúng ngần ấy (kéo để chọn đoạn);
 * không có `need` = dải chỉ để tua.
 */
function RangePlayer({ asset, src, need, value, onChange, autoPlay }: { asset: Asset; src: string; need?: number; value: number; onChange?: (us: number) => void; autoPlay?: boolean }) {
  const file = useEditor((s) => s.file)
  const path = absPath(asset, file)
  const dur = asset.meta.duration ?? 0
  const isVideo = asset.kind === 'video'
  const isAudio = asset.kind === 'audio'
  const frames = useStrip(path, asset.kind, dur || 5e6, 12)
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [now, setNow] = useState(value)
  const [broken, setBroken] = useState(false)
  const win = need !== undefined && dur > 0 ? Math.min(dur, need) : 0
  const end = win ? value + win : dur

  // chạy đầu phát trên dải; hết đoạn chọn thì dừng và quay về đầu đoạn
  useEffect(() => {
    if (!playing) return
    let raf = 0
    const tick = (): void => {
      const el = media.current
      if (el) {
        const t = el.currentTime * 1e6
        setNow(t)
        if (win && t >= end - 20_000) {
          el.pause()
          el.currentTime = value / 1e6
          setNow(value)
          setPlaying(false)
          return
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, win, end, value])

  const seekTo = (us: number): void => {
    const el = media.current
    setNow(us)
    if (el) el.currentTime = us / 1e6
  }
  const toggle = (): void => {
    const el = media.current
    if (!el) return
    if (playing) {
      el.pause()
      setPlaying(false)
      return
    }
    if (win && (now < value || now >= end - 30_000)) seekTo(value)
    void el.play().then(
      () => setPlaying(true),
      () => setBroken(true),
    )
  }

  const usAt = (clientX: number): number => {
    const r = strip.current!.getBoundingClientRect()
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * dur
  }
  const onStripDown = (e: RPointerEvent<HTMLDivElement>): void => {
    if (!dur) return
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    media.current?.pause()
    setPlaying(false)
    if (!win || !onChange) {
      // chỉ tua
      seekTo(usAt(e.clientX))
      const move = (ev: PointerEvent): void => seekTo(usAt(ev.clientX))
      const up = (): void => {
        el.removeEventListener('pointermove', move)
        el.removeEventListener('pointerup', up)
      }
      el.addEventListener('pointermove', move)
      el.addEventListener('pointerup', up)
      return
    }
    // bấm trong khung → kéo khung; bấm ngoài → đưa tâm khung tới chỗ bấm rồi kéo tiếp
    const at = usAt(e.clientX)
    const inside = at >= value && at <= value + win
    let grab = inside ? at - value : win / 2
    const place = (x: number): void => {
      const next = clampSourceIn(usAt(x) - grab, dur, win)
      onChange(next)
      seekTo(next)
    }
    if (!inside) place(e.clientX)
    else grab = at - value
    const move = (ev: PointerEvent): void => place(ev.clientX)
    const up = (): void => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }

  useEffect(() => {
    // mở hộp: hiện khung đầu đoạn chọn
    const el = media.current
    if (!el) return
    const go = (): void => {
      el.currentTime = value / 1e6
      if (autoPlay) void el.play().then(() => setPlaying(true), () => undefined)
    }
    if (el.readyState >= 1) go()
    else el.addEventListener('loadedmetadata', go, { once: true })
    // chỉ lúc đổi file
  }, [src])

  const pctOf = (us: number): string => `${dur ? (us / dur) * 100 : 0}%`
  return (
    <div className="rp">
      <div className="rp-stage">
        {asset.kind === 'image' ? (
          <img src={src} alt="" />
        ) : isAudio ? (
          <div className="rp-audio">
            <Film size={30} style={{ opacity: 0.3 }} />
            <audio ref={media} src={src} preload="auto" onError={() => setBroken(true)} />
          </div>
        ) : (
          <video ref={media} src={src} preload="auto" playsInline poster={frames[0] ?? undefined} onError={() => setBroken(true)} onClick={toggle} />
        )}
        {broken && isVideo && <div className="rp-broken">Định dạng này không phát trực tiếp được — xem dải khung hình bên dưới (khi xuất video vẫn dùng bình thường).</div>}
      </div>
      {asset.kind !== 'image' && (
        <>
          <div className="rp-bar">
            <button className="btn sm" onClick={toggle} disabled={broken} title={win ? 'Phát đoạn đã chọn' : 'Phát / dừng'}>
              {playing ? <Pause size={13} /> : <Play size={13} />} {win ? 'Phát đoạn chọn' : playing ? 'Dừng' : 'Phát'}
            </button>
            <span className="timecode">
              {formatClock(now, 2)} / {formatClock(dur, 2)}
            </span>
            {win > 0 && (
              <span className="hint" style={{ margin: 0 }}>
                Đoạn chọn: {formatClock(value, 2)} → {formatClock(value + win, 2)} ({formatSeconds(win)})
              </span>
            )}
          </div>
          <div className={`rp-strip ${win ? 'has-win' : ''}`} ref={strip} onPointerDown={onStripDown}>
            {isAudio ? (
              <div className="rp-audio-bar" />
            ) : (
              frames.map((f, i) => <div key={i} className="rp-frame" style={f ? { backgroundImage: `url("${f}")` } : undefined} />)
            )}
            {win > 0 && (
              <>
                <div className="rp-dim" style={{ left: 0, width: pctOf(value) }} />
                <div className="rp-dim" style={{ left: pctOf(value + win), right: 0 }} />
                <div className="rp-win" style={{ left: pctOf(value), width: pctOf(win) }}>
                  <span>{formatSeconds(win)}</span>
                </div>
              </>
            )}
            <div className="rp-head" style={{ left: pctOf(now) }} />
          </div>
        </>
      )}
    </div>
  )
}

// ───────── hộp «Thay thế clip» ─────────

function ReplaceDialog({ clipId, asset }: { clipId: string; asset: Asset }) {
  const project = useEditor((s) => s.project)
  const resolve = usePreviewResolver()
  const ref = project ? findClip(project, clipId) : null
  const clip = ref?.clip
  const need = clip ? (clip.type === 'audio' ? clip.duration * clip.speed : clip.duration) : 0
  const dur = asset.meta.duration ?? 0
  // gợi ý điểm vào: giữ đúng điểm vào cũ nếu file mới đủ dài (thay bản quay khác cùng cảnh), không thì đầu file
  const [sourceIn, setSourceIn] = useState(() => {
    const old = clip && (clip.type === 'video' || clip.type === 'audio') ? clip.sourceIn : 0
    return asset.kind === 'image' ? 0 : clampSourceIn(old, dur, need)
  })
  const [keep, setKeep] = useState(true)
  const close = (): void => useMediaPop.setState({ replace: null })
  const src = useMemo(() => resolve(asset), [resolve, asset])
  if (!clip) return null
  const short = asset.kind !== 'image' && dur > 0 && dur < need
  const doReplace = (): void => {
    editor().apply('Thay thế clip', (d) => replaceClipMedia(d, clipId, asset, { sourceIn, keepEffects: keep }))
    editor().select([clipId])
    editor().notify(`Đã thay «${clip.name ?? 'clip'}» bằng «${asset.name}»`, 'success')
    close()
  }
  return (
    <Modal
      title="Thay thế"
      icon={<RefreshCw size={16} />}
      onClose={close}
      width={780}
      footer={
        <>
          {clip.type !== 'audio' && (
            <label className="check" style={{ marginRight: 'auto' }} title="Giữ vị trí / zoom, màu, chuyển cảnh, keyframe, chuyển động, âm lượng của clip đang có trên timeline">
              <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Giữ hiệu ứng của clip gốc
            </label>
          )}
          <button className="btn" onClick={close}>
            Hủy
          </button>
          <button className="btn primary" onClick={doReplace}>
            <RefreshCw size={13} /> Thay thế clip
          </button>
        </>
      }
    >
      <div className="rp-title">
        <b title={asset.path}>{asset.name}</b>
        <span className="hint" style={{ margin: 0 }}>
          → thay cho «{clip.name ?? 'clip'}» tại {formatClock(clip.start)} · dài {formatSeconds(clip.duration)} (giữ nguyên vị trí & độ dài trên timeline)
        </span>
      </div>
      <RangePlayer asset={asset} src={src} need={asset.kind === 'image' ? undefined : need} value={sourceIn} onChange={setSourceIn} />
      {asset.kind !== 'image' && <div className="hint">Kéo khung sáng trên dải khung hình để chọn đoạn dùng · bấm ra ngoài khung để nhảy tới đó.</div>}
      {short && <div className="callout warn">File mới ngắn hơn clip ({formatSeconds(dur)} &lt; {formatSeconds(need)}) — phần thiếu sẽ giữ khung cuối, clip được đánh dấu cần xem lại.</div>}
    </Modal>
  )
}

// ───────── hộp «Xem trước» media ─────────

function PreviewDialog({ asset }: { asset: Asset }) {
  const resolve = usePreviewResolver()
  const selection = useEditor((s) => s.selection)
  const project = useEditor((s) => s.project)
  const src = useMemo(() => resolve(asset), [resolve, asset])
  const close = (): void => useMediaPop.setState({ preview: null })
  const sel = selection.length === 1 && project ? findClip(project, selection[0]) : null
  const target = sel && canReplace(sel.clip, asset.kind) && !sel.track.locked ? sel.clip : null
  const m = asset.meta
  const info = [m.width && m.height ? `${m.width}×${m.height}` : '', m.duration ? formatSeconds(m.duration) : '', m.fps ? `${Math.round(m.fps)} fps` : ''].filter(Boolean).join(' · ')
  const insert = (): void => {
    const at = editor().playhead
    editor().apply('Thêm media', (d) => void insertMedia(d, asset, at))
    editor().notify(`Đã chèn «${asset.name}» tại ${formatClock(at)}`, 'success')
    close()
  }
  return (
    <Modal
      title={asset.name}
      icon={<Film size={16} />}
      onClose={close}
      width={780}
      footer={
        <>
          <span className="hint" style={{ margin: '0 auto 0 0' }}>
            {info}
          </span>
          {target && (
            <button
              className="btn"
              title={`Thay clip đang chọn «${target.name ?? ''}» bằng file này (chọn đoạn ở bước sau)`}
              onClick={() => {
                close()
                openReplace(target.id, asset)
              }}
            >
              <RefreshCw size={13} /> Thay clip đang chọn
            </button>
          )}
          <button className="btn primary" onClick={insert}>
            <Plus size={13} /> Chèn tại đầu phát
          </button>
        </>
      }
    >
      <RangePlayer asset={asset} src={src} value={0} autoPlay />
    </Modal>
  )
}

/** gắn một lần trong App */
export function MediaPopups() {
  const replace = useMediaPop((s) => s.replace)
  const preview = useMediaPop((s) => s.preview)
  const project = useEditor((s) => s.project)
  // đóng dự án → đóng hộp
  useEffect(() => {
    if (!project) useMediaPop.setState({ replace: null, preview: null })
  }, [project])
  if (!project) return null
  return (
    <>
      {replace && <ReplaceDialog key={`${replace.clipId}|${replace.asset.path}`} clipId={replace.clipId} asset={replace.asset} />}
      {preview && <PreviewDialog key={preview.id} asset={preview} />}
    </>
  )
}
