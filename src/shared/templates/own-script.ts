/**
 * (0.11) KỊCH BẢN NGƯỜI DÙNG TỰ VIẾT: dán nguyên bài → mở đầu, các ý, lời kết. Lời giữ nguyên chữ, chỉ bỏ nhãn chỉ dẫn («Mở đầu:»,
 * «Kết:») vì giọng đọc không đọc nhãn (hàm thuần).
 * (0.14) Dán nhiều bài, mỗi bài mở bằng dòng «Video 1», «Video 2»… → mỗi video đọc một bài.
 * (0.17) Video chỉ có nhạc và chữ thì mỗi dòng là một câu trên hình, xem `text-form.ts`.
 */
import type { Point } from './job'
import { QUIET_TAIL, readSec, type VoicePace } from './timing'

/** khoảng 2,5 phút đọc — dài hơn thì không còn là video ngắn */
export const OWN_MAX = 2500
/** số bài dán một lần */
export const OWN_SCRIPTS = 10
const MAX_POINTS = 7
const MAX_SAY = 700
const MAX_HOOK = 400

export interface OwnScript {
  hook: string
  hookTitle: string
  points: Point[]
  ending: string
}

/** tít rút từ câu dài: cắt ở ranh giới từ, tối đa `max` ký tự */
export function shortTitle(text: string, max = 44): string {
  const t = text.replace(/\s+/g, ' ').replace(/[.!…]+$/, '').trim()
  if (t.length <= max) return t
  const first = t.split(/[.,;:!?–—]/)[0].trim()
  if (first.length >= 8 && first.length <= max) return first
  const cut = t.slice(0, max + 1)
  return cut.slice(0, Math.max(8, cut.lastIndexOf(' '))).replace(/[\s,;:]+$/, '')
}

const one = (s: string): string => s.replace(/\s+/g, ' ').trim()
const join = (a: string, b: string): string => one(`${a}${/[.!?…,;:]$/.test(a) || !a ? '' : '.'} ${b}`)
const sentences = (s: string): string[] => one(s).split(/(?<=[.!?…])\s+/).filter(Boolean)

/** gom câu thành khúc ≤ max ký tự; câu quá dài thì cắt ở chỗ hết từ */
function chunk(text: string, max: number): string[] {
  const out: string[] = []
  let now = ''
  for (const s of sentences(text)) {
    let rest = s
    while (rest.length > max) {
      const at = rest.lastIndexOf(' ', max)
      const head = rest.slice(0, at > 0 ? at : max)
      if (now) out.push(now)
      now = ''
      out.push(head)
      rest = rest.slice(head.length).trim()
    }
    if (now && now.length + rest.length + 1 > max) {
      out.push(now)
      now = rest
    } else now = one(`${now} ${rest}`)
  }
  if (now) out.push(now)
  return out
}

const HOOK = /^(?:hook|mở đầu|mở bài|câu mở đầu|lời mở đầu)\s*(?:[:：]|[-–—]\s|$)\s*/i
const END = /^(?:kết|lời kết|kết bài|kết thúc|cta|câu chốt)\s*(?:[:：]|[-–—]\s|$)\s*/i
const LABEL = /^((?:ý|lỗi|mẹo|bước|cách|bí quyết|lý do|điều|phần|lưu ý)\s*(?:số\s*)?\d{1,2})\s*(?:[:：.)]|[-–—]\s|$)\s*/i
const NUMBER = /^(?:\d{1,2}\s*[.)/]\s+|[-•*]\s+)/
const LAST = /^(?:vậy|tóm lại|nhớ|lưu lại|lưu video|theo dõi|chúc|đừng quên|còn bạn|bấm|để lại)(?!\p{L})/iu

interface Block {
  role: 'hook' | 'end' | 'point' | ''
  label?: string
  title?: string
  say: string
}

