/**
 * (0.18) nền thép đen và thân các tấm kính của cả app, nằm dưới mọi thứ khác (lib/glass.ts). Máy không vẽ được bằng WebGL thì thẻ html mang lớp `flat`
 * và kính được làm bằng CSS (styles.css), bố cục y hệt.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
// nhúng thẳng vào code: trang mở từ file:// không được đưa hình bên ngoài vào WebGL
import steel from '../assets/nen.webp?inline'
import { glassScene, holdGlass, type Slab } from '../lib/glass'

/** ba tấm lớn ở màn chính */
export const SHEET: Slab = { bevel: 22, veil: 0.78, lift: 1 }
/** viên kính nhỏ trên thanh trên cùng */
export const PILL: Slab = { bevel: 9, veil: 0.72, lift: 0.3 }

export function useGlass(ref: RefObject<HTMLElement | null>, s: Slab): void {
  useLayoutEffect(() => (ref.current ? holdGlass(ref.current, s) : undefined), [ref, s])
}

export function Glass() {
  const ref = useRef<HTMLCanvasElement>(null)
  const [flat, setFlat] = useState(false)
  useEffect(() => {
    if (flat || !ref.current) return
    const stop = glassScene(ref.current, steel, () => setFlat(true))
    if (stop) return stop
    setFlat(true)
  }, [flat])
  useEffect(() => void document.documentElement.classList.toggle('flat', flat), [flat])
  return flat ? null : <canvas ref={ref} className="glass" aria-hidden="true" />
}
