/**
 * (0.10) THẺ CHỮ cho ý không có cảnh: app tự vẽ ảnh nền (không chữ, không phí, không mạng) — tít của ý do trình dựng đặt đè
 * lên giữa thẻ nên vẫn sửa được trên timeline. Vẽ bằng công thức + tự ghi PNG: cùng tham số ra cùng ảnh.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ASPECT_PRESETS } from '@shared/aspect'
import type { AspectRatio } from '@shared/schema/project'
import type { PointKind } from '@shared/templates/job'
import { renameRetry } from '../../fs-retry'
import { encodePng } from '../../media/png'

type RGB = [number, number, number]
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB

/** [nền trên, nền dưới] — xoay vòng theo thứ tự ý */
export const CARD_COLORS: Record<PointKind, [string, string][]> = {
  knowledge: [
    ['#3E93D6', '#6CB6EC'],
    ['#E8973A', '#F3BC62'],
    ['#38A672', '#67C795'],
    ['#7A63C7', '#A08DE0'],
  ],
  beauty: [
    ['#D9A7A5', '#EFCFCB'],
    ['#CF979B', '#E9C1BF'],
    ['#DDB0A2', '#F0D3C7'],
  ],
}

/** ảnh nền thẻ: chuyển màu dọc, chấm bi nhạt, vòng tròn sáng sau tít (hàm thuần) */
export function drawCard(kind: PointKind, i: number, w: number, h: number): Buffer {
  const pal = CARD_COLORS[kind]
  const [top, bottom] = pal[((i % pal.length) + pal.length) % pal.length].map(hex)
  const buf = Buffer.alloc(w * h * 3)
  const s = Math.min(w, h) / 1080
  const step = 90 * s
  const dot = (kind === 'beauty' ? 5 : 8) * s
  const cx = w / 2
  const cy = h * 0.46
  const R = 440 * s
  const soft = (d: number): number => Math.max(0, Math.min(1, 0.5 - d))
  for (let y = 0; y < h; y++) {
    const f = y / (h - 1)
    const base = top.map((c, k) => c + (bottom[k] - c) * f)
    const row = Math.round(y / step)
    const shift = row % 2 ? step / 2 : 0
    for (let x = 0; x < w; x++) {
      const gx = Math.round((x - shift) / step) * step + shift
      const a = 0.16 * soft(Math.hypot(x - gx, y - row * step) - dot)
      const d = Math.hypot(x - cx, y - cy)
      const b = 0.16 * soft(d - R) + 0.1 * soft(Math.abs(d - R - 36 * s) - 3 * s)
      const k = 1 - (1 - a) * (1 - b)
      const o = (y * w + x) * 3
      for (let c = 0; c < 3; c++) buf[o + c] = Math.round(base[c] + (255 - base[c]) * k)
    }
  }
  return encodePng(w, h, buf)
}

/** ghi thẻ thứ `i` vào `dir` (đã có thì dùng lại) → đường dẫn */
export async function cardFile(dir: string, kind: PointKind, i: number, aspect: AspectRatio): Promise<{ path: string; width: number; height: number }> {
  const { width, height } = ASPECT_PRESETS[aspect]
  const n = i % CARD_COLORS[kind].length
  const tag = createHash('sha1').update(`v1|${CARD_COLORS[kind][n].join()}|${width}x${height}`).digest('hex').slice(0, 8)
  const path = join(dir, `the-${kind}-${n + 1}-${tag}.png`)
  if (!existsSync(path)) {
    await mkdir(dir, { recursive: true })
    const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`
    await writeFile(tmp, drawCard(kind, n, width, height))
    await renameRetry(tmp, path)
  }
  return { path, width, height }
}
