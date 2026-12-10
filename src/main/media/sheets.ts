/**
 * LƯỚI KHUNG HÌNH (contact sheet) — một ảnh JPEG ghép nhiều khung, để AI "nhìn" một video/đoạn video
 * bằng MỘT ảnh thay vì nhiều ảnh rời (rẻ hơn, giữ được thứ tự thời gian). Đọc theo hàng, trái → phải.
 */
import { gridFor } from '../ai/montage-plan'
import { runFfmpegCapture, type FfmpegBins } from './ffmpeg'

export type SheetGrid = ReturnType<typeof gridFor>

/** chuỗi lọc dựng lưới (dùng chung cho lượt riêng và lượt gộp với đo chuyển động) */
export const sheetChain = (g: { delta: number; cols: number; rows: number }): string =>
  `fps=${(1 / g.delta).toFixed(5)},scale='if(gt(iw,ih),320,180)':-2,tile=${g.cols}x${g.rows}:padding=4:color=black`

/**
 * Lưới khung hình của cả video (tối đa 24 khung, ô 320px).
 * (0.9.4) `fast`: giải mã phần cứng / chỉ khung khoá (như đo chuyển động — xem motionDecodePlan): footage 4K dài
 * trước đây giải mã đủ bằng CPU chỉ để lấy 24 khung.
 */
export async function contactSheet(
  bins: FfmpegBins,
  path: string,
  durSec: number,
  out: string,
  signal?: AbortSignal,
  fast: { hwaccel?: string; keyframes?: boolean } = {},
): Promise<ReturnType<typeof gridFor>> {
  const g = gridFor(durSec)
  await runFfmpegCapture(
    bins,
    [
      '-loglevel', 'error',
      ...(fast.keyframes ? ['-skip_frame', 'nokey'] : []),
      ...(fast.hwaccel ? ['-hwaccel', fast.hwaccel] : []),
      '-i', path, '-an', '-vf', sheetChain(g), '-frames:v', '1', '-q:v', '5', out,
    ],
    signal,
  )
  return g
}

export interface RangeSheet {
  /** thời điểm (giây, theo file gốc) của từng khung, theo thứ tự đọc */
  times: number[]
  cols: number
  rows: number
}

/** Bố cục lưới cho n khung: ngang → tối đa 4 cột ô 384px; dọc → tối đa 6 cột ô 240px (ảnh ≤ 1568px) */
export function rangeGrid(n: number, portrait: boolean): { cols: number; rows: number; cell: number } {
  const k = Math.max(1, Math.min(12, Math.round(n)))
  const maxCols = portrait ? 6 : 4
  const cols = Math.min(maxCols, k)
  return { cols, rows: Math.ceil(k / cols), cell: portrait ? 240 : 384 }
}

/** Thời điểm lấy n khung rải đều trong [a, b] (giữa mỗi khoảng, tránh mép điểm cắt) */
export function rangeTimes(a: number, b: number, n: number): number[] {
  const len = Math.max(0.05, b - a)
  const k = Math.max(1, Math.min(12, Math.round(n)))
  return Array.from({ length: k }, (_, i) => Math.round((a + ((i + 0.5) / k) * len) * 100) / 100)
}

/**
 * Lưới khung hình của ĐOẠN [inSec, outSec] — dùng cho nhật ký shot và công cụ view_frames của bộ não.
 * `portrait` = video dọc (ô hẹp hơn, nhiều cột hơn).
 */
export async function rangeSheet(
  bins: FfmpegBins,
  path: string,
  inSec: number,
  outSec: number,
  n: number,
  out: string,
  o: { portrait?: boolean; signal?: AbortSignal } = {},
): Promise<RangeSheet> {
  const times = rangeTimes(inSec, outSec, n)
  const g = rangeGrid(times.length, Boolean(o.portrait))
  const len = Math.max(0.05, outSec - inSec)
  const fps = times.length / len
  // bắt đầu ở khung đầu tiên (giữa khoảng đầu) rồi lấy đều theo fps → khớp `times`
  const start = Math.max(0, times[0] - 0.02)
  const scale = o.portrait ? `scale=${g.cell}:-2` : `scale=${g.cell}:-2`
  await runFfmpegCapture(
    bins,
    [
      '-loglevel', 'error',
      '-ss', start.toFixed(3), '-i', path, '-t', (len + 0.5).toFixed(3), '-an',
      '-vf', `fps=${fps.toFixed(5)}:start_time=0,${scale},tile=${g.cols}x${g.rows}:padding=4:color=black`,
      '-frames:v', '1', '-q:v', '5', out,
    ],
    o.signal,
  )
  return { times, cols: g.cols, rows: g.rows }
}

/** Ảnh tĩnh thu nhỏ (≤ 768px) để gửi kèm lưới */
export async function stillThumb(bins: FfmpegBins, path: string, out: string, signal?: AbortSignal): Promise<void> {
  await runFfmpegCapture(bins, ['-loglevel', 'error', '-i', path, '-frames:v', '1', '-vf', 'scale=768:768:force_original_aspect_ratio=decrease', '-q:v', '5', out], signal)
}
