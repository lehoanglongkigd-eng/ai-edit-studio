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
