/** Sinh id ngắn, có tiền tố để dễ đọc trong JSON (vd: clip_3f9a1c2b7d4e) */
export function newId(prefix: string): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  const rnd = uuid ? uuid.replace(/-/g, '').slice(0, 12) : Math.random().toString(36).slice(2, 14)
  return `${prefix}_${rnd}`
}

/** Hash chuỗi → số 32-bit (FNV-1a), dùng làm seed ổn định */
export function hashString(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** PRNG có seed (mulberry32) — để AI dựng lại cho kết quả ổn định, tái lập được */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
