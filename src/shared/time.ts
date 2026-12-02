/** Tiện ích thời gian — mọi mốc thời gian trong dự án là số nguyên micro-giây (µs). */
export const US = 1_000_000

export const sec = (s: number): number => Math.round(s * US)
export const toSec = (us: number): number => us / US
export const frameUs = (fps: number): number => US / fps

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** Làm tròn về biên khung hình gần nhất */
export function snapToFrame(us: number, fps: number): number {
  const f = frameUs(fps)
  return Math.round(Math.round(us / f) * f)
}

const pad = (n: number, w = 2): string => String(Math.floor(n)).padStart(w, '0')

/** 00:01:23:15 (giờ chỉ hiện khi cần) */
export function formatTimecode(us: number, fps: number): string {
  const totalFrames = Math.round(us / frameUs(fps))
  const fpsInt = Math.round(fps)
  const frames = totalFrames % fpsInt
  const totalSec = Math.floor(totalFrames / fpsInt)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}:${pad(frames)}` : `${pad(m)}:${pad(s)}:${pad(frames)}`
}

/** 01:23.4 — dạng ngắn gọn cho nhãn */
export function formatClock(us: number, decimals = 1): string {
  const s = Math.max(0, us) / US
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = s % 60
  const secStr = rest.toFixed(decimals).padStart(decimals > 0 ? 3 + decimals : 2, '0')
  return h > 0 ? `${h}:${pad(m)}:${secStr}` : `${pad(m)}:${secStr}`
}

/** "3,2s" */
export function formatSeconds(us: number, decimals = 1): string {
  return `${(us / US).toFixed(decimals).replace('.', ',')}s`
}

/** Mốc thời gian theo giờ máy (không phải UTC) cho tên thư mục dự án: 202612021101 */
export function localStamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}`
}
