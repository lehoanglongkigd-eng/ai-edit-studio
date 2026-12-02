/**
 * Lớp tương tác phủ lên khung xem trước: bấm chọn hình/video/chữ/sticker, kéo để di chuyển,
 * kéo góc để phóng to/thu nhỏ (chữ: đổi cỡ chữ), kéo cạnh chữ để đổi độ rộng dòng, kéo nút tròn để xoay.
 * Lăn chuột trên lớp đang chọn = phóng to/thu nhỏ. Bấm vùng trống = phát/dừng.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { TextClip, VisualClip } from '@shared/schema/project'
import { findClip } from '@shared/timeline/ops'
import { animatedTransform } from '@shared/timeline/render-model'
import { layerCorners, pickLayer, snapAngle, stageLayers, writeLayout, writeTextBox, type StageLayer } from '../lib/stage'
import { editor, useEditor } from '../store/editor'

type Handle = 'move' | 'nw' | 'ne' | 'se' | 'sw' | 'e' | 'w' | 'rot'

interface Drag {
  id: string
  handle: Handle
  layer: StageLayer
  fx0: number
  fy0: number
  x: number
  y: number
  scale: number
  rotation: number
  fontSize: number
  maxWidth: number
  moved: boolean
  key: string
}

let dragSeq = 0

const CURSOR: Record<Handle, string> = {
  move: 'move',
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  rot: 'grab',
}

export function Stage({ width, height }: { width: number; height: number }) {
  const project = useEditor((s) => s.project)!
  const playing = useEditor((s) => s.playing)
  const playhead = useEditor((s) => s.playhead)
  const selection = useEditor((s) => s.selection)
  const W = project.settings.width
  const H = project.settings.height
  const ar = project.settings.aspectRatio
  const k = width / W
  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<Drag | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [guides, setGuides] = useState({ v: false, h: false })
  const [readout, setReadout] = useState<string | null>(null)

  // chỉ tính lớp khi dừng (khi đang phát không vẽ khung chọn)
  const layers = useMemo(() => (playing ? [] : stageLayers(project, playhead)), [project, playhead, playing])
  const sel = layers.find((l) => l.clipId === selection[0]) ?? null
  const hov = hover && hover !== sel?.clipId ? layers.find((l) => l.clipId === hover) : null

  const toFrame = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svgRef.current!.getBoundingClientRect()
    return [(e.clientX - r.left) / k, (e.clientY - r.top) / k]
  }

  const begin = (e: React.PointerEvent, handle: Handle, layer: StageLayer): void => {
    const p = editor().project
    const ref = p && findClip(p, layer.clipId)
    if (!ref) return
    const c = ref.clip as VisualClip | TextClip
    const local = Math.max(0, Math.min(c.duration, editor().playhead - c.start))
    const lay = animatedTransform(c, ar, local)
    const [fx0, fy0] = toFrame(e)
    drag.current = {
      id: layer.clipId,
      handle,
      layer,
      fx0,
      fy0,
      x: lay.transform.x,
      y: lay.transform.y,
      scale: lay.transform.scale,
      rotation: lay.transform.rotation,
      fontSize: c.type === 'text' ? c.style.fontSize : 0,
      maxWidth: c.type === 'text' ? c.style.maxWidth : 1,
      moved: false,
      key: `${layer.clipId}:stage:${++dragSeq}`,
    }
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
  }

  const onPointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    const s = editor()
    let list = layers
    if (s.playing) {
      s.setPlaying(false)
      list = stageLayers(s.project!, s.playhead)
    }
    const [fx, fy] = toFrame(e)
    const hit = pickLayer(list, fx, fy, 4 / k)
    if (!hit) {
      // vùng trống → bỏ chọn; bấm (không kéo) = phát/dừng
      s.select([])
      if (!playing) s.setPlaying(true)
      return
    }
    s.select([hit.clipId])
    if (!hit.locked) begin(e, 'move', hit)
  }

  const onHandleDown = (e: React.PointerEvent, h: Handle): void => {
    e.stopPropagation()
    if (e.button !== 0 || !sel || sel.locked) return
    begin(e, h, sel)
  }

  const onPointerMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) {
      if (!playing) {
        const [fx, fy] = toFrame(e)
        setHover(pickLayer(layers, fx, fy, 4 / k)?.clipId ?? null)
      }
      return
    }
    const [fx, fy] = toFrame(e)
    let dx = fx - d.fx0
    let dy = fy - d.fy0
    if (!d.moved && Math.hypot(dx, dy) * k < 3) return
    d.moved = true
    const l = d.layer
    const apply = editor().apply
    const ph = editor().playhead
    if (d.handle === 'move') {
      // hút tâm lớp về đường giữa khung
      const thr = 7 / k
      const cx = l.cx + dx
      const cy = l.cy + dy
      const sv = Math.abs(cx - W / 2) <= thr
      const sh = Math.abs(cy - H / 2) <= thr
      if (sv) dx = W / 2 - l.cx
      if (sh) dy = H / 2 - l.cy
      setGuides({ v: sv, h: sh })
      const x = Math.round((d.x + dx / W) * 1000) / 1000
      const y = Math.round((d.y + dy / H) * 1000) / 1000
      setReadout(`X ${Math.round(x * 100)}% · Y ${Math.round(y * 100)}%`)
      apply('Di chuyển trên khung hình', (p) => writeLayout(p, d.id, ar, { x, y }, ph), { key: d.key })
      return
    }
    if (d.handle === 'rot') {
      const a0 = Math.atan2(d.fy0 - l.cy, d.fx0 - l.cx)
      const a1 = Math.atan2(fy - l.cy, fx - l.cx)
      let r = snapAngle(d.rotation + ((a1 - a0) * 180) / Math.PI, e.shiftKey ? 15 : undefined)
      r = ((((r + 180) % 360) + 360) % 360) - 180
      setReadout(`${Math.round(r)}°`)
      apply('Xoay trên khung hình', (p) => writeLayout(p, d.id, ar, { rotation: r }, ph), { key: d.key })
      return
    }
    if (d.handle === 'e' || d.handle === 'w') {
      const mw = Math.max(0.1, Math.min(1, (2 * Math.abs(fx - l.cx)) / W))
      setReadout(`Rộng ${Math.round(mw * 100)}%`)
      apply('Đổi độ rộng chữ', (p) => writeTextBox(p, d.id, { maxWidth: mw }), { key: d.key })
      return
    }
    // góc: tỉ lệ theo khoảng cách tới tâm
    const r0 = Math.max(1, Math.hypot(d.fx0 - l.cx, d.fy0 - l.cy))
    const ratio = Math.max(0.05, Math.hypot(fx - l.cx, fy - l.cy) / r0)
    if (l.kind === 'text') {
      const fs = Math.max(8, Math.min(600, d.fontSize * ratio))
      setReadout(`Cỡ chữ ${Math.round(fs)}`)
      apply('Đổi cỡ chữ trên khung hình', (p) => writeTextBox(p, d.id, { fontSize: fs, maxWidth: Math.min(1, d.maxWidth * ratio) }), { key: d.key })
    } else {
      const sc = Math.round(Math.max(0.05, Math.min(20, d.scale * ratio)) * 1000) / 1000
      setReadout(`${Math.round(sc * 100)}%`)
      apply('Phóng to/thu nhỏ trên khung hình', (p) => writeLayout(p, d.id, ar, { scale: sc }, ph), { key: d.key })
    }
  }

  const end = (): void => {
    drag.current = null
    setGuides({ v: false, h: false })
    setReadout(null)
  }

  const onDoubleClick = (e: React.MouseEvent): void => {
    const [fx, fy] = toFrame(e)
    const hit = pickLayer(layers, fx, fy, 4 / k)
    if (hit?.kind === 'text') {
      editor().select([hit.clipId])
      // mở ô sửa chữ trong Inspector
      setTimeout(() => {
        const ta = document.querySelector<HTMLTextAreaElement>('.inspector textarea[data-text-edit]')
        ta?.focus()
        ta?.select()
      }, 30)
    }
  }

  // lăn chuột trên lớp đang chọn → phóng to/thu nhỏ (chữ: cỡ chữ)
  useEffect(() => {
    const el = svgRef.current
    if (!el) return
    let seq = 0
    let lastAt = 0
    const onWheel = (e: WheelEvent): void => {
      const s = editor()
      const id = s.selection[0]
      if (!id || s.playing || !s.project) return
      const r = el.getBoundingClientRect()
      const kk = r.width / s.project.settings.width
      const fx = (e.clientX - r.left) / kk
      const fy = (e.clientY - r.top) / kk
      const list = stageLayers(s.project, s.playhead)
      const l = list.find((x) => x.clipId === id)
      if (!l || l.locked || pickLayer([l], fx, fy, 20) === null) return
      e.preventDefault()
      const ref = findClip(s.project, id)
      if (!ref) return
      const f = Math.exp(-e.deltaY * 0.0015)
      if (Date.now() - lastAt > 800) seq++
      lastAt = Date.now()
      const key = `${id}:wheel:${seq}`
      const c = ref.clip
      if (c.type === 'text') s.apply('Đổi cỡ chữ', (p) => writeTextBox(p, id, { fontSize: c.style.fontSize * f }), { key })
      else if (c.type === 'video' || c.type === 'image') {
        const lay = animatedTransform(c, s.project.settings.aspectRatio, Math.max(0, s.playhead - c.start))
        const sc = Math.round(Math.max(0.05, Math.min(20, lay.transform.scale * f)) * 1000) / 1000
        s.apply('Phóng to/thu nhỏ', (p) => writeLayout(p, id, s.project!.settings.aspectRatio, { scale: sc }, s.playhead), { key })
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const poly = (l: StageLayer): string =>
    layerCorners(l)
      .map(([x, y]) => `${x * k},${y * k}`)
      .join(' ')

  const handles = (l: StageLayer): { h: Handle; x: number; y: number }[] => {
    const cs = layerCorners(l)
    const names: Handle[] = ['nw', 'ne', 'se', 'sw']
    const out = cs.map(([x, y], i) => ({ h: names[i], x: x * k, y: y * k }))
    if (l.kind === 'text') {
      out.push({ h: 'w', x: (l.cx - l.w / 2) * k, y: l.cy * k }, { h: 'e', x: (l.cx + l.w / 2) * k, y: l.cy * k })
    } else {
      // nút xoay: phía trên cạnh trên
      const rad = (l.rotation * Math.PI) / 180
      const dist = l.h / 2 + 34 / k
      out.push({ h: 'rot', x: (l.cx + dist * Math.sin(rad)) * k, y: (l.cy - dist * Math.cos(rad)) * k })
    }
    return out
  }

  return (
    <svg
      ref={svgRef}
      className="stage"
      width={width}
      height={height}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerLeave={() => !drag.current && setHover(null)}
      onDoubleClick={onDoubleClick}
      style={{ cursor: drag.current ? CURSOR[drag.current.handle] : hover || sel ? 'move' : 'default' }}
    >
      {guides.v && <line x1={width / 2} y1={0} x2={width / 2} y2={height} className="stage-guide" />}
      {guides.h && <line x1={0} y1={height / 2} x2={width} y2={height / 2} className="stage-guide" />}
      {hov && <polygon points={poly(hov)} className="stage-hover" />}
      {sel && (
        <g>
          <polygon points={poly(sel)} className={`stage-sel ${sel.locked ? 'locked' : ''}`} />
          {!sel.locked &&
            handles(sel).map(({ h, x, y }) =>
              h === 'rot' ? (
                <g key={h}>
                  <circle cx={x} cy={y} r={7} className="stage-rot" style={{ cursor: CURSOR.rot }} onPointerDown={(e) => onHandleDown(e, h)}>
                    <title>Kéo để xoay (giữ Shift: mỗi 15°)</title>
                  </circle>
                </g>
              ) : (
                <rect
                  key={h}
                  x={x - (h === 'e' || h === 'w' ? 3.5 : 5.5)}
                  y={y - (h === 'e' || h === 'w' ? 9 : 5.5)}
                  width={h === 'e' || h === 'w' ? 7 : 11}
                  height={h === 'e' || h === 'w' ? 18 : 11}
                  rx={2}
                  className="stage-handle"
                  style={{ cursor: CURSOR[h] }}
                  onPointerDown={(e) => onHandleDown(e, h)}
                >
                  <title>{h === 'e' || h === 'w' ? 'Kéo để đổi độ rộng dòng chữ' : sel.kind === 'text' ? 'Kéo để đổi cỡ chữ' : 'Kéo để phóng to/thu nhỏ'}</title>
                </rect>
              ),
            )}
          {readout && (
            <text x={sel.cx * k} y={Math.max(14, (sel.cy - sel.h / 2) * k - 10)} className="stage-readout" textAnchor="middle">
              {readout}
            </text>
          )}
        </g>
      )}
    </svg>
  )
}
