/**
 * SOÁT LỖI KỊCH BẢN trước khi dựng (không chặn — chỉ báo trong báo cáo):
 *  - chỗ chưa điền ("XXX", "4.XXX", "…", "???")
 *  - giá nói ≠ giá trên màn hình cho cùng mã sản phẩm ("1 triệu tư" vs "1.390K")
 *  - cảnh không có lời thoại, kịch bản trống, câu lặp, câu quá dài
 */
import type { ScriptLint, ScriptSpec, SpecLine } from '@shared/brain/script-spec'
import { amountsNearCodes, codeKey, extractProductCodes, foldVi, formatVnd, sameAmount } from './numbers-vi'

const PLACEHOLDER_RE = /(?<![\p{L}])(?:\d+[.,]?)*[xX]{2,}(?:[.,][xX\d]+)*[kK]?(?![\p{L}])|\?{3,}|(?:^|[\s:：(\[])(?:…|\.{3,})(?=$|[\s)\]])/u
/** câu dài hơn mức này host khó nói một hơi */
export const LONG_LINE_WORDS = 35

const words = (s: string): number => (foldVi(s) ? foldVi(s).split(' ').length : 0)
const quote = (s: string, n = 60): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Giá nhắc kèm mã SP trong các câu (ưu tiên trong cảnh, không có thì cả kịch bản) */
function spokenAmounts(key: string, lines: SpecLine[]): { amounts: number[]; line?: SpecLine } {
  for (const l of lines) {
    const a = amountsNearCodes(l.text).get(key)
    if (a?.length) return { amounts: a, line: l }
  }
  return { amounts: [] }
}

export function lintSpec(spec: ScriptSpec): ScriptLint[] {
  const out: ScriptLint[] = []
  const all = spec.scenes.flatMap((s) => s.lines)
  if (!spec.scenes.length || !all.length) {
    out.push({ severity: 'error', code: 'empty-script', message: spec.scenes.length ? 'Kịch bản không có câu thoại nào (cột "Lời thoại" trống) — app không có gì để đối chiếu lần quay.' : 'Kịch bản trống — không đọc được phân cảnh nào.' })
    if (!spec.scenes.length) return out
  }
  const seen = new Map<string, SpecLine>()
  for (const sc of spec.scenes) {
    const where = `${sc.label}${sc.timeHint ? ` (${sc.timeHint})` : ''}`
    if (!sc.lines.length) out.push({ sceneId: sc.id, severity: 'info', code: 'no-lines', message: `${where}: không có lời thoại — cảnh sẽ dựng bằng hình/B-roll và chữ.` })
    for (const l of sc.lines) {
      if (PLACEHOLDER_RE.test(l.text)) out.push({ sceneId: sc.id, severity: 'warn', code: 'placeholder', message: `${where}: câu thoại còn chỗ chưa điền — "${quote(l.text)}". Host nói gì thì app cắt theo đó.` })
      const n = words(l.text)
      if (n > LONG_LINE_WORDS) out.push({ sceneId: sc.id, severity: 'warn', code: 'long-line', message: `${where}: câu dài ${n} từ — host khó nói một hơi, nên tách thành 2–3 câu.` })
      const key = foldVi(l.text)
      const first = seen.get(key)
      if (first && n >= 3) out.push({ sceneId: sc.id, severity: 'warn', code: 'duplicate-line', message: `${where}: câu "${quote(l.text)}" lặp lại (${first.id} và ${l.id}) — app khó biết lần quay nào thuộc câu nào.` })
      else if (!first) seen.set(key, l)
    }
    for (const st of sc.screenTexts) {
      if (PLACEHOLDER_RE.test(st.raw)) out.push({ sceneId: sc.id, severity: 'error', code: 'placeholder', message: `${where}: chữ trên màn hình còn chỗ chưa điền — "${st.raw}" sẽ hiện nguyên như vậy trên video.` })
      if (st.kind !== 'price') continue
      const code = st.code ?? extractProductCodes(`${st.label ?? ''} ${st.raw}`)[0] ?? (sc.productCodes.length === 1 ? sc.productCodes[0] : undefined)
      const want = [st.newPrice, st.oldPrice].filter((v): v is number => v !== undefined && Number.isFinite(v))
      const isOld = (v: number): boolean => v === st.oldPrice && v !== st.newPrice
      if (!code || !want.length) continue
      const key = codeKey(code)
      let found = spokenAmounts(key, sc.lines)
      if (!found.amounts.length) found = spokenAmounts(key, all)
      if (!found.amounts.length) continue
      for (const w of want) {
        if (found.amounts.some((a) => sameAmount(a, w))) continue
        // giá cũ chỉ đối chiếu khi host cũng nói giá cũ (≥ 2 con số)
        if (isOld(w) && found.amounts.length < 2) continue
        out.push({
          sceneId: sc.id,
          severity: 'error',
          code: 'price-mismatch',
          message: `${where}: giá ${code} trên màn hình "${st.raw}" (${formatVnd(w)}) khác lời thoại "${quote(found.line?.text ?? '')}" (${found.amounts.map(formatVnd).join(', ')}) — kiểm tra lại giá.`,
        })
      }
    }
  }
  return out
}
