/** (0.14) NHIỀU VIDEO MỘT LƯỢT THÌ LỜI PHẢI KHÁC NHAU: đo hai bài đọc giống nhau tới đâu (hàm thuần) */
import { foldText } from '../music-mood'

/** một bài đọc đem ra so */
export interface Spoken {
  hook: string
  title: string
  /** toàn bộ lời đọc */
  text: string
}

const grams = (s: string, n: number): Set<string> => {
  const w = foldText(s).split(' ').filter(Boolean)
  return new Set(w.length < n ? [w.join(' ')].filter(Boolean) : w.slice(n - 1).map((_, i) => w.slice(i, i + n).join(' ')))
}

/** phần cụm `n` chữ liền nhau có ở cả hai bên: 0 = khác hẳn, 1 = bài ngắn hơn nằm trọn trong bài kia */
export function alikeness(a: string, b: string, n = 4): number {
  const [x, y] = [grams(a, n), grams(b, n)]
  const min = Math.min(x.size, y.size)
  return min ? [...x].filter((g) => y.has(g)).length / min : 0
}

/**
 * hai video nghe như một: chép lại cả đoạn, mở đầu gần y nhau, hoặc trùng tít. Hai bài viết riêng về cùng một chuyện chỉ chung vài
 * phần trăm (tên sản phẩm, cụm quen miệng) nên một phần tư là đã chép lại
 */
export const soundsSame = (a: Spoken, b: Spoken): boolean =>
  alikeness(a.text, b.text) > 0.25 || alikeness(a.hook, b.hook, 2) > 0.6 || (foldText(a.title) !== '' && foldText(a.title) === foldText(b.title))

/** những bài lặp lại một bài đứng trước nó (số thứ tự từ 0) */
export function repeats(list: Spoken[]): number[] {
  const bad: number[] = []
  list.forEach((x, i) => {
    if (list.slice(0, i).some((y, j) => !bad.includes(j) && soundsSame(x, y))) bad.push(i)
  })
  return bad
}

/**
 * viết cho đủ `count` bài, `first` = các bài đầu đã có. Mỗi lượt `write` nhận số thứ tự các video còn trống (tối đa `most` video) và các
 * bài đã có. Bài nào gần như chép lại bài trước thì bỏ ra viết lại, một lần thôi. (0.15) Bài viết lại, và bài hỏng (undefined) được viết
 * bù, vào đúng chỗ video của nó vì mỗi video có thể mang chủ đề riêng. Trả về các bài theo thứ tự video và những bài vẫn còn giống bài khác
 */
export async function writeApart<T>(first: T[], count: number, most: number, write: (at: number[], done: T[], again: boolean) => Promise<(T | undefined)[]>, spoken: (x: T) => Spoken): Promise<{ list: T[]; same: number[] }> {
  const slots: (T | undefined)[] = Array.from({ length: count }, (_, i) => first[i])
  const filled = (): number[] => slots.flatMap((x, i) => (x === undefined ? [] : [i]))
  const empty = (): number[] => slots.flatMap((x, i) => (x === undefined ? [i] : []))
  const list = (): T[] => slots.filter((x): x is T => x !== undefined)
  let again = false
  for (let left = Math.ceil(empty().length / most) + 1; empty().length && left > 0; left--) {
    const at = empty().slice(0, most)
    const got = await write(at, list(), again)
    at.forEach((i, k) => (slots[i] = got[k]))
    const same = repeats(list().map(spoken))
    if (same.length && !again && left > 1) {
      again = true
      const have = filled()
      for (const k of same) slots[have[k]] = undefined
    }
  }
  return { list: list(), same: repeats(list().map(spoken)) }
}

/** lưu ý của từng video → một danh sách; mọi video cùng bị thì nói một lần, không thì ghi rõ video nào */
export function noteByVideo(lists: string[][]): string[] {
  const at = new Map<string, number[]>()
  lists.forEach((ws, i) => new Set(ws).forEach((w) => at.set(w, [...(at.get(w) ?? []), i + 1])))
  return [...at].map(([w, n]) => (n.length === lists.length ? w : `Video ${n.join(', ')}: ${w}`))
}
