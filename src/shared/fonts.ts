/**
 * BỘ PHÔNG CHỮ ĐÓNG GÓI KÈM APP — tất cả có bộ ký tự TIẾNG VIỆT (đã kiểm tra subset "vietnamese" của Fontsource).
 * Giấy phép: SIL OFL 1.1 (Roboto Slab: Apache-2.0) — được nhúng & phân phối kèm phần mềm.
 * File CSS @font-face sinh bởi `npm run fonts` (scripts/gen-fonts.ts) → src/renderer/src/assets/fonts.css
 */

export type FontCategory = 'sans' | 'display' | 'serif' | 'rounded' | 'script'

export interface FontInfo {
  /** tên gói @fontsource/<id> */
  id: string
  /** tên họ phông trong CSS */
  family: string
  label: string
  category: FontCategory
  /** các độ đậm được đóng gói */
  weights: number[]
}

export const FONT_CATEGORY_LABEL: Record<FontCategory, string> = {
  sans: 'Không chân — hiện đại',
  display: 'Tiêu đề / đậm hẹp',
  serif: 'Có chân — sang trọng',
  rounded: 'Bo tròn — thân thiện',
  script: 'Viết tay / nghệ thuật',
}

const FALLBACK: Record<FontCategory, string> = {
  sans: 'Arial, sans-serif',
  display: 'Impact, Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  rounded: 'Arial, sans-serif',
  script: 'cursive',
}

