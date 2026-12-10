/** Xử lý đường dẫn không phụ thuộc Node (dùng được ở renderer) */
export const isAbsolutePath = (p: string): boolean => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\')

export function dirnameOf(p: string): string {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return i > 0 ? p.slice(0, i) : p
}

/** Asset có thể lưu đường dẫn tương đối so với thư mục dự án (footage AI tạo) → đổi ra tuyệt đối */
export function resolveAssetPath(projectFile: string | null, assetPath: string): string {
  if (isAbsolutePath(assetPath) || !projectFile) return assetPath
  const dir = dirnameOf(projectFile)
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
  return `${dir}${sep}${assetPath.replace(/[\\/]/g, sep)}`
}

/** «…/AI Edit Studio/Thời sự-2026…» — 2 thư mục cuối của dự án, bỏ tên file project.json (hiện ở mục Gần đây) */
export function shortProjectPath(file: string): string {
  const parts = file.split(/[\\/]/).filter(Boolean)
  if (/\.(json|nsv)$/i.test(parts[parts.length - 1] ?? '')) parts.pop()
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : parts.join('/')
}
