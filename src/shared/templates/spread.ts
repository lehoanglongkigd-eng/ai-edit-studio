/**
 * RẢI CHỮ trong thân video (Mẫu nhanh): mỗi dòng xuất hiện ĐÚNG MỘT LẦN, đúng thứ tự, cách đều tới gần cuối thân,
 * chừa khoảng trước CTA. Nhiều dòng quá so với thời lượng thì báo rõ (không lặp, không bỏ ngầm). Hàm thuần.
 */

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))

/** thời gian cần để đọc một dòng chữ trên màn hình (giây) */
export const readSec = (text: string): number => clamp(0.6 + text.trim().length / 15, 1.6, 4.5)

export const TEXT_MIN_SEC = 1.2
export const TEXT_GAP = 0.25
export const TEXT_LEAD = 0.3
export const TEXT_GUARD_END = 0.8
const TEXT_MAX_SEC = 6

export interface SpreadItem {
  text: string
  /** thứ tự trong danh sách người dùng nhập */
  index: number
  start: number
  end: number
}

export interface SpreadResult {
  items: SpreadItem[]
  /** tất cả dòng đều có chỗ */
  fits: boolean
  /** số dòng tối đa vừa với khoảng thân này */
  maxLines: number
  error?: string
}

export interface SpreadOptions {
  /** khoảng trống trước CTA / hết thân (giây) */
  guardEnd?: number
  /** điểm cắt hình trên timeline — chữ đổi đúng lúc đổi cảnh nếu lệch ≤ 0.3s */
  cuts?: number[]
}

/**
 * Rải `lines` trong [start, end] (giây timeline). Bước đều = (khoảng khả dụng − độ dài dòng cuối) / (n − 1);
 * mỗi dòng hiện ít nhất đủ đọc, kéo dài tới sát dòng kế (tối đa 6s) để màn hình không trống quá lâu.
 */
export function spreadTexts(lines: string[], start: number, end: number, opts: SpreadOptions = {}): SpreadResult {
  const list = lines.map((t) => t.trim()).filter(Boolean)
  const guard = opts.guardEnd ?? TEXT_GUARD_END
  const a = start + TEXT_LEAD
  const b = end - guard
  const W = b - a
  const maxLines = W > TEXT_MIN_SEC ? Math.max(0, Math.floor((W + TEXT_GAP) / (TEXT_MIN_SEC + TEXT_GAP))) : 0
  if (!list.length) return { items: [], fits: true, maxLines }
  const n = list.length
  if (n > maxLines)
    return { items: [], fits: false, maxLines, error: `${n} dòng chữ không đủ chỗ trong thân ${(end - start).toFixed(1)}s — tối đa ${maxLines} dòng (bớt dòng hoặc tăng thời lượng).` }

  let dur = list.map(readSec)
  // tổng thời gian đọc + khoảng nghỉ vượt khoảng khả dụng → nén đều độ dài hiện (không dưới TEXT_MIN_SEC)
  const need = dur.reduce((s, d) => s + d, 0) + TEXT_GAP * (n - 1)
  if (need > W) {
    const k = (W - TEXT_GAP * (n - 1)) / dur.reduce((s, d) => s + d, 0)
    dur = dur.map((d) => Math.max(TEXT_MIN_SEC, d * k))
  }
  // điểm bắt đầu cách đều; dòng cuối kết thúc trước b
  const starts: number[] = []
  if (n === 1) starts.push(a + Math.max(0, Math.min(W - dur[0], (W - dur[0]) * 0.15)))
  else {
    const step = (W - dur[n - 1]) / (n - 1)
    for (let i = 0; i < n; i++) starts.push(a + i * step)
  }
  // đổi chữ đúng lúc cắt cảnh (nếu gần) mà không phá thứ tự / khoảng nghỉ tối thiểu
  const cuts = [...(opts.cuts ?? [])].sort((x, y) => x - y)
  for (let i = 0; i < n; i++) {
    const lo = i === 0 ? a : starts[i - 1] + Math.min(dur[i - 1], TEXT_MIN_SEC) + TEXT_GAP
    const hi = b - dur[i] - (n - 1 - i) * (TEXT_MIN_SEC + TEXT_GAP)
    let best: number | null = null
    for (const c of cuts) if (c >= lo && c <= hi && Math.abs(c - starts[i]) <= 0.3 && (best === null || Math.abs(c - starts[i]) < Math.abs(best - starts[i]))) best = c
    if (best !== null) starts[i] = best
  }
  const items: SpreadItem[] = list.map((text, i) => {
    const s = starts[i]
    const next = i + 1 < n ? starts[i + 1] - TEXT_GAP : b
    const e = clamp(Math.max(s + dur[i], Math.min(next, s + TEXT_MAX_SEC)), s + TEXT_MIN_SEC, Math.max(s + TEXT_MIN_SEC, next))
    return { text, index: i, start: Math.round(s * 1000) / 1000, end: Math.round(Math.min(e, b) * 1000) / 1000 }
  })
  return { items, fits: true, maxLines }
}
