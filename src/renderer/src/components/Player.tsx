import { loadProjectFonts, onFontsLoaded } from '../lib/fonts'
import { Pause, Play, SkipBack, SkipForward, Scan } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ASPECT_PRESETS } from '@shared/aspect'
import type { AspectRatio, Asset, AudioFxType } from '@shared/schema/project'
import { formatTimecode, frameUs } from '@shared/time'
import { projectDuration, setAspectRatio } from '@shared/timeline/ops'
import { visualSpans } from '@shared/timeline/render-model'
import { expandMotions } from '@shared/motion'
import { absPath } from '../api'
import { usePreviewResolver } from '../lib/proxy'
import { fxSource } from '../lib/audioFx'
import { MediaPool, drawFrame, syncMedia } from '../lib/compositor'
import { editor, useEditor } from '../store/editor'
import { SafeZoneControls, SafeZoneOverlay, useSafeZone } from './SafeZones'
import { Stage } from './Stage'
import { IconButton, Segmented } from './ui'

const PREVIEW_SCALE = 0.5

function TimeDisplay() {
  const t = useEditor((s) => s.playhead)
  const project = useEditor((s) => s.project)!
  const fps = project.settings.fps
  return (
    <span className="timecode">
      <b>{formatTimecode(t, fps)}</b> / {formatTimecode(projectDuration(project), fps)}
    </span>
  )
}

