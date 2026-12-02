import {
  AlertTriangle,
  AudioLines,
  CheckCheck,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Magnet,
  Maximize2,
  Pause,
  Power,
  RefreshCw,
  Redo2,
  Scissors,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
  FolderSearch,
  Music2,
  Wand2,
  Loader2,
} from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as RPointerEvent, type ReactElement } from 'react'
import type { Asset, Clip, Track } from '@shared/schema/project'
import { TRACK_CLIP_TYPES } from '@shared/schema/project'
import { assetFromProbe } from '@shared/timeline/factory'
import { formatClock, frameUs } from '@shared/time'
import {
  clipEnd,
  deleteClips,
  findClip,
  insertMedia,
  moveClip,
  projectDuration,
  snapPoints,
  splitAtPlayhead,
  trimClip,
  updateTrack,
} from '@shared/timeline/ops'
import { retimeVoiceClip } from '@shared/timeline/reflow'
import { keyframeTimes } from '@shared/timeline/keyframes'
import { api, cleanError } from '../api'
import { beatSyncAction, deleteSelected, detachAudioOf, duplicateSelected, freezeFrame, markReviewed, redoSceneAction, relinkFromFolder, replaceFromFile, splitSelected, toggleEnabled } from '../lib/actions'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { useThumb, useWaveform } from '../lib/media'
import { editor, useEditor } from '../store/editor'
import { IconButton } from './ui'

const HEAD_W = 150
const RULER_H = 26
const SCENE_H = 24
export const ASSET_DRAG_TYPE = 'application/x-aies-asset'

const trackHeight = (t: Track): number =>
  t.role === 'main' ? 62 : t.type === 'video' ? 50 : t.type === 'audio' ? (t.role === 'voice' ? 46 : 40) : t.type === 'text' ? 32 : 28

/** Thứ tự hiển thị kiểu CapCut: lớp trên cùng ở trên, video chính ở giữa, audio ở dưới */
function displayOrder(tracks: Track[]): Track[] {
  const visual = tracks.filter((t) => t.type !== 'audio').reverse()
  const audio = tracks.filter((t) => t.type === 'audio')
  return [...visual, ...audio]
}

function clipClass(track: Track, clip: Clip): string {
  if (clip.type === 'text') return clip.kind === 'subtitle' ? 'text' : 'title'
  if (clip.type === 'effect') return 'effect'
  if (clip.type === 'audio') return track.role === 'voice' ? 'voice' : track.role === 'music' ? 'music' : 'sfx'
  return track.role === 'main' ? 'video' : 'overlay'
}

interface DragState {
  kind: 'move' | 'trim-l' | 'trim-r'
  clipId: string
  trackId: string
  startX: number
  origStart: number
  origDur: number
  deltaUs: number
  targetTrackId: string
  snapAt: number | null
  moved: boolean
}

function Waveform({ asset, file, clip, width }: { asset: Asset | undefined; file: string | null; clip: Clip; width: number }) {
  const peaks = useWaveform(asset, file)
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    if (!cv || !peaks || (clip.type !== 'audio' && clip.type !== 'video')) return
    const w = Math.max(1, Math.min(4000, Math.round(width)))
    const h = cv.clientHeight || 30
    cv.width = w
    cv.height = h
    const ctx = cv.getContext('2d')!
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = 'rgba(255,255,255,0.55)'
    const from = (clip.sourceIn / 1e6) * 25
    const span = ((clip.duration * clip.speed) / 1e6) * 25
    for (let x = 0; x < w; x += 2) {
      const i = Math.floor(from + (x / w) * span)
      const v = peaks[i] ?? 0
      const bh = Math.max(1, v * h * 0.95)
      ctx.fillRect(x, (h - bh) / 2, 1.4, bh)
    }
  }, [peaks, clip, width])
  return <canvas ref={ref} className="wave" />
}

