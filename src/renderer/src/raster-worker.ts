/**
 * CỬA SỔ VẼ CHỮ ẨN (?worker=raster) — job tự động (Mẫu nhanh, lệnh từ Claude) xuất video khi không mở giao diện.
 * Dùng đúng mã vẽ chữ của hộp Xuất (cùng phông, cùng hiệu ứng) → video tự động giống hệt xuất tay.
 */
import type { BrandKit } from '@shared/library'
import { api } from './api'
import './lib/fonts'
import { buildTextOverlays } from './lib/overlays'
import { registerBrandFonts, registerGoogleFonts } from './store/library'

let brandsAt = 0

async function ensureBrandFonts(): Promise<void> {
  // phông thương hiệu có thể vừa thêm → nạp lại tối đa mỗi 30 giây
  if (Date.now() - brandsAt < 30_000) return
  brandsAt = Date.now()
  const brands = (await api.library.list('brands').catch(() => [])) as BrandKit[]
  await registerBrandFonts(brands)
  await registerGoogleFonts()
}

// làm lần lượt: bộ nhớ đệm chữ là dùng chung
let chain: Promise<void> = Promise.resolve()
const raster = api.raster
if (raster) {
  raster.onJob((job) => {
    chain = chain.then(async () => {
      try {
        await ensureBrandFonts()
        raster.done({ id: job.id, overlays: await buildTextOverlays(job.project) })
      } catch (e) {
        raster.done({ id: job.id, error: e instanceof Error ? e.message : String(e) })
      }
    })
  })
  raster.ready()
}