export function Player() {
  const project = useEditor((s) => s.project)!
  const file = useEditor((s) => s.file)
  const playing = useEditor((s) => s.playing)
  const apply = useEditor((s) => s.apply)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pool = useMemo(() => new MediaPool(), [])
  // chuyển động có sẵn (sticker…) trải thành keyframe — giống hệt khi xuất video
  const view = useMemo(() => expandMotions(project), [project])
  const spans = useMemo(() => visualSpans(view), [view])
  // proxy nhẹ cho video nặng (nếu đã tạo xong), không thì file gốc
  const resolve = usePreviewResolver()
  const fxResolve = useCallback((a: Asset, fx: AudioFxType) => fxSource(absPath(a, file), fx), [file])
  const proxyCount = useEditor((s) => (s.proxyMode !== 'off' ? project.assets.filter((a) => a.kind === 'video' && a.proxy !== 'off' && s.proxies[absPath(a, file)]).length : 0))
  const proxyQueued = useEditor((s) => (s.proxyMode !== 'off' ? s.proxyQueued : 0))
  const proxyView = useEditor((s) => s.proxyView)
  const total = projectDuration(project)
  const [guides, setGuides] = useState(() => {
    try {
      return localStorage.getItem('nsv.safeZone.on') === '1'
    } catch {
      return false
    }
  })
  const toggleGuides = (): void => {
    setGuides(!guides)
    try {
      localStorage.setItem('nsv.safeZone.on', guides ? '0' : '1')
    } catch {
      // bỏ qua
    }
  }
  const [zone, setZone] = useSafeZone(project.settings.aspectRatio)
  const playhead = useEditor((s) => (guides ? s.playhead : 0))
  const W = project.settings.width
  const H = project.settings.height
  const wrapRef = useRef<HTMLDivElement>(null)
  const [avail, setAvail] = useState({ w: 640, h: 360 })
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setAvail({ w: Math.max(50, el.clientWidth - 24), h: Math.max(50, el.clientHeight - 24) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const fitK = Math.min(avail.w / W, avail.h / H)
  const box = { w: Math.floor(W * fitK), h: Math.floor(H * fitK) }

  const render = useCallback(
    (t: number, isPlaying: boolean) => {
      const cv = canvasRef.current
      if (!cv) return
      const ctx = cv.getContext('2d')
      if (!ctx) return
      drawFrame(ctx, view, t, pool, resolve, spans, { labels: true, scale: PREVIEW_SCALE })
      syncMedia(view, t, isPlaying, pool, resolve, spans, fxResolve)
    },
    [view, pool, resolve, spans, fxResolve],
  )

  useEffect(() => {
    pool.onLoaded = () => {
      if (!editor().playing) render(editor().playhead, false)
    }
  }, [pool, render])
  // phông chữ vừa tải xong → vẽ lại khung hiện tại
  useEffect(() => onFontsLoaded(() => !editor().playing && render(editor().playhead, false)), [render])
  // tải trước phông dự án dùng
  useEffect(() => void loadProjectFonts(project), [project])

  // Vẽ lại khi dừng & đầu phát/dự án thay đổi
  useEffect(() => {
    render(editor().playhead, false)
    return useEditor.subscribe((s, prev) => {
      if (!s.playing && s.playhead !== prev.playhead) render(s.playhead, false)
    })
  }, [render])

  // Vòng phát (đồng hồ chuẩn = performance.now, media bám theo)
  useEffect(() => {
    if (!playing) {
      pool.pauseAll()
      render(editor().playhead, false)
      return
    }
    let raf = 0
    const t0 = editor().playhead >= total - frameUs(project.settings.fps) ? 0 : editor().playhead
    const wall0 = performance.now()
    const tick = (): void => {
      const t = t0 + (performance.now() - wall0) * 1000
      if (t >= total) {
        useEditor.setState({ playhead: total, playing: false })
        return
      }
      useEditor.setState({ playhead: Math.round(t) })
      render(t, true)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, total, render, pool, project.settings.fps])

  useEffect(() => () => pool.pauseAll(), [pool])

  const step = (frames: number): void => {
    const s = editor()
    s.setPlaying(false)
    s.setPlayhead(s.playhead + frames * frameUs(project.settings.fps))
  }

  return (
    <div className="panel" style={{ background: '#0a0a0c' }}>
      <div className="panel-head">
        Trình phát
        <span className="spacer" />
        {proxyQueued > 0 && (
          <span className="badge warn" title="Đang tạo bản nhẹ 540p để xem & tua mượt. Xuất video vẫn dùng file gốc.">
            Đang tạo proxy… còn {proxyQueued}
          </span>
        )}
        {proxyCount > 0 && (
          <button
            className={`badge badge-btn ${proxyView ? 'ok' : ''}`}
            onClick={() => editor().set('proxyView', !proxyView)}
            title={
              proxyView
                ? `Đang xem bằng proxy (bản nhẹ 540p) cho ${proxyCount} video — bấm để xem file gốc. Xuất video luôn dùng file gốc.`
                : 'Đang xem file gốc — bấm để xem bằng proxy cho mượt.'
            }
          >
            {proxyView ? `Proxy ${proxyCount}` : 'Xem file gốc'}
          </button>
        )}
        <span className="badge">
          {W}×{H} · {project.settings.fps}fps
        </span>
      </div>
      <div className="player-wrap" ref={wrapRef}>
        <div style={{ position: 'relative', width: box.w, height: box.h }}>
          <canvas
            ref={canvasRef}
            className="player-canvas"
            width={Math.round(W * PREVIEW_SCALE)}
            height={Math.round(H * PREVIEW_SCALE)}
            style={{ width: box.w, height: box.h, display: 'block' }}
          />
          <Stage width={box.w} height={box.h} />
          {guides && <SafeZoneOverlay project={project} zone={zone} playhead={playhead} playing={playing} />}
        </div>
      </div>
      <div className="player-bar">
        <TimeDisplay />
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <IconButton icon={<SkipBack size={15} />} title="Lùi 1 khung (←)" onClick={() => step(-1)} />
          <button className="play-btn" onClick={() => editor().setPlaying(!playing)} title="Phát/Dừng (Space)">
            {playing ? <Pause size={16} /> : <Play size={16} style={{ marginLeft: 2 }} />}
          </button>
          <IconButton icon={<SkipForward size={15} />} title="Tiến 1 khung (→)" onClick={() => step(1)} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}>
          <IconButton icon={<Scan size={15} />} title="Khung an toàn TikTok / Shorts / Reels / Facebook / YouTube" active={guides} onClick={toggleGuides} />
          {guides && <SafeZoneControls project={project} zone={zone} onZone={setZone} />}
          <Segmented<AspectRatio>
            value={project.settings.aspectRatio}
            onChange={(ar) => apply(`Đổi tỉ lệ ${ar}`, (d) => setAspectRatio(d, ar))}
            options={(Object.keys(ASPECT_PRESETS) as AspectRatio[]).map((ar) => ({ value: ar, label: ar }))}
          />
        </div>
      </div>
    </div>
  )
}