function blockOf(raw: string): Block {
  const lines = raw.split('\n').map((x) => x.trim()).filter(Boolean)
  let role: Block['role'] = ''
  let label: string | undefined
  const strip = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(lines[0])
    if (m) lines[0] = lines[0].slice(m[0].length)
    return m
  }
  if (strip(HOOK)) role = 'hook'
  else if (strip(END)) role = 'end'
  else {
    strip(NUMBER)
    const m = strip(LABEL)
    if (m) {
      role = 'point'
      label = m[1].replace(/\s+/g, ' ').slice(0, 24)
    }
  }
  const left = lines.filter(Boolean)
  // dòng đầu ngắn, không phải câu trọn → là tít; phần dưới là lời đọc
  const headed = left.length > 1 && left[0].length <= 60 && !/[.,;…]$/.test(left[0])
  const title = headed ? left[0].replace(/\s*[:：]$/, '') : undefined
  const say = (headed ? left.slice(1) : left).reduce(join, '')
  return { role, ...(label ? { label } : {}), ...(title ? { title } : {}), say }
}

/** null = chưa đủ (cần mở đầu và ít nhất một ý) */
export function parseScript(text: string): OwnScript | null {
  const clean = text.replace(/\r\n?/g, '\n').trim()
  if (!clean) return null
  let raw = clean.split(/\n[ \t]*\n+/).filter((x) => x.trim())
  if (raw.length === 1) raw = clean.split('\n').filter((x) => x.trim())
  if (raw.length === 1) {
    const s = sentences(raw[0])
    raw = [s[0] ?? '', ...chunk(s.slice(1).join(' '), 180)].filter(Boolean)
  }
  const blocks = raw.map(blockOf).filter((b) => b.say)
  if (!blocks.length) return null

  const at = blocks.findIndex((b) => b.role === 'hook')
  const open = blocks.splice(at >= 0 ? at : 0, 1)[0]
  let end = ''
  const e = blocks.findIndex((b) => b.role === 'end')
  if (e >= 0) end = blocks.splice(e, 1)[0].say
  else {
    const z = blocks[blocks.length - 1]
    if (z && !z.role && !z.title && blocks.length >= 2 && z.say.length <= MAX_HOOK && (LAST.test(z.say) || blocks.slice(0, -1).every((b) => b.role === 'point'))) end = blocks.pop()!.say
  }
  const [hook, ...over] = chunk(open.say, MAX_HOOK)
  const [ending = '', ...tail] = chunk(end, MAX_HOOK)
  let list: Block[] = [...over.map((say): Block => ({ role: '', say })), ...blocks, ...tail.map((say): Block => ({ role: '', say }))].flatMap((b) => chunk(b.say, MAX_SAY).map((say, i): Block => (i ? { role: '', say } : { ...b, say })))
  // nhiều hơn 7 ý → gộp hai ý ngắn nhất đứng cạnh nhau
  while (list.length > MAX_POINTS) {
    let k = 0
    for (let i = 1; i < list.length - 1; i++) if (list[i].say.length + list[i + 1].say.length < list[k].say.length + list[k + 1].say.length) k = i
    const say = join(list[k].say, list[k + 1].say)
    if (say.length > MAX_SAY) return null
    list = [...list.slice(0, k), { ...list[k], say }, ...list.slice(k + 2)]
  }
  if (!hook || !list.length) return null
  return {
    hook,
    hookTitle: open.title ?? '',
    points: list.map((b) => ({ ...(b.label ? { label: b.label } : {}), title: b.title ?? shortTitle(b.say), ...(b.title ? {} : { auto: true }), say: b.say })),
    ending,
  }
}

/**
 * kịch bản → chữ để người dùng sửa tiếp trong ô «Tự viết» (đọc lại bằng parseScript ra đúng kịch bản đó). Ý nào chưa có nhãn thì ghi
 * «Ý 1», «Ý 2» cho dễ sửa; (0.16) `asTyped` = giữ đúng như người dùng đã ghi, không thêm nhãn hay tít họ không ghi
 */