export const FONT_CATALOG: FontInfo[] = [
  // không chân
  { id: 'be-vietnam-pro', family: 'Be Vietnam Pro', label: 'Be Vietnam Pro', category: 'sans', weights: [400, 700, 900] },
  { id: 'montserrat', family: 'Montserrat', label: 'Montserrat', category: 'sans', weights: [400, 700, 900] },
  { id: 'inter', family: 'Inter', label: 'Inter', category: 'sans', weights: [400, 700, 900] },
  { id: 'roboto', family: 'Roboto', label: 'Roboto', category: 'sans', weights: [400, 700, 900] },
  { id: 'lexend', family: 'Lexend', label: 'Lexend', category: 'sans', weights: [400, 700, 900] },
  { id: 'plus-jakarta-sans', family: 'Plus Jakarta Sans', label: 'Plus Jakarta Sans', category: 'sans', weights: [400, 700, 800] },
  { id: 'manrope', family: 'Manrope', label: 'Manrope', category: 'sans', weights: [400, 700, 800] },
  { id: 'barlow', family: 'Barlow', label: 'Barlow', category: 'sans', weights: [400, 700, 900] },
  { id: 'archivo', family: 'Archivo', label: 'Archivo', category: 'sans', weights: [400, 700, 900] },
  { id: 'kanit', family: 'Kanit', label: 'Kanit', category: 'sans', weights: [400, 700, 900] },
  { id: 'exo-2', family: 'Exo 2', label: 'Exo 2 (công nghệ)', category: 'sans', weights: [400, 700, 900] },
  // tiêu đề / đậm hẹp
  { id: 'anton', family: 'Anton', label: 'Anton (đậm hẹp)', category: 'display', weights: [400] },
  { id: 'oswald', family: 'Oswald', label: 'Oswald', category: 'display', weights: [400, 700] },
  { id: 'barlow-condensed', family: 'Barlow Condensed', label: 'Barlow Condensed', category: 'display', weights: [400, 700, 900] },
  { id: 'saira-condensed', family: 'Saira Condensed', label: 'Saira Condensed', category: 'display', weights: [400, 700, 900] },
  { id: 'big-shoulders-display', family: 'Big Shoulders Display', label: 'Big Shoulders', category: 'display', weights: [400, 700, 900] },
  { id: 'bungee', family: 'Bungee', label: 'Bungee (biển hiệu)', category: 'display', weights: [400] },
  { id: 'paytone-one', family: 'Paytone One', label: 'Paytone One', category: 'display', weights: [400] },
  { id: 'dela-gothic-one', family: 'Dela Gothic One', label: 'Dela Gothic (siêu đậm)', category: 'display', weights: [400] },
  { id: 'bangers', family: 'Bangers', label: 'Bangers (truyện tranh)', category: 'display', weights: [400] },
  // có chân
  { id: 'playfair-display', family: 'Playfair Display', label: 'Playfair Display', category: 'serif', weights: [400, 700, 900] },
  { id: 'lora', family: 'Lora', label: 'Lora', category: 'serif', weights: [400, 700] },
  { id: 'merriweather', family: 'Merriweather', label: 'Merriweather', category: 'serif', weights: [400, 700, 900] },
  { id: 'eb-garamond', family: 'EB Garamond', label: 'EB Garamond', category: 'serif', weights: [400, 700, 800] },
  { id: 'cormorant-garamond', family: 'Cormorant Garamond', label: 'Cormorant Garamond', category: 'serif', weights: [400, 700] },
  { id: 'prata', family: 'Prata', label: 'Prata', category: 'serif', weights: [400] },
  { id: 'roboto-slab', family: 'Roboto Slab', label: 'Roboto Slab', category: 'serif', weights: [400, 700, 900] },
  // bo tròn
  { id: 'nunito', family: 'Nunito', label: 'Nunito', category: 'rounded', weights: [400, 700, 900] },
  { id: 'quicksand', family: 'Quicksand', label: 'Quicksand', category: 'rounded', weights: [400, 700] },
  { id: 'baloo-2', family: 'Baloo 2', label: 'Baloo 2', category: 'rounded', weights: [400, 700, 800] },
  { id: 'comfortaa', family: 'Comfortaa', label: 'Comfortaa', category: 'rounded', weights: [400, 700] },
  { id: 'varela-round', family: 'Varela Round', label: 'Varela Round', category: 'rounded', weights: [400] },
  // viết tay
  { id: 'dancing-script', family: 'Dancing Script', label: 'Dancing Script', category: 'script', weights: [400, 700] },
  { id: 'pacifico', family: 'Pacifico', label: 'Pacifico', category: 'script', weights: [400] },
  { id: 'lobster', family: 'Lobster', label: 'Lobster', category: 'script', weights: [400] },
  { id: 'great-vibes', family: 'Great Vibes', label: 'Great Vibes', category: 'script', weights: [400] },
  { id: 'charm', family: 'Charm', label: 'Charm', category: 'script', weights: [400, 700] },
  { id: 'patrick-hand', family: 'Patrick Hand', label: 'Patrick Hand', category: 'script', weights: [400] },
  { id: 'mali', family: 'Mali', label: 'Mali', category: 'script', weights: [400, 700] },
  { id: 'pangolin', family: 'Pangolin', label: 'Pangolin', category: 'script', weights: [400] },
  { id: 'sriracha', family: 'Sriracha', label: 'Sriracha', category: 'script', weights: [400] },
]

/** Giá trị CSS font-family (kèm phông dự phòng) cho một phông trong bộ */
export function fontCss(f: FontInfo): string {
  return `"${f.family}", ${FALLBACK[f.category]}`
}

/** Họ phông đầu tiên trong chuỗi CSS (bỏ nháy) */
export function firstFamily(css: string): string {
  return (css.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '')
}

export function findFont(css: string): FontInfo | undefined {
  const fam = firstFamily(css).toLowerCase()
  return FONT_CATALOG.find((f) => f.family.toLowerCase() === fam)
}

export function fontLabel(css: string): string {
  return findFont(css)?.label ?? firstFamily(css)
}

/** Độ đậm gần nhất có sẵn (tránh trình duyệt tự "giả đậm") */
export function nearestWeight(f: FontInfo | undefined, w: number): number {
  if (!f) return w
  return f.weights.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a), f.weights[0])
}

export const fontById = (id: string): FontInfo | undefined => FONT_CATALOG.find((f) => f.id === id)
/** CSS font-family theo id (dùng trong kiểu edit mặc định) */
export const fontCssById = (id: string): string => {
  const f = fontById(id)
  return f ? fontCss(f) : 'Inter, Arial, sans-serif'
}
