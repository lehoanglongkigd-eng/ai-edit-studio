/**
 * SLATE & ĐẾM NHỊP đầu mỗi lần quay — "Cảnh 2 lần 3", "C2 L3", "scene 2 take 3", "1, 2, 3", "action"…
 * Nhận ra để gắn nhãn cảnh/lần quay và CẮT phần này khỏi đoạn dùng được.
 */
import type { AsrWord } from '../../ai/align'
import { tokens } from '../../ai/takes'

const NUM: Record<string, number> = {
  mot: 1, mott: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, lam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10,
}

const num = (t: string | undefined): number | null => {
  if (!t) return null
  if (/^\d{1,3}$/.test(t)) return Number(t)
  return NUM[t] ?? null
}

const COUNT_CUES = new Set(['action', 'acsion', 'bat', 'dau', 'dien', 'quay', 'ok', 'oke', 'okay', 'roi', 'nao', 'chuan', 'bi', 'san', 'sang'])

export interface SlateInfo {
  /** số từ ASR thuộc phần slate/đếm nhịp ở đầu (cắt bỏ) */
  skip: number
  slate?: { scene: number; take?: number }
}

/** Xem các từ đầu đoạn có phải slate / đếm "1 2 3" / "action" không */
export function detectSlate(words: AsrWord[]): SlateInfo {
  const toks: { t: string; w: number }[] = []
  words.slice(0, 10).forEach((w, wi) => tokens(w.text).forEach((t) => toks.push({ t, w: wi })))
  let i = 0
  let slate: SlateInfo['slate']
  // "cảnh 2 lần 3" | "c 2 l 3" | "scene 2 take 3"
  const s0 = toks[0]?.t
  if (s0 === 'canh' || s0 === 'scene' || s0 === 'c') {
    const sc = num(toks[1]?.t)
    if (sc != null) {
      i = 2
      const k = toks[2]?.t
      if (k === 'lan' || k === 'take' || k === 'l' || k === 'tek') {
        const tk = num(toks[3]?.t)
        if (tk != null) {
          slate = { scene: sc, take: tk }
          i = 4
        }
      } else slate = { scene: sc }
    }
  }
  // đếm nhịp "1 2 3" / "3 2 1" / "một hai ba" + "action", "bắt đầu", "ok"
  let j = i
  const seq: number[] = []
  while (j < toks.length && j < i + 6) {
    const n = num(toks[j].t)
    if (n != null && n <= 5) {
      seq.push(n)
      j++
      continue
    }
    if (COUNT_CUES.has(toks[j].t) && (seq.length || j === i)) {
      j++
      continue
    }
    break
  }
  const counting = seq.length >= 2 && seq.every((n, k) => k === 0 || Math.abs(n - seq[k - 1]) === 1)
  if (counting || (j > i && seq.length === 0 && toks.slice(i, j).some((x) => x.t === 'action'))) i = j
  if (i === 0) return { skip: 0 }
  // đổi chỉ số token → số từ ASR
  const lastTok = toks[i - 1]
  return { skip: lastTok ? lastTok.w + 1 : 0, slate }
}
