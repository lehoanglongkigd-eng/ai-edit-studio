/** Nháp «Lưu ý chữ & giọng đọc» trên form → trường `wording` của job (hàm thuần, test được không cần giao diện) */
import { parseWordRules, wordingOn, type Wording } from '@shared/templates/wording'

export interface WordingDraft {
  /** mỗi dòng «lời đọc → chữ ghi» */
  wordText: string
  /** mỗi dòng «chữ → cách đọc» */
  wordVoice: string
  priceShort: boolean
  priceMask: boolean
  voicePrice: boolean
}

/** (0.9.5) lưu ý chữ & giọng đọc → trường `wording` của job (không bật gì → bỏ trống) */
export function wordingOf(d: WordingDraft): { wording?: Wording } {
  const w: Wording = {
    text: parseWordRules(d.wordText).rules,
    voice: parseWordRules(d.wordVoice).rules,
    priceShort: d.priceShort,
    priceMask: d.priceMask,
    voicePrice: d.voicePrice,
  }
  return wordingOn(w) ? { wording: w } : {}
}
