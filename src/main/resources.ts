/** Đường dẫn tới tài nguyên đóng gói kèm app (model AI nhỏ, file mẫu…) — thư mục resources/ của dự án */
import { join } from 'node:path'
import { app } from 'electron'

export function resourcePath(...parts: string[]): string {
  // bản đóng gói: electron-builder chép resources/ → <app>/Contents/Resources (extraResources)
  return app.isPackaged ? join(process.resourcesPath, ...parts) : join(app.getAppPath(), 'resources', ...parts)
}
