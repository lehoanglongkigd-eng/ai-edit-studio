/**
 * Sinh src/renderer/src/assets/fonts.css từ các gói @fontsource trong FONT_CATALOG:
 * chỉ giữ bộ ký tự latin + latin-ext + vietnamese (woff2) kèm unicode-range → app nhẹ mà đủ tiếng Việt.
 *   npm run fonts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { FONT_CATALOG } from '../src/shared/fonts'

const OUT = join('src', 'renderer', 'src', 'assets', 'fonts.css')
const KEEP = new Set(['latin', 'latin-ext', 'vietnamese'])
const blocks: string[] = []
let missing = 0

for (const f of FONT_CATALOG) {
  const dir = join('node_modules', '@fontsource', f.id)
  for (const w of f.weights) {
    const cssFile = join(dir, `${w}.css`)
    if (!existsSync(cssFile)) {
      console.warn(`⚠ thiếu ${cssFile}`)
      missing++
      continue
    }
    const css = readFileSync(cssFile, 'utf8')
    // mỗi khối: /* <id>-<subset>-<w>-normal */ @font-face {...}
    const re = /\/\*\s*([\w-]+)-normal\s*\*\/\s*@font-face\s*\{([^}]*)\}/g
    let m: RegExpExecArray | null
    while ((m = re.exec(css)) !== null) {
      const subset = m[1].slice(f.id.length + 1).replace(/-\d+$/, '')
      if (!KEEP.has(subset)) continue
      const body = m[2]
      const woff2 = /url\(\.\/files\/([^)]+\.woff2)\)/.exec(body)?.[1]
      const range = /unicode-range:\s*([^;]+);/.exec(body)?.[1]
      if (!woff2 || !range) continue
      const url = relative(dirname(OUT), join(dir, 'files', woff2)).split('\\').join('/')
      blocks.push(
        `@font-face{font-family:'${f.family}';font-style:normal;font-display:block;font-weight:${w};` +
          `src:url(${url}) format('woff2');unicode-range:${range.trim()}}`,
      )
    }
  }
}

mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, `/* Sinh tự động bởi scripts/gen-fonts.ts — không sửa tay. ${FONT_CATALOG.length} phông, có tiếng Việt (OFL/Apache) */\n${blocks.join('\n')}\n`)
console.log(`✓ ${OUT}: ${blocks.length} @font-face (${FONT_CATALOG.length} phông)${missing ? ` · thiếu ${missing}` : ''}`)
