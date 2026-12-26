/**
 * (0.10) SOÁT LỜI cho mẫu Kiến thức / Beauty — hàm thuần, dùng cả lúc dựng lẫn trên form:
 *  - `riskyClaims`: câu dễ bị coi là quảng cáo quá mức cho mỹ phẩm / máy chăm sóc cá nhân (trị nám, dứt điểm, 100%…);
 *  - `strayNumbers`: con số trong lời không có trong thông tin người dùng đưa → có thể AI bịa.
 * Chỉ BÁO cho người dùng xem lại, không tự sửa lời.
 */
const CLAIMS: RegExp[] = [
  /(?<!\p{L})(?:đặc trị|điều trị|chữa trị|chữa khỏi|trị (?:mụn|nám|tàn nhang|thâm|sẹo|gàu|rụng|hói|viêm|ngứa|nấm|bệnh|dứt|tận gốc))(?!\p{L})/giu,
  /(?<!\p{L})(?:dứt điểm|tận gốc|khỏi hẳn|vĩnh viễn|cam kết|đảm bảo hiệu quả|thần kỳ|tức thì|ngay lập tức|tuyệt đối an toàn|không tác dụng phụ)(?!\p{L})/giu,
  /(?<![\p{L}\d])100\s?%/gu,
  /(?<!\p{L})(?:tốt nhất|hàng đầu|số (?:1|một) (?:việt nam|thế giới|thị trường))(?!\p{L})/giu,
]

export function riskyClaims(text: string): string[] {
  const t = text.normalize('NFC')
  return [...new Set(CLAIMS.flatMap((re) => [...t.matchAll(re)].map((m) => m[0].toLowerCase())))]
}

const NUM = /\d+(?:[.,]\d+)*/g
/** số đếm ý trong tít («3 lỗi», «bước 2») không phải số liệu */
const COUNT_AFTER = /^\s*(?:lỗi|bước|mẹo|cách|điều|lưu ý|ý|bí quyết|sai lầm|thói quen|dấu hiệu|lý do)(?!\p{L})/iu
const COUNT_BEFORE = /(?:lỗi|bước|mẹo|cách|điều|ý|bí quyết|thứ|số)\s*$/iu
const canon = (n: string): string => n.replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.')

/** số có trong `text` mà không có trong `sources` (giữ dạng viết gốc) */
export function strayNumbers(text: string, sources: string[]): string[] {
  const known = new Set((sources.join(' \n ').match(NUM) ?? []).map(canon))
  const t = text.normalize('NFC')
  const out: string[] = []
  for (const m of t.matchAll(NUM)) {
    if (known.has(canon(m[0]))) continue
    const small = /^\d$/.test(m[0])
    if (small && (COUNT_AFTER.test(t.slice(m.index + m[0].length)) || COUNT_BEFORE.test(t.slice(0, m.index)))) continue
    out.push(m[0])
  }
  return [...new Set(out)]
}