const ClipView = memo(function ClipView(props: {
  clip: Clip
  track: Track
  zoom: number
  selected: boolean
  asset: Asset | undefined
  file: string | null
  drag: DragState | null
  offline: boolean
  onPointerDown: (e: RPointerEvent, clip: Clip, track: Track, kind: DragState['kind']) => void
  onMenu: (e: React.MouseEvent, clip: Clip) => void
}) {
  const { clip, track, zoom, selected, asset, file, drag, offline } = props
  const thumb = useThumb(clip.type === 'video' || clip.type === 'image' ? asset : undefined, file)
  let start = clip.start
  let dur = clip.duration
  let shift = 0
  if (drag && drag.clipId === clip.id && drag.moved) {
    if (drag.kind === 'move') shift = (drag.deltaUs / 1e6) * zoom
    if (drag.kind === 'trim-l') {
      start = Math.min(clip.start + drag.deltaUs, clipEnd(clip) - 1)
      dur = clipEnd(clip) - start
    }
    if (drag.kind === 'trim-r') dur = Math.max(1, clip.duration + drag.deltaUs)
  }
  const left = (start / 1e6) * zoom
  const width = Math.max(3, (dur / 1e6) * zoom)
  const label =
    clip.type === 'text' ? clip.text.replace(/\n/g, ' ') : clip.type === 'effect' ? clip.name ?? clip.effect : clip.name ?? asset?.name ?? clip.type
  const cls = ['clip', clipClass(track, clip), selected ? 'selected' : '', clip.ai?.needsReview ? 'review' : '', clip.enabled ? '' : 'disabled', offline ? 'offline' : ''].join(' ')
  const kfTimes = selected ? keyframeTimes(clip) : []
  const volKf = (clip.type === 'audio' || clip.type === 'video') && clip.keyframes?.volume?.length ? clip.keyframes.volume : null
  const trType = clip.type === 'video' || clip.type === 'image' ? clip.transitionIn?.type : undefined
  const hasTr = Boolean(trType && trType !== 'none')
  return (
    <div
      className={cls}
      style={{ left, width, transform: shift ? `translateX(${shift}px)` : undefined, opacity: drag?.clipId === clip.id && drag.moved && drag.kind === 'move' ? 0.85 : undefined }}
      onPointerDown={(e) => props.onPointerDown(e, clip, track, 'move')}
      onContextMenu={(e) => props.onMenu(e, clip)}
      title={`${label}\n${formatClock(clip.start)} → ${formatClock(clipEnd(clip))}${clip.ai?.reason ? `\nAI: ${clip.ai.reason}` : ''}`}
    >
      {thumb && <div className="thumbs" style={{ backgroundImage: `url("${thumb}")` }} />}
      {(clip.type === 'audio' || (clip.type === 'video' && track.role === 'main' && !clip.muted && asset?.meta.hasAudio)) && width > 24 && (
        <Waveform asset={asset} file={file} clip={clip} width={width} />
      )}
      <div className="label">
        {clip.ai?.generated && <Sparkles size={10} color="#d8b4fe" />}
        {clip.ai?.needsReview && <AlertTriangle size={10} color="#fbbf24" />}
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
      </div>
      {hasTr && <div className="tr-mark" title={`Chuyển cảnh: ${trType}`} />}
      {offline && <div className="offline-tag">Thiếu media</div>}
      {volKf && (
        <svg className="vol-curve" viewBox={`0 0 ${Math.max(1, (dur / 1e6) * zoom)} 100`} preserveAspectRatio="none">
          <polyline
            points={[{ t: 0, v: volKf[0].v }, ...volKf, { t: clip.duration, v: volKf[volKf.length - 1].v }]
              .map((k) => `${((k.t / 1e6) * zoom).toFixed(1)},${(100 - Math.min(2, k.v) * 50).toFixed(1)}`)
              .join(' ')}
          />
        </svg>
      )}
      {kfTimes.map((kt) => (
        <div key={kt} className="kf-dot" style={{ left: (kt / 1e6) * zoom }} title={`Keyframe ${formatClock(kt)}`} />
      ))}
      <div className="handle l" onPointerDown={(e) => props.onPointerDown(e, clip, track, 'trim-l')} />
      <div className="handle r" onPointerDown={(e) => props.onPointerDown(e, clip, track, 'trim-r')} />
    </div>
  )
})

