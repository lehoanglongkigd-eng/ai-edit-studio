/**
 * Dịch vụ xuất dùng chung: 2 suất xuất (hộp Xuất của người dùng + job tự động) và cửa sổ vẽ chữ ẩn.
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { app } from 'electron'
import type { ExportQuality } from '@shared/ipc'
import { resolveAssetPath } from '@shared/paths'
import type { Project } from '@shared/schema/project'
import type { FfmpegBins } from '../media/ffmpeg'
import { exportProject } from './exporter'
import { detectHw } from './hw'
import { createRasterHost, type RasterHost } from './raster-host'
import { RenderSlots } from './slots'

export const renderSlots = new RenderSlots(2)
let raster: RasterHost | null = null

export function rasterHost(): RasterHost {
  raster ??= createRasterHost()
  return raster
}

/** cửa sổ ẩn vẽ chữ (main không tính nó là "cửa sổ của người dùng") */
export const isRasterWindow = (w: Electron.BrowserWindow): boolean => raster?.isRasterWindow(w) ?? false

export function closeRender(): void {
  renderSlots.cancelAll()
  raster?.close()
  raster = null
}

export const renderTmpDir = (tag: string): string => join(app.getPath('temp'), `aies-render-${tag}-${Date.now()}-${randomUUID().slice(0, 6)}`)

export interface HeadlessExport {
  /** khoá suất (vd job:<id>:v2) — để huỷ riêng */
  key: string
  label: string
  project: Project
  projectFile: string
  outFile: string
  quality: ExportQuality
  hardware: boolean
  signal: AbortSignal
  onProgress(fraction: number): void
  onNotice?(message: string): void
}

/** Xuất MP4 không cần giao diện: vẽ chữ bằng cửa sổ ẩn → FFmpeg (chờ suất trống) */
export function exportHeadless(r: HeadlessExport, bins: FfmpegBins): Promise<void> {
  return renderSlots.run(
    r.key,
    r.label,
    async (signal) => {
      const overlays = await rasterHost().rasterize(r.project, signal)
      await exportProject({
        project: r.project,
        outPath: r.outFile,
        overlays,
        quality: r.quality,
        hardware: r.hardware,
        hw: r.hardware ? await detectHw(bins).catch(() => null) : null,
        resolvePath: (a) => resolveAssetPath(r.projectFile, a.path),
        bins,
        tmpDir: renderTmpDir('job'),
        signal,
        // 2 bản xuất cùng lúc → mỗi bản ít luồng hơn để không tranh nhau
        parallel: 2,
        onProgress: (f) => r.onProgress(Math.max(0, Math.min(1, f))),
        onNotice: r.onNotice,
      })
    },
    r.signal,
  )
}
