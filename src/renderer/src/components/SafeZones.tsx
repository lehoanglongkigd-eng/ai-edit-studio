/**
 * Khung an toàn mạng xã hội trên trình phát (0.8): chọn nền tảng (TikTok, YouTube Shorts, Instagram Reels, Facebook Reels,
 * YouTube / Facebook ngang) → tô vùng giao diện của nền tảng che lên video, viền khung an toàn, khoanh đỏ chữ đang bị che
 * ở khung hiện tại; «Quét cả video» liệt kê mọi chữ bị che (bấm để nhảy tới + chọn chữ đó).
 */
import { ScanSearch, ShieldCheck, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { coveredBy, fitIntoSafe, zoneById, zonesFor, type SafePlatform, type SafeZone } from '@shared/safe-zones'
import type { AspectRatio, Project, TextClip } from '@shared/schema/project'
import { formatTimecode } from '@shared/time'
import { findClip } from '@shared/timeline/ops'
import { animatedTransform } from '@shared/timeline/render-model'
import { stageLayers, writeLayout, writeTextBox } from '../lib/stage'
import { editor } from '../store/editor'

const KEY = (ar: AspectRatio): string => `nsv.safeZone.${ar}`

/** nền tảng đang chọn cho từng tỉ lệ (nhớ giữa các lần mở app) */
export function useSafeZone(ar: AspectRatio): [SafeZone, (id: SafePlatform) => void] {
  const [ids, setIds] = useState<Record<string, string>>((): Record<string, string> => {
    try {
      return { '9:16': localStorage.getItem(KEY('9:16')) ?? '', '16:9': localStorage.getItem(KEY('16:9')) ?? '' }
    } catch {
      return {}
    }
  })
  const set = (id: SafePlatform): void => {
    setIds((cur) => ({ ...cur, [ar]: id }))
    try {
      localStorage.setItem(KEY(ar), id)
    } catch {
      // không lưu được thì thôi
    }
  }
  return [zoneById(ids[ar], ar), set]
}

interface Hit {
  clipId: string
  start: number
  /** thời điểm kiểm tra (giữa chữ) — bấm để nhảy tới */
  at: number
  text: string
  by: string[]
  box: { x: number; y: number; w: number; h: number }
}

/** chữ đang hiện ở thời điểm t bị giao diện nền tảng che */
function textHits(p: Project, zone: SafeZone, t: number): Hit[] {
  const W = p.settings.width
  const H = p.settings.height
  const out: Hit[] = []
  for (const l of stageLayers(p, t)) {
    if (l.kind !== 'text') continue
    const box = { x: (l.cx - l.w / 2) / W, y: (l.cy - l.h / 2) / H, w: l.w / W, h: l.h / H }
    const by = coveredBy(zone, box)
    if (by.length) out.push({ clipId: l.clipId, start: t, at: t, text: '', by, box })
  }
  return out
}

/** quét mọi chữ của video (lấy khung giữa mỗi chữ — lúc hiệu ứng vào đã xong) */
export function scanSafeText(p: Project, zone: SafeZone): Hit[] {
  const out: Hit[] = []
  for (const tr of p.tracks) {
    if (tr.hidden) continue
    for (const c of tr.clips) {
      if (c.type !== 'text' || !c.enabled || !c.text.trim()) continue
      const t = c.start + Math.round(c.duration / 2)
      const h = textHits(p, zone, t).find((x) => x.clipId === c.id)
      if (h) out.push({ ...h, start: c.start, text: c.text.replace(/\s+/g, ' ').slice(0, 60) })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** box (tỉ lệ khung) của một chữ tại thời điểm t trên dự án hiện tại */
function boxOf(p: Project, clipId: string, t: number): { x: number; y: number; w: number; h: number } | null {
  const l = stageLayers(p, t).find((x) => x.clipId === clipId)
  if (!l) return null
  const W = p.settings.width
  const H = p.settings.height
  return { x: (l.cx - l.w / 2) / W, y: (l.cy - l.h / 2) / H, w: l.w / W, h: l.h / H }
}

/** Đưa chữ vào khung an toàn của nền tảng: thu hẹp bề rộng nếu cần, đo lại rồi dời vào trong (1 bước Hoàn tác) */
export function fixIntoSafe(clipId: string, at: number, zone: SafeZone): boolean {
  const s = editor()
  const p0 = s.project
  if (!p0) return false
  const ref = findClip(p0, clipId)
  if (!ref || ref.track.locked || ref.clip.type !== 'text') return false
  const key = `safe-fix-${clipId}`
  const b0 = boxOf(p0, clipId, at)
  if (!b0) return false
  const f0 = fitIntoSafe(zone, b0)
  if (f0.widthK < 1) {
    const mw = (ref.clip as TextClip).style.maxWidth
    s.apply('Đưa chữ vào khung an toàn', (d) => writeTextBox(d, clipId, { maxWidth: mw * f0.widthK }), { key })
  }
  const p1 = editor().project!
  const b1 = boxOf(p1, clipId, at) ?? b0
  const f1 = fitIntoSafe(zone, b1)
  if (f1.dx || f1.dy) {
    const c = findClip(p1, clipId)!.clip as TextClip
    const ar = p1.settings.aspectRatio
    const tr = animatedTransform(c, ar, Math.max(0, at - c.start)).transform
    s.apply('Đưa chữ vào khung an toàn', (d) => writeLayout(d, clipId, ar, { x: tr.x + f1.dx, y: tr.y + f1.dy }, at), { key })
  }
  return f0.widthK < 1 || Boolean(f1.dx || f1.dy)
}

const pct = (v: number): string => `${(v * 100).toFixed(3)}%`

/** lớp phủ đặt trong khung trình phát (cùng kích thước khung hình) */
export function SafeZoneOverlay({ project, zone, playhead, playing }: { project: Project; zone: SafeZone; playhead: number; playing: boolean }) {
  const hits = useMemo(() => (playing ? [] : textHits(project, zone, playhead)), [project, zone, playhead, playing])
  return (
    <div className="safe-zone" aria-hidden>
      {zone.blocks.map((k) => (
        <div key={k.label} className={`safe-block${k.h * project.settings.height > 2.5 * k.w * project.settings.width ? ' tall' : ''}`} style={{ left: pct(k.x), top: pct(k.y), width: pct(k.w), height: pct(k.h) }}>
          <span>{k.label}</span>
        </div>
      ))}
      <div className="safe-guide" style={{ left: pct(zone.safe.x), top: pct(zone.safe.y), width: pct(zone.safe.w), height: pct(zone.safe.h) }} />
      {hits.map((h) => (
        <div key={h.clipId} className="safe-hit" style={{ left: pct(h.box.x), top: pct(h.box.y), width: pct(h.box.w), height: pct(h.box.h) }} title={`Bị che: ${h.by.join(' · ')}`} />
      ))}
      <div className="safe-tag">
        {zone.label}
        {hits.length > 0 && <b> · {hits.length} chữ bị che</b>}
      </div>
    </div>
  )
}

/** nút chọn nền tảng + quét cả video (thanh dưới trình phát) */
export function SafeZoneControls({ project, zone, onZone }: { project: Project; zone: SafeZone; onZone(id: SafePlatform): void }) {
  const [list, setList] = useState<Hit[] | null>(null)
  const fps = project.settings.fps
  return (
    <>
      <select className="input sm safe-select" value={zone.id} onChange={(e) => (setList(null), onZone(e.target.value as SafePlatform))} title="Khung an toàn theo nền tảng">
        {zonesFor(project.settings.aspectRatio).map((z) => (
          <option key={z.id} value={z.id}>
            {z.label}
          </option>
        ))}
      </select>
      <button className="icon-btn" title={`Quét cả video: chữ nào bị giao diện ${zone.label} che`} onClick={() => setList(scanSafeText(project, zone))}>
        <ScanSearch size={15} />
      </button>
      {list && (
        <div className="safe-scan">
          <div className="safe-scan-head">
            <b>{list.length ? `${list.length} chữ bị ${zone.label} che` : `Không chữ nào bị ${zone.label} che`}</b>
            <span className="spacer" />
            {list.length > 0 && (
              <button
                className="btn sm"
                title="Thu hẹp / dời mọi chữ bị che vào khung an toàn (Hoàn tác được)"
                onClick={() => {
                  const n = list.filter((h) => fixIntoSafe(h.clipId, h.at, zone)).length
                  const p = editor().project
                  setList(p ? scanSafeText(p, zone) : [])
                  editor().notify(n ? `Đã đưa ${n} chữ vào khung an toàn ${zone.label}` : 'Không sửa được (chữ bị khoá?)', n ? 'success' : 'info')
                }}
              >
                <ShieldCheck size={13} /> Sửa tất cả
              </button>
            )}
            <button className="icon-btn" onClick={() => setList(null)} title="Đóng">
              <X size={13} />
            </button>
          </div>
          {list.map((h) => (
            <button
              key={h.clipId}
              className="safe-scan-row"
              onClick={() => {
                const s = editor()
                s.setPlaying(false)
                s.setPlayhead(h.at)
                s.select([h.clipId])
              }}
            >
              <span className="timecode">{formatTimecode(h.start, fps)}</span>
              <span className="safe-scan-text">«{h.text}»</span>
              <span className="safe-scan-by">{h.by.join(' · ')}</span>
              <span
                className="safe-scan-fix"
                role="button"
                title="Đưa chữ này vào khung an toàn"
                onClick={(e) => {
                  e.stopPropagation()
                  fixIntoSafe(h.clipId, h.at, zone)
                  const p = editor().project
                  if (p) setList(scanSafeText(p, zone))
                }}
              >
                Sửa
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}