function Ruler({ zoom, width, onSeek }: { zoom: number; width: number; onSeek: (us: number) => void }) {
  const markers = useEditor((s) => s.project?.markers ?? [])
  const beats = useEditor((s) => s.beats)
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
  const step = steps.find((s) => s * zoom >= 72) ?? 600
  const minor = step / 5
  const ticks: ReactElement[] = []
  const count = Math.ceil(width / zoom / minor)
  for (let i = 0; i <= Math.min(count, 6000); i++) {
    const tSec = i * minor
    const major = i % 5 === 0
    const x = tSec * zoom
    ticks.push(<div key={i} className="tl-tick" style={{ left: x, height: major ? 10 : 5 }} />)
    if (major) {
      ticks.push(
        <div key={`l${i}`} className="tl-tick-label" style={{ left: x }}>
          {formatClock(tSec * 1e6, step < 1 ? 1 : 0)}
        </div>,
      )
    }
  }
  const seekFrom = (e: RPointerEvent<HTMLDivElement>): void => {
    const r = e.currentTarget.getBoundingClientRect()
    onSeek(((e.clientX - r.left) / zoom) * 1e6)
  }
  return (
    <div
      className="tl-ruler"
      style={{ width }}
      onPointerDown={(e) => {
        editor().setPlaying(false)
        seekFrom(e)
        const el = e.currentTarget
        el.setPointerCapture(e.pointerId)
        const move = (ev: PointerEvent): void => {
          const r = el.getBoundingClientRect()
          onSeek(((ev.clientX - r.left) / zoom) * 1e6)
        }
        const up = (): void => {
          el.removeEventListener('pointermove', move)
          el.removeEventListener('pointerup', up)
        }
        el.addEventListener('pointermove', move)
        el.addEventListener('pointerup', up)
      }}
    >
      {ticks}
      {beats.map((b) => (
        <div key={`b${b}`} className="tl-beat" style={{ left: (b / 1e6) * zoom }} />
      ))}
      {markers.map((m) => (
        <div
          key={m.id}
          className="tl-marker"
          style={{ left: (m.time / 1e6) * zoom, background: m.color ?? undefined }}
          title={m.label}
          onPointerDown={(e) => {
            e.stopPropagation()
            onSeek(m.time)
          }}
        />
      ))}
    </div>
  )
}

function PlayheadLine({ zoom, scrollRef }: { zoom: number; scrollRef: React.RefObject<HTMLDivElement | null> }) {
  const t = useEditor((s) => s.playhead)
  const playing = useEditor((s) => s.playing)
  const x = HEAD_W + (t / 1e6) * zoom
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !playing) return
    if (x > el.scrollLeft + el.clientWidth - 60) el.scrollLeft = x - HEAD_W - 80
  }, [x, playing, scrollRef])
  return <div className="playhead" style={{ left: x }} />
}

