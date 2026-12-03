/**
 * MÃ SẢN PHẨM: chuẩn hoá & so khớp ("A-004", "a004", "A 004" là một mã).
 */

/** Chuẩn hoá mã: bỏ dấu cách/gạch/chấm, viết hoa */
export const normCode = (c: string): string =>
  c
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^0-9a-z]/gi, '')
    .toUpperCase()

/** Mẫu mã SP thường gặp: 1–4 chữ + (gạch) + 2–4 số + (chữ), ví dụ A-004, MC570, UNI52 */
const CODE_RE = /(?<![\p{L}\d])([A-Za-z]{1,4})([ ._-]?)(\d{2,4})([A-Za-z]{0,3})(?![\p{L}\d/:])/gu

/** Các mã trong một đoạn chữ: mã đã biết (ưu tiên) + mã theo mẫu */
export function codesInText(text: string, known: string[] = []): string[] {
  const out = new Set<string>()
  const flat = normCode(text)
  for (const k of known) {
    const n = normCode(k)
    if (n.length >= 3 && flat.includes(n)) out.add(k.toUpperCase())
  }
  for (const m of text.matchAll(CODE_RE)) {
    // cách bằng dấu cách chỉ nhận khi phần chữ viết hoa ("MC 570"), tránh "Live 27"
    if (m[2] === ' ' && m[1] !== m[1].toUpperCase()) continue
    const raw = `${m[1]}-${m[3]}${m[4]}`.toUpperCase()
    const n = normCode(raw)
    // bỏ thứ trông như đơn vị/ngày giờ: "TH11", "H22", "K900"…
    if (/^(TH|THANG|H|K|KG|ML|W|V|L|NGAY|GIO|P)\d/.test(n)) continue
    const hit = known.find((k) => normCode(k) === n)
    out.add(hit ? hit.toUpperCase() : raw)
  }
  return [...out]
}

/** Hai danh sách mã có chung mã nào không */
export function sharesCode(a: string[], b: string[]): boolean {
  const s = new Set(a.map(normCode))
  return b.some((c) => s.has(normCode(c)))
}

/** Tên file kiểu máy quay/điện thoại (C5022, DSC_0012, IMG_1234, GH010123…) — số thứ tự, KHÔNG phải mã SP */
export function isCameraName(stem: string): boolean {
  return /^(?:C|A\d{3}C|DSC[FN]?|IMG|MVI|MVC|VID|PXL|DJI|GOPR|G[HXL]\d{0,2}|MAH|CLIP|MOV|SAM|P\d{0,2}|_?MG|FILE|REC|VIDEO|Video)[ _-]?\d{3,}(?:[ _-]?\d+)*$/i.test(stem.trim())
}

/** Mã SP trong tên file: bỏ qua tên kiểu máy quay (trừ khi đúng mã kịch bản) */
export function fileNameCodes(name: string, known: string[] = []): string[] {
  const stem = name.replace(/\.[^.]+$/, '')
  if (isCameraName(stem)) {
    const n = normCode(stem)
    return known.filter((k) => normCode(k) === n).map((k) => k.toUpperCase())
  }
  return codesInText(stem, known)
}
