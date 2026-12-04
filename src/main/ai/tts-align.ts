/**
 * MỐC TỪNG CHỮ CHO GIỌNG AI KHÔNG TRẢ MỐC (Vbee, Viettel AI): nghe lại file vừa tạo bằng whisper trên máy, ghép từng chữ của câu
 * gốc với chữ whisper nghe được (so khớp âm tiết bỏ dấu, LCS) → mốc thật; chữ không khớp (số đọc thành chữ, từ tiếng Anh…) nội suy
 * giữa hai chữ khớp kề bên. Giữ nguyên CHỮ của câu gốc (whisper chỉ cho mốc thời gian) → phụ đề / tít karaoke đúng chính tả, khớp miệng.
 */
import { normalizeVi } from '@shared/text-vi'
import { explodeWords, type AsrWord } from './align'
import type { AsrClient } from './providers/types'

/** tỉ lệ âm tiết khớp tối thiểu để tin mốc whisper (thấp hơn → để trình gọi chia đều như cũ) */
export const MIN_MATCH = 0.5
const MAX_CELLS = 4_000_000

const r3 = (x: number): number => Math.round(x * 1000) / 1000

/** Mốc từng chữ của `text` theo chữ whisper nghe được; null nếu khớp quá ít (whisper nghe sai / câu quá dài) */
export function scriptWordTimes(text: string, asrWords: AsrWord[]): AsrWord[] | null {
  const words = text.normalize('NFC').split(/\s+/).filter(Boolean)
  const asr = explodeWords(asrWords)
  if (!words.length || !asr.length) return null
  // âm tiết của câu gốc → chữ chứa nó
  const syl: { k: string; w: number }[] = []
  words.forEach((w, i) => {
    for (const k of normalizeVi(w).split(' ').filter(Boolean)) syl.push({ k, w: i })
  })
  const n = syl.length
  const m = asr.length
  if (!n || n * m > MAX_CELLS) return null
  // LCS trên âm tiết
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = syl[i].k === asr[j].text ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  if (dp[0][0] / n < MIN_MATCH) return null
  const span: ({ s: number; e: number } | null)[] = words.map(() => null)
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (syl[i].k === asr[j].text) {
      const cur = span[syl[i].w]
      span[syl[i].w] = cur ? { s: Math.min(cur.s, asr[j].start), e: Math.max(cur.e, asr[j].end) } : { s: asr[j].start, e: asr[j].end }
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++
    else j++
  }
  // chữ không khớp: chia khoảng trống giữa hai chữ khớp kề bên theo độ dài chữ
  const out: AsrWord[] = []
  const t0 = asr[0].start
  const tEnd = asr[m - 1].end
  for (let i = 0; i < words.length; ) {
    const sp = span[i]
    if (sp) {
      out.push({ text: words[i], start: r3(sp.s), end: r3(Math.max(sp.e, sp.s + 0.02)) })
      i++
      continue
    }
    let k = i
    while (k < words.length && !span[k]) k++
    const from = out.length ? out[out.length - 1].end : t0
    const to = k < words.length ? span[k]!.s : tEnd
    const len = words.slice(i, k).map((w) => Math.max(1, w.length))
    const total = len.reduce((a, b) => a + b, 0)
    let t = from
    for (let x = i; x < k; x++) {
      const d = (Math.max(0, to - from) * len[x - i]) / total
      out.push({ text: words[x], start: r3(t), end: r3(t + Math.max(d * 0.92, 0.02)) })
      t += d
    }
    i = k
  }
  return out
}

/** một lượt whisper tại một thời điểm (mỗi lượt nạp model ~1–2 GB; trang Kịch bản tạo 3 câu cùng lúc) */
let queue: Promise<unknown> = Promise.resolve()

/** hàm lấy mốc cho TtsClient: whisper nghe file → ghép mốc; lỗi / khớp ít → undefined (trình gọi tự chia đều) */
export function asrAligner(asr: AsrClient, language = 'vi'): (path: string, text: string, signal?: AbortSignal) => Promise<AsrWord[] | undefined> {
  return (path, text, signal) => {
    const run = queue.then(async () => {
      if (signal?.aborted) return undefined
      const r = await asr.transcribe(path, { language, signal })
      return scriptWordTimes(text, r.words) ?? undefined
    })
    queue = run.catch(() => undefined)
    return run
  }
}