export function Timeline() {
  const project = useEditor((s) => s.project)!
  const file = useEditor((s) => s.file)
  const zoom = useEditor((s) => s.zoom)
  const selection = useEditor((s) => s.selection)
  const magnet = useEditor((s) => s.magnet)
  const snapping = useEditor((s) => s.snapping)
  const canUndo = useEditor((s) => s.past.length > 0)
  const canRedo = useEditor((s) => s.future.length > 0)
  const apply = useEditor((s) => s.apply)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const [dropHint, setDropHint] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number; clip: Clip } | null>(null)
  const [sceneMenu, setSceneMenu] = useState<{ x: number; y: number; sceneId: string } | null>(null)
  const busy = useEditor((s) => s.busy)
  const hasMusic = useMemo(() => project.tracks.some((t) => t.role === 'music' && t.clips.length > 0), [project.tracks])
  const missing = useEditor((s) => s.missing)
  const missingSet = useMemo(() => new Set(missing), [missing])
  const [viewW, setViewW] = useState(1200)
  const total = projectDuration(project)
  const contentW = Math.max((total / 1e6 + 20) * zoom, viewW - HEAD_W)
  const ordered = useMemo(() => displayOrder(project.tracks), [project.tracks])
  const assets = useMemo(() => new Map(project.assets.map((a) => [a.id, a])), [project.assets])
  const selSet = useMemo(() => new Set(selection), [selection])
  const reviewCount = useMemo(() => project.tracks.reduce((a, t) => a + t.clips.filter((c) => c.ai?.needsReview).length, 0), [project.tracks])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setViewW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const seek = (us: number): void => editor().setPlayhead(us)

  // ---- Kéo / cắt clip ----
  const onClipPointerDown = (e: RPointerEvent, clip: Clip, track: Track, kind: DragState['kind']): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    const s = editor()
    if (e.shiftKey || e.metaKey || e.ctrlKey) s.select([clip.id], true)
    else if (!s.selection.includes(clip.id)) s.select([clip.id])
    if (track.locked) return
    const d: DragState = { kind, clipId: clip.id, trackId: track.id, startX: e.clientX, origStart: clip.start, origDur: clip.duration, deltaUs: 0, targetTrackId: track.id, snapAt: null, moved: false }
    dragRef.current = d
    setDrag(d)
  }

  useEffect(() => {
    if (!drag) return
    const p = editor().project!
    const pts = snapPoints(p, new Set([drag.clipId]), [editor().playhead])
    const thr = (8 / zoom) * 1e6
    const snap = (t: number): { t: number; hit: number | null } => {
      if (!editor().snapping) return { t, hit: null }
      let best: number | null = null
      for (const q of pts) if (Math.abs(q - t) < thr && (best === null || Math.abs(q - t) < Math.abs(best - t))) best = q
      return best === null ? { t, hit: null } : { t: best, hit: best }
    }
    const move = (ev: PointerEvent): void => {
      const cur = dragRef.current
      if (!cur) return
      const dxPx = ev.clientX - cur.startX
      let delta = (dxPx / zoom) * 1e6
      let snapAt: number | null = null
      if (cur.kind === 'move') {
        const ns = Math.max(0, cur.origStart + delta)
        const a = snap(ns)
        const b = snap(ns + cur.origDur)
        if (a.hit !== null) {
          delta = a.t - cur.origStart
          snapAt = a.hit
        } else if (b.hit !== null) {
          delta = b.t - cur.origDur - cur.origStart
          snapAt = b.hit
        } else delta = ns - cur.origStart
      } else if (cur.kind === 'trim-l') {
        const r = snap(cur.origStart + delta)
        delta = r.t - cur.origStart
        snapAt = r.hit
      } else {
        const r = snap(cur.origStart + cur.origDur + delta)
        delta = r.t - cur.origStart - cur.origDur
        snapAt = r.hit
      }
      let targetTrackId = cur.targetTrackId
      if (cur.kind === 'move') {
        const el = document.elementsFromPoint(ev.clientX, ev.clientY).find((x) => (x as HTMLElement).dataset?.trackId) as HTMLElement | undefined
        const tid = el?.dataset.trackId
        const clip = findClip(p, cur.clipId)?.clip
        const tt = p.tracks.find((t) => t.id === tid)
        if (tt && clip && TRACK_CLIP_TYPES[tt.type].includes(clip.type)) targetTrackId = tt.id
      }
      const next = { ...cur, deltaUs: delta, snapAt, targetTrackId, moved: cur.moved || Math.abs(dxPx) > 2 || targetTrackId !== cur.trackId }
      dragRef.current = next
      setDrag(next)
    }
    const up = (): void => {
      const cur = dragRef.current
      dragRef.current = null
      setDrag(null)
      if (!cur || !cur.moved) return
      const s = editor()
      const ref = findClip(s.project!, cur.clipId)
      if (!ref) return
      if (cur.kind === 'move') {
        s.apply('Di chuyển clip', (d) => moveClip(d, cur.clipId, cur.origStart + cur.deltaUs, cur.targetTrackId, { magnet: s.magnet }))
      } else {
        const c = ref.clip
        const isVoice = c.type === 'audio' && ref.track.role === 'voice' && c.voice?.autoReflow
        if (isVoice && c.type === 'audio') {
          // sửa voice → tự căn nhịp các phần liên quan
          s.apply('Chỉnh voice & căn nhịp', (d) => {
            if (cur.kind === 'trim-r') {
              const assetDur = d.assets.find((a) => a.id === c.assetId)?.meta.duration ?? Infinity
              const maxDur = (assetDur - c.sourceIn) / c.speed
              retimeVoiceClip(d, c.id, { duration: Math.max(frameUs(d.settings.fps), Math.min(maxDur, c.duration + cur.deltaUs)) }, { reflow: true })
            } else {
              const delta = Math.max(-c.sourceIn / c.speed, Math.min(c.duration - frameUs(d.settings.fps), cur.deltaUs))
              retimeVoiceClip(d, c.id, { sourceIn: c.sourceIn + delta * c.speed, duration: c.duration - delta }, { reflow: true })
            }
          })
        } else {
          const edge = cur.kind === 'trim-l' ? 'start' : 'end'
          const time = cur.kind === 'trim-l' ? cur.origStart + cur.deltaUs : cur.origStart + cur.origDur + cur.deltaUs
          s.apply('Cắt clip', (d) => trimClip(d, cur.clipId, edge, time, { magnet: s.magnet }))
        }
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up, { once: true })
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    // chỉ gắn listener khi bắt đầu kéo
  }, [drag?.clipId, drag?.kind, zoom])

  // ---- Thả media từ thư viện / từ hệ điều hành ----
  const timeAt = (clientX: number): number => {
    const el = scrollRef.current!
    const r = el.getBoundingClientRect()
    return Math.max(0, ((clientX - r.left + el.scrollLeft - HEAD_W) / zoom) * 1e6)
  }
  const onDrop = async (e: DragEvent, trackId?: string): Promise<void> => {
    e.preventDefault()
    e.stopPropagation()
    setDropHint(false)
    const at = timeAt(e.clientX)
    const assetId = e.dataTransfer.getData(ASSET_DRAG_TYPE)
    if (assetId) {
      const a = editor().project?.assets.find((x) => x.id === assetId)
      if (a) apply('Thêm media', (d) => void insertMedia(d, a, at, trackId))
      return
    }
    const files = [...e.dataTransfer.files].map((f) => api.media.pathForFile(f)).filter(Boolean)
    if (!files.length) return
    try {
      const probed = await api.media.probe(files)
      let t = at
      apply('Thêm media', (d) => {
        for (const pr of probed) {
          const c = insertMedia(d, assetFromProbe(pr.path, pr.kind, pr.meta), t, trackId)
          t = clipEnd(c)
        }
      })
    } catch (err) {
      editor().notify(cleanError(err), 'error')
    }
  }

  const openMenu = (e: React.MouseEvent, clip: Clip): void => {
    e.preventDefault()
    e.stopPropagation()
    if (!editor().selection.includes(clip.id)) editor().select([clip.id])
    setMenu({ x: e.clientX, y: e.clientY, clip })
  }
  const menuItems = (clip: Clip): MenuItem[] => {
    const s = editor()
    const ids = s.selection.includes(clip.id) ? s.selection : [clip.id]
    const inside = s.playhead > clip.start && s.playhead < clipEnd(clip)
    const items: MenuItem[] = [
      { label: 'Tách tại đầu phát', icon: <Scissors size={13} />, shortcut: '⌘B', disabled: !inside, onClick: splitSelected },
      { label: 'Nhân bản', icon: <Copy size={13} />, shortcut: '⌘D', onClick: () => duplicateSelected(ids) },
    ]
    if (clip.type === 'video') {
      items.push({ label: 'Tách âm thanh ra track riêng', icon: <AudioLines size={13} />, onClick: () => detachAudioOf(clip.id) })
      items.push({ label: 'Đóng băng khung (3 giây)', icon: <Pause size={13} />, disabled: !inside, onClick: () => void freezeFrame(clip.id) })
    }
    if (clip.type === 'video' || clip.type === 'image' || clip.type === 'audio') {
      items.push({ label: 'Thay media…', icon: <RefreshCw size={13} />, onClick: () => void replaceFromFile(clip.id) })
    }
    items.push({ label: clip.enabled ? 'Tắt clip (ẩn/tắt tiếng)' : 'Bật clip', icon: <Power size={13} />, onClick: () => toggleEnabled(ids) })
    if (clip.ai?.needsReview) items.push({ label: 'Đánh dấu đã xem', icon: <CheckCheck size={13} />, onClick: () => markReviewed(ids) })
    items.push({ label: '', separator: true })
    items.push({ label: 'Xoá', icon: <Trash2 size={13} />, shortcut: 'Del', danger: true, onClick: () => deleteSelected(false, ids) })
    items.push({ label: 'Xoá & dồn khoảng trống', icon: <Trash2 size={13} />, shortcut: '⇧Del', danger: true, onClick: () => deleteSelected(true, ids) })
    return items
  }

  const doSplit = (): void => {
    const s = editor()
    apply('Tách clip', (d) => void splitAtPlayhead(d, s.playhead, s.selection))
  }
  const doDelete = (): void => {
    const s = editor()
    if (!s.selection.length) return
    apply('Xoá clip', (d) => deleteClips(d, s.selection, { magnet: s.magnet }))
    s.select([])
  }
  const zoomBy = (f: number): void => {
    const el = scrollRef.current
    const s = editor()
    const tCenter = el ? ((el.scrollLeft + el.clientWidth / 2 - HEAD_W) / s.zoom) * 1e6 : 0
    s.setZoom(s.zoom * f)
    requestAnimationFrame(() => {
      if (el) el.scrollLeft = (tCenter / 1e6) * editor().zoom - el.clientWidth / 2 + HEAD_W
    })
  }
  const fit = (): void => {
    const el = scrollRef.current
    if (!el || total <= 0) return
    editor().setZoom(((el.clientWidth - HEAD_W - 40) / total) * 1e6)
    el.scrollLeft = 0
  }
  const nextReview = (): void => {
    const s = editor()
    const marks = [...(s.project?.markers ?? [])].filter((m) => m.kind === 'review').sort((a, b) => a.time - b.time)
    const m = marks.find((x) => x.time > s.playhead + 1000) ?? marks[0]
    if (m) s.setPlayhead(m.time)
  }

  return (
    <div className="timeline">
      <div className="tl-toolbar">
        <IconButton icon={<Undo2 size={16} />} title="Hoàn tác (⌘/Ctrl+Z)" onClick={() => editor().undo()} disabled={!canUndo} />
        <IconButton icon={<Redo2 size={16} />} title="Làm lại (⌘/Ctrl+⇧+Z)" onClick={() => editor().redo()} disabled={!canRedo} />
        <span className="sep" />
        <IconButton icon={<Scissors size={16} />} title="Tách tại đầu phát (⌘/Ctrl+B)" onClick={doSplit} />
        <IconButton icon={<Trash2 size={16} />} title="Xoá (Delete)" onClick={doDelete} disabled={!selection.length} />
        <span className="sep" />
        <IconButton icon={<Magnet size={16} />} title="Nam châm track chính (tự dồn khoảng trống)" active={magnet} onClick={() => editor().set('magnet', !magnet)} />
        <IconButton
          icon={<span style={{ fontSize: 11, fontWeight: 700 }}>⇥⇤</span>}
          title="Dính mép (snap)"
          active={snapping}
          onClick={() => editor().set('snapping', !snapping)}
        />
        {missing.length > 0 && (
          <button className="btn sm ghost" style={{ marginLeft: 8, color: '#fca5a5' }} onClick={() => void relinkFromFolder()} title="Chọn thư mục để tìm lại các file bị di chuyển/đổi chỗ">
            <FolderSearch size={13} /> {missing.length} media bị thiếu — Tìm lại…
          </button>
        )}
        {reviewCount > 0 && (
          <button className="btn sm ghost" style={{ marginLeft: 8, color: '#fcd34d' }} onClick={nextReview} title="Nhảy tới chỗ AI cần bạn xem lại">
            <AlertTriangle size={13} /> {reviewCount} chỗ cần xem lại
          </button>
        )}
        {hasMusic && (
          <>
            <span className="sep" />
            <button className="btn sm ghost" onClick={() => void beatSyncAction(false)} disabled={Boolean(busy)} title="Dò nhịp nhạc nền và hiện beat trên thước">
              <Music2 size={13} /> Nhịp
            </button>
            <button className="btn sm ghost" onClick={() => void beatSyncAction(true)} disabled={Boolean(busy)} title="Dời các điểm cắt trên track chính vào beat gần nhất">
              Căn cắt theo nhịp
            </button>
          </>
        )}
        {busy && (
          <span className="badge ai" style={{ marginLeft: 8 }}>
            <Loader2 size={11} className="spin" /> {busy}
          </span>
        )}
        <span className="spacer" />
        <span className="timecode" style={{ marginRight: 10 }}>
          Tổng: {formatClock(total)}
        </span>
        <IconButton icon={<ZoomOut size={16} />} title="Thu nhỏ" onClick={() => zoomBy(1 / 1.4)} />
        <input type="range" min={0} max={1} step={0.001} value={Math.log(zoom / 2) / Math.log(300)} onChange={(e) => editor().setZoom(2 * Math.pow(300, Number(e.target.value)))} style={{ width: 110, accentColor: 'var(--accent)' }} />
        <IconButton icon={<ZoomIn size={16} />} title="Phóng to" onClick={() => zoomBy(1.4)} />
        <IconButton icon={<Maximize2 size={15} />} title="Vừa khung" onClick={fit} />
      </div>
      <div
        className="tl-scroll"
        ref={scrollRef}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault()
            zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12)
          }
        }}
        onDragOver={(e) => {
          e.preventDefault()
          setDropHint(true)
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDropHint(false)
        }}
        onDrop={(e) => void onDrop(e)}
      >
        <div style={{ position: 'relative', width: HEAD_W + contentW, minHeight: '100%' }}>
          <div className="tl-row tl-ruler-row" style={{ height: RULER_H }}>
            <div className="tl-head" style={{ zIndex: 11 }}>
              <span className="timecode">{project.scenes.length ? `${project.scenes.length} phân cảnh` : ''}</span>
            </div>
            <Ruler zoom={zoom} width={contentW} onSeek={seek} />
          </div>
          {project.scenes.length > 0 && (
            <div className="tl-row" style={{ height: SCENE_H }}>
              <div className="tl-head">
                <span className="name">Phân cảnh (kịch bản)</span>
              </div>
              <div className="tl-lane" style={{ width: contentW }}>
                {project.scenes.map((sc) => (
                  <div
                    key={sc.id}
                    className="scene-block"
                    style={{ left: (sc.start / 1e6) * zoom, width: Math.max(2, (sc.duration / 1e6) * zoom - 2) }}
                    title={`${sc.title ?? ''}\n${sc.narration}\n(chuột phải: dựng lại hình phân cảnh bằng AI)`}
                    onClick={() => seek(sc.start)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      setSceneMenu({ x: e.clientX, y: e.clientY, sceneId: sc.id })
                    }}
                  >
                    <b>{sc.index + 1}</b> {sc.title ?? sc.narration.slice(0, 60)}
                  </div>
                ))}
              </div>
            </div>
          )}
          {ordered.map((track) => (
            <div key={track.id} className="tl-row" style={{ height: trackHeight(track), background: drag?.moved && drag.targetTrackId === track.id && drag.kind === 'move' ? 'rgba(34,199,184,0.06)' : undefined }}>
              <div className="tl-head">
                <span className="name" title={track.name}>
                  {track.role === 'main' && <Magnet size={11} style={{ marginRight: 4, verticalAlign: -1 }} />}
                  {track.name}
                </span>
                <IconButton icon={track.locked ? <Lock size={13} /> : <Unlock size={13} />} title={track.locked ? 'Mở khoá track' : 'Khoá track'} active={track.locked} onClick={() => apply('Khoá track', (d) => updateTrack(d, track.id, { locked: !track.locked }))} />
                {track.type !== 'audio' && (
                  <IconButton icon={track.hidden ? <EyeOff size={13} /> : <Eye size={13} />} title={track.hidden ? 'Hiện track' : 'Ẩn track'} active={track.hidden} onClick={() => apply('Ẩn/hiện track', (d) => updateTrack(d, track.id, { hidden: !track.hidden }))} />
                )}
                {(track.type === 'audio' || track.type === 'video') && (
                  <IconButton icon={track.muted ? <VolumeX size={13} /> : <Volume2 size={13} />} title={track.muted ? 'Bật tiếng track' : 'Tắt tiếng track'} active={track.muted} onClick={() => apply('Tắt/bật tiếng track', (d) => updateTrack(d, track.id, { muted: !track.muted }))} />
                )}
              </div>
              <div
                className="tl-lane"
                data-track-id={track.id}
                style={{ width: contentW, opacity: track.hidden ? 0.5 : 1 }}
                onPointerDown={(e) => {
                  if (e.target !== e.currentTarget) return
                  editor().select([])
                  const r = e.currentTarget.getBoundingClientRect()
                  seek(((e.clientX - r.left) / zoom) * 1e6)
                }}
                onDrop={(e) => void onDrop(e, track.id)}
              >
                {track.clips.map((c) => (
                  <ClipView key={c.id} clip={c} track={track} zoom={zoom} selected={selSet.has(c.id)} asset={'assetId' in c ? assets.get(c.assetId) : undefined} file={file} drag={drag?.clipId === c.id ? drag : null} offline={'assetId' in c && missingSet.has(c.assetId)} onPointerDown={onClipPointerDown} onMenu={openMenu} />
                ))}
              </div>
            </div>
          ))}
          {drag?.snapAt != null && <div className="snap-line" style={{ left: HEAD_W + (drag.snapAt / 1e6) * zoom }} />}
          <PlayheadLine zoom={zoom} scrollRef={scrollRef} />
          {dropHint && <div className="drop-hint">Thả media vào timeline</div>}
        </div>
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.clip)} onClose={() => setMenu(null)} />}
      {sceneMenu && (
        <ContextMenu
          x={sceneMenu.x}
          y={sceneMenu.y}
          onClose={() => setSceneMenu(null)}
          items={[
            { label: 'Dựng lại hình phân cảnh bằng AI', icon: <Wand2 size={13} />, disabled: Boolean(busy), onClick: () => void redoSceneAction(sceneMenu.sceneId) },
            { label: 'Đi tới đầu phân cảnh', icon: <Scissors size={13} />, onClick: () => seek(project.scenes.find((x) => x.id === sceneMenu.sceneId)?.start ?? 0) },
          ]}
        />
      )}
    </div>
  )
}

