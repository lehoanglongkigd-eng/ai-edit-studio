/**
 * (0.17) VIDEO CHỈ CÓ NHẠC VÀ CHỮ: mỗi dòng là một câu hiện trên hình, đứng đủ lâu để đọc rồi nhường câu sau. Kịch bản vẫn là «mở đầu,
 * các ý, lời kết» như video đọc lời, chỉ khác `title` là chữ người xem thấy và không ai đọc `say` (hàm thuần)
 */
import type { Point } from './job'
import { ownParts, type OwnPart, type OwnScript } from './own-script'
import { snap, type SectionTiming, type Span } from './timing'

/** một câu trên hình dài tối đa ngần này ký tự, dài hơn thì tách thành hai câu */
export const LINE_MAX = 70
/** số câu ở giữa (không kể câu mở đầu và câu kết) */
export const LINES_MAX = 12
/** nhạc ngân thêm sau câu cuối */
export const TEXT_TAIL = 0.8

/** ép nhanh nhất chừng này phần thời gian thường, nhanh hơn nữa là đọc không kịp */
const SQUEEZE = 0.85

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))

/** một câu phải đứng trên hình bao lâu: liếc thấy chữ mới mất gần một giây, rồi đọc chừng ba chữ mỗi giây */
export const lineSec = (text: string): number => Math.round(clamp(0.9 + 0.32 * words(text), 1.8, 4.8) * 100) / 100

/** cả video dài chừng mấy giây */
export const textSec = (s: { hook: string; points: { label?: string; title: string }[]; ending: string }): number =>
  Math.round([s.hook, ...s.points.map((p) => [p.label, p.title].filter(Boolean).join(' ')), ...(s.ending ? [s.ending] : [])].reduce((a, x) => a + lineSec(x), 0) + TEXT_TAIL)

/**
 * câu nào đứng từ giây nào tới giây nào: theo số chữ phải đọc, co giãn cho vừa số giây đã đặt (`sec`; bỏ trống = để tự nhiên), rồi dời chỗ
 * đổi câu về đúng nhịp nhạc gần nhất. Câu nào cũng còn đủ lâu để đọc, câu cuối đứng tới hết video
 */
export function textSpans(lines: string[], o: { sec?: number; beats?: number[]; downbeats?: number[] } = {}): { spans: Span[]; total: number } {
  const r3 = (v: number): number => Math.round(v * 1000) / 1000
  const need = lines.map(lineSec)
  const k = o.sec ? clamp((o.sec - TEXT_TAIL) / need.reduce((a, b) => a + b, 0), SQUEEZE, 1.6) : 1
  const starts = [0]
  let want = 0
  need.slice(0, -1).forEach((n) => {
    want += n * k
    const least = starts[starts.length - 1] + Math.max(1.4, n * 0.8)
    const at = Math.max(least, want)
    starts.push(r3(snap(at, Math.max(least, at - 0.35), at + 0.35, o.beats, o.downbeats) ?? at))
  })
  const last = need[need.length - 1] ?? 0
  const total = r3(Math.max(starts[starts.length - 1] + Math.max(1.4, last * 0.85), want + last * k) + TEXT_TAIL)
  return { spans: starts.map((s, i) => ({ start: s, end: starts[i + 1] ?? total })), total }
}

/** mốc thời gian của video chỉ có chữ, cùng khuôn với video đọc lời: câu mở đầu là phần mở, các câu sau là thân */
export interface TextTiming extends SectionTiming {
  spans: Span[]
}
export function textTiming(lines: string[], o: Parameters<typeof textSpans>[1] = {}): TextTiming {
  const { spans, total } = textSpans(lines, o)
  return { spans, hook: spans[0], body: { start: spans[0].end, end: total }, cta: null, total, narration: null, warnings: [] }
}

