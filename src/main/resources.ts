/** Đường dẫn tới tài nguyên đóng gói kèm app (model AI nhỏ, file mẫu…) — thư mục resources/ của dự án */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

export function resourcePath(...parts: string[]): string {
  // bản đóng gói: electron-builder chép resources/ → <app>/Contents/Resources (extraResources)
  return app.isPackaged ? join(process.resourcesPath, ...parts) : join(app.getAppPath(), 'resources', ...parts)
}

/** Công cụ "Mắt Thần" native (Apple Vision) — chỉ có trên macOS */
export function visionBin(): string | null {
  if (process.platform !== 'darwin') return null
  const p = resourcePath('vision', 'aies-vision')
  return existsSync(p) ? p : null
}
