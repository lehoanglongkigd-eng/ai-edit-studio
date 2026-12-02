/**
 * Bộ lọc SVG cho canvas Preview (ctx.filter = 'url(#…)') — để hiệu ứng màu/lệch kênh
 * khớp đúng công thức FFmpeg (colorchannelmixer, rgbashift) khi xuất.
 */
import type { ColorAdjust } from '@shared/schema/project'
import { curveIsIdentity, curveTable, isNeutralColor, matrixIsIdentity, satHueMatrix } from '@shared/color'

const NS = 'http://www.w3.org/2000/svg'
let defs: SVGDefsElement | null = null
const made = new Set<string>()

function ensureDefs(): SVGDefsElement {
  if (defs) return defs
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('width', '0')
  svg.setAttribute('height', '0')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.position = 'absolute'
  svg.style.pointerEvents = 'none'
  defs = document.createElementNS(NS, 'defs')
  svg.appendChild(defs)
  document.body.appendChild(svg)
  return defs
}

function filterEl(id: string, build: (f: SVGFilterElement) => void): string {
  if (!made.has(id)) {
    const f = document.createElementNS(NS, 'filter')
    f.setAttribute('id', id)
    // tính trên sRGB như FFmpeg (mặc định SVG là linearRGB)
    f.setAttribute('color-interpolation-filters', 'sRGB')
    f.setAttribute('x', '0')
    f.setAttribute('y', '0')
    f.setAttribute('width', '1')
    f.setAttribute('height', '1')
    build(f)
    ensureDefs().appendChild(f)
    made.add(id)
  }
  return `url(#${id})`
}

function prim(parent: SVGElement, tag: string, attrs: Record<string, string | number>): void {
  const el = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  parent.appendChild(el)
}

/** Chỉnh màu clip (đường cong 3 kênh + bão hoà/tông màu) → filter url(); '' nếu trung tính */
export function colorFilter(c: ColorAdjust | null | undefined): string {
  if (!c || isNeutralColor(c)) return ''
  const t = curveTable(c, 33)
  const m = satHueMatrix(c)
  const idCurve = curveIsIdentity(c)
  const idMat = matrixIsIdentity(m)
  if (idCurve && idMat) return ''
  const key = `${t.map((row) => row.map((v) => Math.round(v * 1000).toString(36)).join('.')).join('_')}~${m.map((v) => Math.round(v * 1000)).join('.')}`
  let id = colorIds.get(key)
  if (!id) {
    id = `aies-col-${colorIds.size + 1}`
    colorIds.set(key, id)
  }
  return filterEl(id, (f) => {
    if (!idCurve) {
      const ct = document.createElementNS(NS, 'feComponentTransfer')
      ;(['feFuncR', 'feFuncG', 'feFuncB'] as const).forEach((tag, i) => prim(ct, tag, { type: 'table', tableValues: t[i].map((v) => v.toFixed(4)).join(' ') }))
      f.appendChild(ct)
    }
    if (!idMat) {
      const [rr, rg, rb, gr, gg, gb, br, bg, bb] = m
      prim(f, 'feColorMatrix', { type: 'matrix', values: `${rr} ${rg} ${rb} 0 0 ${gr} ${gg} ${gb} 0 0 ${br} ${bg} ${bb} 0 0 0 0 0 1 0` })
    }
  })
}
const colorIds = new Map<string, string>()

/** Ma trận màu 3×3 (theo hàng) → filter url() */
export function matrixFilter(m: number[]): string {
  const key = m.map((v) => Math.round(v * 1000)).join('_').replace(/-/g, 'm')
  return filterEl(`aies-cm-${key}`, (f) => {
    const [rr, rg, rb, gr, gg, gb, br, bg, bb] = m
    prim(f, 'feColorMatrix', { type: 'matrix', values: `${rr} ${rg} ${rb} 0 0 ${gr} ${gg} ${gb} 0 0 ${br} ${bg} ${bb} 0 0 0 0 0 1 0` })
  })
}

/** Lệch kênh đỏ sang trái, xanh dương sang phải px pixel (≙ rgbashift rh=-px bh=px) */
export function rgbSplitFilter(px: number): string {
  const d = Math.max(1, Math.round(px))
  return filterEl(`aies-rgb-${d}`, (f) => {
    prim(f, 'feColorMatrix', { in: 'SourceGraphic', type: 'matrix', values: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', result: 'r' })
    prim(f, 'feOffset', { in: 'r', dx: -d, dy: 0, result: 'r2' })
    prim(f, 'feColorMatrix', { in: 'SourceGraphic', type: 'matrix', values: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', result: 'g' })
    prim(f, 'feColorMatrix', { in: 'SourceGraphic', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0', result: 'b' })
    prim(f, 'feOffset', { in: 'b', dx: d, dy: 0, result: 'b2' })
    prim(f, 'feComposite', { in: 'r2', in2: 'g', operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0, result: 'rg' })
    prim(f, 'feComposite', { in: 'rg', in2: 'b2', operator: 'arithmetic', k1: 0, k2: 1, k3: 1, k4: 0 })
  })
}

let noiseTile: HTMLCanvasElement | null = null
/** Ô nhiễu xám 256×256 (hạt phim) — vẽ lệch ngẫu nhiên mỗi khung */
export function grainTile(): HTMLCanvasElement {
  if (noiseTile) return noiseTile
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 256
  const g = c.getContext('2d')!
  const img = g.createImageData(256, 256)
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.floor(Math.random() * 256)
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v
    img.data[i + 3] = 255
  }
  g.putImageData(img, 0, 0)
  noiseTile = c
  return c
}
