/**
 * (0.9.6) TÍT VỪA KHUNG (hàm thuần, dùng chung main + giao diện): tít trong box tin tức / khung tít có nằm gọn ≤ 4 dòng ở
 * cỡ chữ dễ đọc không, cắt tít theo luật khi không có Claude, kiểm tra Claude không bịa số khi rút gọn.
 */
import type { AspectRatio } from '../schema/project'
import { fitNewsbox, fitNewscard } from '../brain/graphics'

export type TitleKind = 'newsbox' | 'newscard'

/** cỡ chữ tối thiểu «dễ đọc» của tít (px trên khung 1080 / 1920) */
const READABLE: Record<TitleKind, { v: number; h: number }> = { newsbox: { v: 64, h: 56 }, newscard: { v: 52, h: 46 } }

/** tít nằm gọn ≤ 4 dòng ở cỡ dễ đọc (hàm thuần) */
export function titleFits(text: string, ar: AspectRatio, kind: TitleKind, hasKicker = true): boolean {
  const fit = kind === 'newsbox' ? fitNewsbox(text, ar) : fitNewscard(text, ar, hasKicker)
  const min = ar === '9:16' ? READABLE[kind].v : READABLE[kind].h
  return fit.lines <= 4 && fit.fontSize >= min
}

/** số ký tự nên nhắm khi viết lại (để Claude có con số cụ thể) */
export const titleBudget = (ar: AspectRatio): number => (ar === '9:16' ? 48 : 56)

const tidy = (t: string): string => t.replace(/[\s,;:–—-]+$/, '').trim()

/**
 * Cắt tít cho vừa (hàm thuần): giữ nhiều cụm đầu nhất (tách ở , ; : ! ? … – —) mà vẫn vừa; cụm đầu đã quá dài → giữ nhiều
 * chữ đầu nhất + «…». Lấy cách nào giữ được nhiều chữ hơn (cắt theo cụm được ưu tiên nếu không ngắn hơn quá nhiều).
 */
export function rulesCompact(text: string, fits: (t: string) => boolean): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t || fits(t)) return t
  const clauses = t.split(/(?<=[,;:!?…])\s+|\s+[–—-]\s+/).filter(Boolean)
  let byClause = ''
  for (const c of clauses) {
    const next = byClause ? `${byClause} ${c}` : c
    if (!fits(tidy(next))) break
    byClause = next
  }
  byClause = tidy(byClause)
  let byWord = ''
  for (const w of t.split(' ')) {
    const next = byWord ? `${byWord} ${w}` : w
    if (!fits(`${tidy(next)}…`)) break
    byWord = next
  }
  byWord = byWord ? `${tidy(byWord)}…` : ''
  if (byClause && byClause.length >= byWord.length * 0.6) return byClause
  return byWord || byClause || t
}

/** các con số trong chữ (bỏ dấu phân cách: «9.000» = «9000») */
const numbers = (s: string): string[] => (s.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/[.,]/g, ''))

/** Claude không được bịa số: mọi con số trong tít mới phải có trong tít cũ / lời hook (hàm thuần) */
export function keepsNumbers(out: string, source: string): boolean {
  const have = new Set(numbers(source))
  return numbers(out).every((n) => have.has(n))
}
