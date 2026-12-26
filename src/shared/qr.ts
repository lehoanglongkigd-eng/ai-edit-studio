/** (0.10) Vẽ mã QR (chuẩn ISO 18004: chữ dạng byte, mức sửa lỗi M, cỡ 1–6) — đủ cho một đường link, không cần thêm thư viện */

/** mỗi cỡ: [số byte dữ liệu, số byte sửa lỗi mỗi khối, số khối] */
const SIZES: [number, number, number][] = [
  [16, 10, 1],
  [28, 16, 1],
  [44, 26, 1],
  [64, 18, 2],
  [86, 24, 2],
  [108, 16, 4],
]

/** nhân trong trường GF(256), đa thức 0x11D */
function mul(a: number, b: number): number {
  let z = 0
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d)
    z ^= ((b >>> i) & 1) * a
  }
  return z & 0xff
}

/** byte sửa lỗi Reed–Solomon của một khối */
export function errorBytes(data: number[], degree: number): number[] {
  const gen = Array.from({ length: degree }, (_, i): number => (i === degree - 1 ? 1 : 0))
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) gen[j] = mul(gen[j], root) ^ (gen[j + 1] ?? 0)
    root = mul(root, 2)
  }
  const out = Array.from({ length: degree }, (): number => 0)
  for (const b of data) {
    const f = b ^ out.shift()!
    out.push(0)
    gen.forEach((g, i) => (out[i] ^= mul(g, f)))
  }
  return out
}

/** 15 bit định dạng (mức M) */
export function formatBits(mask: number): number {
  let rem = mask
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  return ((mask << 10) | rem) ^ 0x5412
}

export const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

/** điểm xấu của một kiểu che: dãy cùng màu dài, ô vuông 2×2, giống ô định vị, lệch đen trắng */
function penalty(m: boolean[][]): number {
  const n = m.length
  let p = 0
  let dark = 0
  const line = (at: (i: number) => boolean): void => {
    let run = 1
    for (let i = 1; i <= n; i++) {
      if (i < n && at(i) === at(i - 1)) run++
      else {
        if (run >= 5) p += run - 2
        run = 1
      }
    }
    for (let i = 0; i + 11 <= n; i++) {
      const s = Array.from({ length: 11 }, (_, k) => (at(i + k) ? 1 : 0)).join('')
      if (s === '10111010000' || s === '00001011101') p += 40
    }
  }
  for (let i = 0; i < n; i++) {
    line((k) => m[i][k])
    line((k) => m[k][i])
    for (let j = 0; j < n; j++) {
      if (m[i][j]) dark++
      if (i && j && m[i][j] === m[i - 1][j] && m[i][j] === m[i][j - 1] && m[i][j] === m[i - 1][j - 1]) p += 3
    }
  }
  return p + Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10
}

/** ma trận [hàng][cột], true = ô đen (chưa có viền trắng) */
export function qrMatrix(text: string): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)]
  const v = SIZES.findIndex(([d]) => bytes.length <= d - 2)
  if (v < 0) throw new Error('Đường link quá dài để vẽ mã QR.')
  const [room, ec, blocks] = SIZES[v]
  const bits: number[] = []
  const put = (val: number, len: number): void => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1)
  }
  put(0b0100, 4)
  put(bytes.length, 8)
  bytes.forEach((b) => put(b, 8))
  put(0, 4)
  const data = Array.from({ length: bits.length / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((a, b) => a * 2 + b, 0))
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad)
  const per = room / blocks
  const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * per, (i + 1) * per))
  const fixes = parts.map((d) => errorBytes(d, ec))
  const words = [...Array.from({ length: per }, (_, i) => parts.map((d) => d[i])).flat(), ...Array.from({ length: ec }, (_, i) => fixes.map((d) => d[i])).flat()]

  const n = 21 + v * 4
  const m = Array.from({ length: n }, () => Array.from({ length: n }, () => false))
  const fixed = Array.from({ length: n }, () => Array.from({ length: n }, () => false))
  const set = (x: number, y: number, on: boolean): void => {
    if (x < 0 || y < 0 || x >= n || y >= n) return
    m[y][x] = on
    fixed[y][x] = true
  }
  for (let i = 0; i < n; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }
  const square = (cx: number, cy: number, r: number, light: number[]): void => {
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) set(cx + x, cy + y, !light.includes(Math.max(Math.abs(x), Math.abs(y))))
  }
  square(3, 3, 4, [2, 4])
  square(n - 4, 3, 4, [2, 4])
  square(3, n - 4, 4, [2, 4])
  if (v) square(n - 7, n - 7, 2, [1])
  const format = (mask: number): void => {
    const f = formatBits(mask)
    const bit = (i: number): boolean => ((f >>> i) & 1) === 1
    for (let i = 0; i <= 5; i++) set(8, i, bit(i))
    set(8, 7, bit(6))
    set(8, 8, bit(7))
    set(7, 8, bit(8))
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i))
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i))
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i))
    set(8, n - 8, true)
  }
  format(0)

  let k = 0
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let i = 0; i < n; i++)
      for (let j = 0; j < 2; j++) {
        const x = right - j
        const y = ((right + 1) & 2) === 0 ? n - 1 - i : i
        if (fixed[y][x]) continue
        m[y][x] = k < words.length * 8 && ((words[k >>> 3] >>> (7 - (k & 7))) & 1) === 1
        k++
      }
  }
  const flip = (mask: number): void => {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && MASKS[mask](x, y)) m[y][x] = !m[y][x]
  }
  let best = 0
  let low = Infinity
  for (let mask = 0; mask < 8; mask++) {
    flip(mask)
    format(mask)
    const p = penalty(m)
    if (p < low) [best, low] = [mask, p]
    flip(mask)
  }
  flip(best)
  format(best)
  return m
}