export function scriptText(s: { hook: string; hookTitle?: string; points: { label?: string; title: string; say: string; auto?: boolean }[]; ending: string }, asTyped = false): string {
  return [
    `Mở đầu: ${s.hookTitle ? `${s.hookTitle}\n` : ''}${s.hook}`,
    ...s.points.map((p, i) => {
      const label = p.label && LABEL.test(p.label) ? p.label : asTyped ? '' : `Ý ${i + 1}`
      return `${label ? `${label}: ` : ''}${asTyped && p.auto ? '' : `${p.title}\n`}${p.say}`
    }),
    ...(s.ending ? [`Kết: ${s.ending}`] : []),
  ].join('\n\n')
}

/** dòng mở đầu một bài: «Video 2», «Kịch bản 3: Dấu hiệu rò gas», «=== Clip 1 ===» */
const HEADER = /^[=\-–—*#\s]*(?:video|clip|kịch bản)\s*(?:số\s*)?\d{1,2}(?!\d)\s*(?:[:：.)–—-]\s*(.*?))?[=\-–—*#\s]*$/i
/** «Bài 2» chỉ tính khi đứng một mình: «Bài 2: Gập bụng» là nội dung của một video tập luyện */
const HEADER_BAI = /^[=\-–—*#\s]*bài\s*(?:số\s*)?\d{1,2}\s*[:：.]?[=\-–—*#\s]*$/i

/** một bài trong ô «Tự viết»; `script` null = chưa đủ mở đầu và nội dung, hoặc dài quá */
export interface OwnPart {
  script: OwnScript | null
  chars: number
}

/**
 * (0.14) các bài dán một lần, chia theo dòng «Video 1», «Video 2»… Chữ sau dấu hai chấm là tên bài (không đọc) khi bài có ghi «Mở
 * đầu:», còn không thì là câu đầu của bài. Không có dòng nào như vậy thì cả ô là một bài. `read` = cách đọc một bài
 */
export function ownParts(text: string, read: (text: string) => OwnScript | null = parseScript): OwnPart[] {
  const parts: { name: string; lines: string[] }[] = []
  const before: string[] = []
  let alone = false
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const h = HEADER.exec(line.trim()) ?? HEADER_BAI.exec(line.trim())
    if (h) {
      alone ||= h[0].toLowerCase().includes('bài')
      parts.push({ name: (h[1] ?? '').trim(), lines: [] })
    } else if (parts.length) parts[parts.length - 1].lines.push(line)
    else if (line.trim()) before.push(line.trim())
  }
  const part = (t: string): OwnPart => ({ script: read(t), chars: t.trim().length })
  // trên bài đầu chỉ được có tên cả tệp («Kịch bản tháng 12»); có cả câu thì đó là một bài đang nhắc tới clip 1, clip 2
  const titled = before.length === 1 && parts.length > 1 && !alone && before[0].length <= 80 && !/[.!?…,:;]$/.test(before[0])
  if (!parts.length || (before.length && !titled)) return text.trim() ? [part(text)] : []
  return parts.map(({ name, lines }) => part([...(name && !lines.some((l) => HOOK.test(l.trim())) ? [name] : []), ...lines].join('\n')))
}

/** các bài đọc được, theo thứ tự video */
export const parseScripts = (text: string): OwnScript[] => ownParts(text).flatMap((x) => (x.script ? [x.script] : []))

/** nhiều kịch bản → chữ để sửa tiếp trong ô «Tự viết» (đọc lại bằng parseScripts ra đúng từng bài) */
export const scriptsText = (list: (Parameters<typeof scriptText>[0] & { angle?: string })[], asTyped = false): string =>
  list.length === 1 ? scriptText(list[0], asTyped) : list.map((s, i) => `=== Video ${i + 1}${s.angle ? `: ${s.angle}` : ''} ===\n\n${scriptText(s, asTyped)}`).join('\n\n')

/** video đọc kịch bản này dài khoảng mấy giây; biết giọng nào đọc thì tính theo tốc độ thật của giọng đó (0.16) */
export function scriptSec(s: Pick<OwnScript, 'hook' | 'ending'> & { points: { say: string }[] }, voice?: VoicePace | null): number {
  return Math.round([s.hook, ...s.points.map((p) => p.say), s.ending].reduce((a, x) => a + readSec(x, voice), 0) + (voice ? QUIET_TAIL : 0))
}