/** (0.17.1) câu Claude viết thường dài chừng này chữ; bản trước tính 6 chữ nên video đặt 20 giây ra 26 */
const USUAL = 7
const USUAL_SEC = 0.9 + 0.32 * USUAL
/** video dài `sec` giây thì nên có mấy câu ở giữa */
export const linesIn = (sec: number): number => Math.round(clamp((sec - TEXT_TAIL) / USUAL_SEC - 2, 2, LINES_MAX))
/** (0.17.1) cả bài nên dài chừng mấy chữ, kể cả câu mở đầu và câu kết */
export function wordsFor(sec: number): number {
  const n = linesIn(sec) + 2
  return Math.round(clamp((sec - TEXT_TAIL - 0.9 * n) / 0.32, 5 * n, 8 * n))
}
/** (0.17.1) ép nhanh nhất có thể mà vẫn dài quá số giây đã đặt → phải viết gọn lại */
export const tooLong = (s: Parameters<typeof textSec>[0], sec: number): boolean => (textSec(s) - TEXT_TAIL) * SQUEEZE + TEXT_TAIL > sec * 1.08

/** câu quá dài → tách ở dấu câu gần giữa nhất, không có thì ở chỗ hết từ */
export function splitLine(text: string, max = LINE_MAX): string[] {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t ? [t] : []
  const mid = t.length / 2
  const near = (re: RegExp): number => [...t.matchAll(re)].map((m) => m.index + m[0].length).filter((i) => i > 8 && i < t.length - 8).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0] ?? 0
  const at = near(/[,.;:!?…–—]\s/g) || near(/\s/g) || max
  return [...splitLine(t.slice(0, at).replace(/[\s,;:–—]+$/, ''), max), ...splitLine(t.slice(at), max)]
}

const HOOK = /^(?:hook|mở đầu|mở bài|câu mở đầu)\s*[:：]\s*/i
const END = /^(?:kết|lời kết|câu kết|kết thúc|cta|câu chốt)\s*[:：]\s*/i
const LABEL = /^((?:bước|mẹo|cách|lỗi|lý do|ý|bí quyết|lưu ý)\s*(?:số\s*)?\d{1,2})\s*[:：.)–—-]\s*/i
const BULLET = /^(?:\d{1,2}\s*[.)/]\s+|[-•*]\s+)/

/** mỗi dòng người dùng gõ là một câu trên hình; dòng đầu là câu mở đầu. null = chưa đủ hai câu */
export function parseLines(text: string): OwnScript | null {
  let hook = ''
  let ending = ''
  const points: Point[] = []
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = raw.replace(/\s+/g, ' ').trim().replace(BULLET, '')
    if (!line) continue
    if (END.test(line)) {
      ending = line.replace(END, '').slice(0, 90)
      continue
    }
    const first = HOOK.test(line)
    line = line.replace(HOOK, '')
    if (first || (!hook && !points.length)) {
      const [head, ...rest] = splitLine(line, 90)
      hook = head ?? ''
      points.push(...rest.map((t) => ({ title: t, say: t })))
      continue
    }
    const label = LABEL.exec(line)?.[1]
    splitLine(label ? line.replace(LABEL, '') : line).forEach((t, i) => points.push({ ...(label && !i ? { label: label.replace(/\s+/g, ' ').slice(0, 24) } : {}), title: t, say: t.length > 1 ? t : `${t}.` }))
  }
  if (!hook || !points.length) return null
  return { hook, hookTitle: hook, points: points.slice(0, LINES_MAX), ending }
}

export const lineParts = (text: string): OwnPart[] => ownParts(text, parseLines)
export const parseLineScripts = (text: string): OwnScript[] => lineParts(text).flatMap((x) => (x.script ? [x.script] : []))

/** kịch bản → chữ để sửa tiếp trong ô «Tự viết», mỗi câu một dòng */
export const linesText = (list: { hook: string; hookTitle?: string; points: { label?: string; title: string }[]; ending: string; angle?: string }[]): string =>
  list
    .map((s, i) =>
      [
        ...(list.length > 1 ? [`=== Video ${i + 1}${s.angle ? `: ${s.angle}` : ''} ===`] : []),
        `Mở đầu: ${s.hookTitle || s.hook}`,
        ...s.points.map((p) => `${p.label ? `${p.label}: ` : ''}${p.title}`),
        ...(s.ending ? [`Kết: ${s.ending}`] : []),
      ].join('\n'),
    )
    .join('\n\n')
