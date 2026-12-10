/**
 * KỊCH BẢN TỪNG VIDEO (0.9.2) — đọc file kịch bản hoặc chữ dán vào thành danh sách { hook, tít?, lời thân? } cho từng video.
 * Hàm thuần, dùng chung cho Mẫu nhanh (mỗi video một hook) và Edit theo mẫu (mỗi video một hook / nội dung).
 *
 * Nhận được:
 *  - bảng (Word / Excel): hàng tiêu đề có cột «Hook / Mở đầu / Chủ đề», tuỳ chọn «Tít», «Nội dung / Lời thân / Kịch bản»;
 *    không có cột hook mà có cột nội dung → câu đầu của nội dung là hook;
 *  - chữ thường: mỗi video một khối bắt đầu bằng «Video 1», «Clip 2», «Bản 3», «Kịch bản 4», «1.», «2)», «#3»…;
 *    trong khối có nhãn «Hook:», «Tít:», «Nội dung:» — hoặc không nhãn (dòng đầu = hook, các dòng sau = lời thân);
 *  - không đánh số: nhiều nhãn «Hook:» → mỗi nhãn một video; các đoạn cách nhau bởi dòng trống → mỗi đoạn một video;
 *    chỉ toàn dòng đơn → mỗi dòng một hook.
 */
export interface HookScriptItem {
  hook: string
  headline?: string
  narration?: string
}

