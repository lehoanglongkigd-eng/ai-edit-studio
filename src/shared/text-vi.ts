/**
 * Xử lý văn bản tiếng Việt cho khớp kịch bản ↔ media ↔ lời đọc.
 * Tên file media thường không dấu ("bien-hoang-hon.mp4") nên mọi so khớp đều
 * thực hiện trên dạng CHUẨN HOÁ: chữ thường, bỏ dấu, đ→d.
 */
export function normalizeVi(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Tách tên file kiểu camelCase/snake/kebab thành từ */
export function splitFileName(name: string): string {
  return name
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
}

const STOPWORDS = new Set(
  (
    // tiếng Việt (đã bỏ dấu)
    'va voi cua la thi ma nhung cac mot nhung nay kia do day the nhu de cho tu den trong ngoai tren duoi ' +
    'khi neu vi nen da dang se duoc bi co khong chua rat qua lam cung con hay hoac ra vao len xuong lai ' +
    'ban toi chung ta minh ho no anh chi em ong ba ay roi thoi nhe a oi u nha day nhieu it moi tung ' +
    'cai chiec nguoi viec dieu cach luc nao gi sao bao nhieu ai dau o tai theo ve sau truoc giua cung ' +
    // tiếng Anh
    'the a an and or of to in on at for with by from is are was were be been this that these those it ' +
    'its as into over under then than so very just can will would should could not no yes you your we our'
  ).split(/\s+/),
)

export function tokenize(s: string): string[] {
  return normalizeVi(s)
    .split(' ')
    .filter((w) => w.length > 0 && !STOPWORDS.has(w))
}

/** Unigram + bigram (tiếng Việt từ ghép thường 2 âm tiết: "ca phe", "thanh pho") */
export function grams(tokens: string[]): string[] {
  const out = [...tokens]
  for (let i = 0; i + 1 < tokens.length; i++) out.push(`${tokens[i]} ${tokens[i + 1]}`)
  return out
}

/** Đếm âm tiết (≈ số từ tiếng Việt) để ước lượng thời lượng đọc */
export function countSyllables(s: string): number {
  const t = normalizeVi(s)
  return t ? t.split(' ').length : 0
}

/**
 * Tách câu, giữ dấu câu cuối. (0.9.6) dấu . ! ? … chỉ kết câu khi theo sau là khoảng trắng / hết chữ — «9.000 đồng»,
 * «1.5 lít», «TP.HCM» không bị cắt đôi (phụ đề từng hiện «CHỈ 9.» rồi «000 ĐỒNG»). Dấu 。 luôn kết câu.
 */
export function splitSentences(text: string): string[] {
  const out: string[] = []
  const re = /[.!?…]+["”')\]]*(?=\s|$)|。["”')\]]*/g
  const push = (raw: string): void => {
    const s = raw.trim()
    if (!s) return
    // đoạn chỉ có dấu câu (VD «. » ở đầu) → dính vào câu trước, không thành câu riêng
    if (!/[\p{L}\p{N}]/u.test(s)) {
      if (out.length) out[out.length - 1] += s
      return
    }
    out.push(s)
  }
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    push(text.slice(last, m.index + m[0].length))
    last = m.index + m[0].length
  }
  push(text.slice(last))
  return out.length ? out : text.trim() ? [text.trim()] : []
}

/** Trích từ khoá nổi bật (ưu tiên bigram) — dùng khi không có LLM */
export function extractKeywords(text: string, max = 8): string[] {
  const toks = tokenize(text)
  const counts = new Map<string, number>()
  const g = grams(toks)
  for (const w of g) {
    if (w.length < 2) continue
    counts.set(w, (counts.get(w) ?? 0) + (w.includes(' ') ? 1.6 : 1))
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([w]) => w)
}
