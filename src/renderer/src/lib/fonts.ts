/** Nạp bộ phông đóng gói (có tiếng Việt) + đảm bảo phông đã tải xong trước khi vẽ/xuất chữ */
import '../assets/fonts.css'
import { findFont, firstFamily, nearestWeight } from '@shared/fonts'
import type { Project, TextStyle } from '@shared/schema/project'
import { clearTextCache } from './textRaster'

const SAMPLE = 'AĂÂĐÊÔƠƯ aăâđêôơư ẢÃẠẮẰẲẴẶ ếềểễệ Tiếng Việt 0123'
const listeners = new Set<() => void>()

if (typeof document !== 'undefined' && document.fonts) {
  // phông vừa tải xong → bỏ cache chữ đã vẽ bằng phông dự phòng, vẽ lại
  document.fonts.addEventListener('loadingdone', () => {
    clearTextCache()
    for (const cb of listeners) cb()
  })
}

export function onFontsLoaded(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

/** Chuỗi font cho canvas: độ đậm được làm tròn về độ đậm có sẵn của phông */
export function canvasFont(st: Pick<TextStyle, 'fontFamily' | 'fontWeight' | 'italic'>, px: number): string {
  const w = nearestWeight(findFont(st.fontFamily), st.fontWeight)
  return `${st.italic ? 'italic ' : ''}${w} ${px}px ${st.fontFamily}`
}

/** Tải trước các phông (và độ đậm) mà danh sách kiểu chữ dùng */
export async function loadFonts(styles: Pick<TextStyle, 'fontFamily' | 'fontWeight' | 'italic'>[]): Promise<void> {
  const seen = new Set<string>()
  const jobs: Promise<unknown>[] = []
  for (const st of styles) {
    // mọi họ phông trong chuỗi: phông thương hiệu (đã đăng ký) + phông dự phòng có sẵn trong app
    for (const fam of st.fontFamily.split(',').map((x) => firstFamily(x)).filter(Boolean)) {
      const f = findFont(`"${fam}"`)
      if (!f && /^(sans-serif|serif|monospace|cursive|system-ui)$/i.test(fam)) continue
      const w = f ? nearestWeight(f, st.fontWeight) : st.fontWeight
      const spec = `${st.italic ? 'italic ' : ''}${w} 40px "${fam}"`
      if (seen.has(spec)) continue
      seen.add(spec)
      jobs.push(document.fonts.load(spec, SAMPLE).catch(() => undefined))
    }
  }
  await Promise.all(jobs)
  await document.fonts.ready
}

/** Tải mọi phông mà dự án dùng (trước khi xuất video) */
export function loadProjectFonts(p: Project): Promise<void> {
  const styles = p.tracks.flatMap((t) => t.clips).flatMap((c) => (c.type === 'text' ? [c.style] : []))
  return loadFonts(styles)
}
