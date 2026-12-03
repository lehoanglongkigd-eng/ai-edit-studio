/**
 * Bảng giá Claude (USD / 1 triệu token) — dùng để hiện chi phí mỗi lần dựng & chặn vượt ngân sách.
 * Ghi cache ×1.25, đọc cache ×0.1 so với giá nhập (cache 5 phút).
 */
export interface ModelPrice {
  input: number
  output: number
}

const PRICES: { match: RegExp; price: ModelPrice }[] = [
  { match: /haiku-5/, price: { input: 0.1, output: 0.5 } },
  { match: /sonnet-5/, price: { input: 2, output: 10 } },
  { match: /opus-5/, price: { input: 4, output: 20 } },
  { match: /fable/, price: { input: 4, output: 20 } },
  { match: /haiku/, price: { input: 1, output: 5 } },
  { match: /sonnet/, price: { input: 3, output: 15 } },
  { match: /opus/, price: { input: 5, output: 25 } },
]

export function priceOf(model: string): ModelPrice {
  return PRICES.find((p) => p.match.test(model))?.price ?? { input: 5, output: 25 }
}

export interface UsageLike {
  input_tokens?: number | null
  output_tokens?: number | null
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
}

export function costUsd(model: string, u: UsageLike): number {
  const p = priceOf(model)
  const inTok = u.input_tokens ?? 0
  const write = u.cache_creation_input_tokens ?? 0
  const read = u.cache_read_input_tokens ?? 0
  const out = u.output_tokens ?? 0
  return (inTok * p.input + write * p.input * 1.25 + read * p.input * 0.1 + out * p.output) / 1_000_000
}
