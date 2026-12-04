/**
 * CHỌN GIỌNG THEO ĐẶC ĐIỂM (đo từ file nghe mẫu): cao độ (F0), độ biến thiên cao độ (giọng sinh động hay đều đều), độ sáng.
 *  - «Ngọt, trẻ»: giọng nữ cao vừa (≈ 230–290 Hz), sáng, lên xuống sinh động — kiểu giọng review / TikTok.
 *  - Thang đo chỉnh theo 16 giọng nữ thật của Vbee (12/2026): cao độ 210–295 Hz, biến thiên 3,8–5,2 nửa cung, độ sáng 0,13–0,22.
 *  - «Giống file mẫu»: bạn chọn một file có giọng mình thích → xếp giọng theo khoảng cách đặc điểm tới file đó.
 * Chỉ là gợi ý nghe trước — tai bạn quyết định.
 */
export interface VoiceTraits {
  /** cao độ trung vị (Hz) của các khung có tiếng */
  f0: number
  /** biến thiên cao độ: khoảng tứ phân vị, đơn vị nửa cung (≈ 2 đều đều … 8 rất sinh động) */
  spread: number
  /** độ sáng 0..1 (năng lượng tần số cao so với toàn bộ; giọng nói thật ≈ 0,12 mềm … 0,25 rất sáng) */
  brightness: number
  /** tỉ lệ khung có tiếng (để biết đo có tin được không) */
  voiced: number
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))

/** điểm «ngọt, trẻ» 0..1 (chỉ có nghĩa với giọng nữ) */
export function sweetScore(t: VoiceTraits): number {
  // cao độ: 190 Hz → 0, 275 Hz → 1, cao quá 330 Hz (the thé / trẻ em) trừ dần
  const f = clamp01((t.f0 - 190) / 85) - clamp01((t.f0 - 330) / 60)
  const lively = clamp01((t.spread - 2) / 5)
  const bright = clamp01((t.brightness - 0.12) / 0.12)
  return Math.round((0.55 * f + 0.25 * lively + 0.2 * bright) * 100) / 100
}

/** giọng đủ «ngọt, trẻ» để gắn nhãn gợi ý */
export const isSweet = (t: VoiceTraits): boolean => t.voiced > 0.15 && t.f0 >= 225 && t.f0 <= 340 && sweetScore(t) >= 0.55

/** khoảng cách đặc điểm giữa hai giọng (0 = y hệt); cao độ tính theo nửa cung để công bằng giữa giọng cao / thấp */
export function traitDistance(a: VoiceTraits, b: VoiceTraits): number {
  const st = 12 * Math.log2(Math.max(50, a.f0) / Math.max(50, b.f0))
  return Math.round(Math.sqrt((st / 2) ** 2 + ((a.spread - b.spread) / 2.5) ** 2 + ((a.brightness - b.brightness) / 0.04) ** 2) * 100) / 100
}

/** mô tả ngắn cho người dùng: "cao 250 Hz · sinh động · sáng" */
export function traitsLabel(t: VoiceTraits): string {
  const tone = t.f0 >= 260 ? 'cao' : t.f0 >= 215 ? 'cao vừa' : t.f0 >= 165 ? 'trầm vừa' : 'trầm'
  const life = t.spread >= 5 ? 'sinh động' : t.spread >= 3 ? 'vừa' : 'đều'
  const br = t.brightness >= 0.18 ? 'sáng' : t.brightness >= 0.14 ? 'ấm' : 'mềm'
  return `${tone} ${Math.round(t.f0)} Hz · ${life} · ${br}`
}
