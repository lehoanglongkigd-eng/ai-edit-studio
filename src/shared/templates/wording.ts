/**
 * (0.9.5) «LƯU Ý CHỮ & GIỌNG ĐỌC» của Mẫu nhanh — người dùng ghi trước khi bấm dựng:
 *  - chữ trên màn hình (phụ đề, tít, chữ thân, CTA): «lời đọc → chữ ghi», VD «9 ngàn đồng → 9k»
 *  - giọng đọc (giọng AI): «chữ → cách đọc», VD «9k → chín nghìn», «MAGIC → ma-gic»
 *  - nút nhanh cho giá: viết gọn (9 ngàn đồng → 9k), che giá từ 1 triệu (→ 1xxx), đọc rõ giá viết tắt (9k → 9 nghìn)
 * File này chỉ có schema + đọc dòng người dùng gõ (dùng chung giao diện / MCP / test). Phép đổi nằm ở main.
 */
import { z } from 'zod'

export const WordRuleSchema = z.object({
  from: z.string().trim().min(1).max(80),
  to: z.string().trim().min(1).max(80),
})
export type WordRule = z.infer<typeof WordRuleSchema>

export const WordingSchema = z.object({
  /** chữ trên màn hình: «lời đọc» → «chữ ghi» (phụ đề, tít, chữ thân, CTA, thumbnail) */
  text: z.array(WordRuleSchema).max(50).default([]),
  /** giọng đọc: «chữ» → «cách đọc» (chỉ đổi lời gửi giọng AI; chữ trên màn hình vẫn như đã gõ) */
  voice: z.array(WordRuleSchema).max(50).default([]),
  /** giá viết gọn trên màn hình: «9 ngàn đồng» → «9k», «1 triệu 2» → «1tr2» */
  priceShort: z.boolean().default(false),
  /** che giá từ 1 triệu trên màn hình: «1 triệu 290 nghìn» → «1xxx» */
  priceMask: z.boolean().default(false),
  /** giọng AI đọc rõ giá viết tắt: «9k» → «9 nghìn», «1tr2» → «1 triệu 200 nghìn» */
  voicePrice: z.boolean().default(false),
})
export type Wording = z.output<typeof WordingSchema>
export type WordingInput = z.input<typeof WordingSchema>

/** dấu ngăn hai vế: → -> => = «thì ghi là» «ghi là» «thì đọc là» «đọc là» */
const SEP = /\s*(?:→|->|=>|=|\s(?:thì\s+)?(?:ghi|đọc|viết)\s+(?:là|thành)\s)\s*/iu

/** Đọc các dòng người dùng gõ thành luật (hàm thuần): dòng trống bỏ qua, dòng không hiểu trả lại trong `bad` */
export function parseWordRules(text: string): { rules: WordRule[]; bad: string[] } {
  const rules: WordRule[] = []
  const bad: string[] = []
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^[\s•\-–*]+/, '').trim()
    if (!line) continue
    const m = SEP.exec(` ${line} `)
    if (!m) {
      bad.push(line)
      continue
    }
    const padded = ` ${line} `
    const from = padded.slice(0, m.index).trim().replace(/^["'«“]+|["'»”]+$/g, '').trim()
    const to = padded.slice(m.index + m[0].length).trim().replace(/^["'«“]+|["'»”]+$/g, '').trim()
    if (!from || !to || from.length > 80 || to.length > 80) {
      bad.push(line)
      continue
    }
    if (!rules.some((r) => r.from.toLowerCase() === from.toLowerCase())) rules.push({ from, to })
  }
  return { rules: rules.slice(0, 50), bad }
}

/** có luật nào bật không */
export const wordingOn = (w: Wording | undefined): w is Wording => !!w && (w.text.length > 0 || w.voice.length > 0 || w.priceShort || w.priceMask || w.voicePrice)