/** bỏ dấu, chữ thường — GIỮ NGUYÊN số ký tự (chuỗi NFC) để cắt lại chuỗi gốc theo vị trí */
function foldKeep(s: string): string {
  return Array.from(s.normalize('NFC'), (ch) => (ch === 'đ' || ch === 'Đ' ? 'd' : (ch.normalize('NFD')[0] ?? ch).toLowerCase())).join('')
}
const cut = (s: string, n: number): string => Array.from(s.normalize('NFC')).slice(n).join('')
const tidy = (s: string): string =>
  s
    .replace(/\s+/g, ' ')
    .replace(/^["“”«»'‘’\s]+|["“”«»'‘’\s]+$/g, '')
    .trim()

/** dấu mở khối video: «Video 1:», «Clip 2 -», «Bản 3», «Kịch bản 4», «KB 5», «1.», «2)», «#3», «Video số 6» */
const MARK = /^\s*(?:[#*-]+\s*)?(?:(?:video|clip|ban|kich ban|kb)\s*(?:so\s*)?\d{1,2}\b\s*[:.)\-–—]?|\d{1,2}\s*[.):\-–—](?!\d)|#\s*\d{1,2}\b\s*[:.)\-–—]?)\s*/
/** nhãn trong khối */
const LABELS: { kind: 'hook' | 'headline' | 'narration'; re: RegExp }[] = [
  { kind: 'hook', re: /^\s*(?:[*-]\s*)?(?:hook|cau hook|loi hook|mo dau|cau mo dau|loi mo dau)\s*(?:\([^)]*\))?\s*[:：\-–—]\s*/ },
  { kind: 'headline', re: /^\s*(?:[*-]\s*)?(?:tit|tit box|tieu de|headline)\s*(?:\([^)]*\))?\s*[:：\-–—]\s*/ },
  { kind: 'narration', re: /^\s*(?:[*-]\s*)?(?:noi dung|loi than|than|than video|kich ban|loi doc|loi thoai|voice|body|content|script)\s*(?:\([^)]*\))?\s*[:：\-–—]\s*/ },
]

function markerLen(line: string): number | null {
  const m = MARK.exec(foldKeep(line))
  return m ? m[0].length : null
}
function labelOf(line: string): { kind: 'hook' | 'headline' | 'narration'; rest: string } | null {
  const f = foldKeep(line)
  for (const l of LABELS) {
    const m = l.re.exec(f)
    if (m) return { kind: l.kind, rest: cut(line, m[0].length).trim() }
  }
  return null
}

/** câu đầu (tới dấu . ! ? đầu tiên sau ít nhất 4 chữ) + phần còn lại */
function firstSentence(s: string): [string, string] {
  const m = /^(.{12,}?[.!?…])\s+(.+)$/s.exec(s.trim())
  return m ? [m[1].trim(), m[2].trim()] : [s.trim(), '']
}

function item(hook: string, headline: string, narration: string): HookScriptItem | null {
  let h = tidy(hook).slice(0, 400)
  let n = tidy(narration).slice(0, 4000)
  if (!h && n) [h, n] = firstSentence(n)
  if (h.length < 2) return null
  const t = tidy(headline).slice(0, 200)
  return { hook: h, ...(t ? { headline: t } : {}), ...(n.length >= 2 ? { narration: n } : {}) }
}

function parseBlock(lines: string[]): HookScriptItem | null {
  const got: Record<'hook' | 'headline' | 'narration', string[]> = { hook: [], headline: [], narration: [] }
  const plain: string[] = []
  let mode: keyof typeof got | null = null
  for (const raw of lines) {
    const t = raw.trim()
    if (!t) continue
    const lab = labelOf(t)
    if (lab) {
      mode = lab.kind
      if (lab.rest) got[mode].push(lab.rest)
      continue
    }
    if (mode) got[mode].push(t)
    else plain.push(t)
  }
  if (!got.hook.length && !got.narration.length && !got.headline.length) {
    // không nhãn: dòng đầu = hook, còn lại = lời thân
    return item(plain[0] ?? '', '', plain.slice(1).join(' '))
  }
  // dòng không nhãn đứng trước nhãn: thiếu hook thì làm hook, có rồi thì là tiêu đề khối → bỏ
  const hook = got.hook.length ? got.hook.join(' ') : plain.join(' ')
  return item(hook, got.headline.join(' '), got.narration.join(' '))
}

/** chữ thường / file .txt / chữ thô của Word → danh sách kịch bản từng video */
export function parseHookScript(text: string): HookScriptItem[] {
  const all = text.normalize('NFC').replace(/\r\n?/g, '\n').split('\n')
  const keep = (xs: (HookScriptItem | null)[]): HookScriptItem[] => xs.filter((x): x is HookScriptItem => x !== null).slice(0, 20)

  // 1) có đánh số khối
  if (all.some((l) => markerLen(l) !== null)) {
    const blocks: string[][] = []
    let cur: string[] | null = null
    for (const ln of all) {
      const m = markerLen(ln)
      if (m !== null) {
        cur = []
        blocks.push(cur)
        const rest = cut(ln, m).trim()
        if (rest) cur.push(rest)
      } else if (cur) cur.push(ln)
      // dòng trước dấu đầu tiên (tên file, ghi chú chung) → bỏ
    }
    const out = keep(blocks.map(parseBlock))
    if (out.length) return out
  }
  // 2) nhiều nhãn «Hook:» → mỗi nhãn mở một video
  const hookAt = all.map((l, i) => (labelOf(l.trim())?.kind === 'hook' ? i : -1)).filter((i) => i >= 0)
  if (hookAt.length > 1) return keep(hookAt.map((at, k) => parseBlock(all.slice(at, hookAt[k + 1] ?? all.length))))
  // 3) các đoạn cách nhau dòng trống
  const paras: string[][] = []
  let p: string[] = []
  for (const ln of all) {
    if (ln.trim()) p.push(ln)
    else if (p.length) {
      paras.push(p)
      p = []
    }
  }
  if (p.length) paras.push(p)
  if (paras.length > 1) {
    // toàn đoạn một dòng → mỗi dòng một hook
    if (paras.every((x) => x.length === 1)) return keep(paras.map((x) => item(x[0], '', '')))
    return keep(paras.map(parseBlock))
  }
  if (!paras.length) return []
  // 4) một khối liền: có nhãn → một video; không nhãn → mỗi dòng một hook
  if (paras[0].some((l) => labelOf(l.trim()))) return keep([parseBlock(paras[0])])
  return keep(paras[0].map((l) => item(l, '', '')))
}

const COL = {
  hook: /^(hook|cau hook|loi hook|mo dau|cau mo dau|loi mo dau|chu de|topic)\b/,
  headline: /^(tit|tit box|tieu de|headline)\b/,
  narration: /^(noi dung|loi than|than|than video|kich ban|loi doc|loi thoai|voice|body|content|script)\b/,
}

/** bảng (mỗi hàng một video, hàng đầu có tiêu đề cột) → danh sách; null nếu bảng không có cột hook / nội dung */
export function hookScriptFromTable(rows: string[][]): HookScriptItem[] | null {
  for (let h = 0; h < Math.min(rows.length, 5); h++) {
    const head = rows[h].map((c) => foldKeep(c.trim()))
    const hi = head.findIndex((c) => COL.hook.test(c))
    const ti = head.findIndex((c, i) => i !== hi && COL.headline.test(c))
    const ni = head.findIndex((c, i) => i !== hi && i !== ti && COL.narration.test(c))
    if (hi < 0 && ni < 0) continue
    const out = rows
      .slice(h + 1)
      .map((r) => item(hi >= 0 ? (r[hi] ?? '') : '', ti >= 0 ? (r[ti] ?? '') : '', ni >= 0 ? (r[ni] ?? '') : ''))
      .filter((x): x is HookScriptItem => x !== null)
      .slice(0, 20)
    return out.length ? out : null
  }
  return null
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decode = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENT[e.toLowerCase()] ?? m),
  )

/** HTML (mammoth / bảng tính) → các bảng → hàng → ô chữ */
export function htmlTables(html: string): string[][][] {
  const tables: string[][][] = []
  for (const t of html.match(/<table[\s\S]*?<\/table>/gi) ?? []) {
    const rows: string[][] = []
    for (const tr of t.match(/<tr[\s\S]*?<\/tr>/gi) ?? []) {
      const cells = [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) =>
        decode(m[1].replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, ''))
          .replace(/[ \t]+/g, ' ')
          .trim(),
      )
      if (cells.some(Boolean)) rows.push(cells)
    }
    if (rows.length) tables.push(rows)
  }
  return tables
}
