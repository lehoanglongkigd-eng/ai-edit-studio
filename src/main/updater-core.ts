/**
 * Phần thuần (không phụ thuộc Electron) của bộ tự cập nhật — để kiểm thử được.
 */

export type UpdateFeed = { provider: 'github'; owner: string; repo: string } | { provider: 'generic'; url: string }

/** Đọc resources/app-update.yml — YAML phẳng "khoá: giá trị" do electron-builder sinh khi build có `publish` */
export function parseUpdateConfig(text: string): UpdateFeed | null {
  const kv: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Za-z]+):\s*(.*?)\s*$/.exec(line)
    if (m) kv[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  if (kv.provider === 'github' && /^[\w.-]+$/.test(kv.owner ?? '') && /^[\w.-]+$/.test(kv.repo ?? '')) {
    return { provider: 'github', owner: kv.owner, repo: kv.repo }
  }
  if (kv.provider === 'generic' && /^https?:\/\/\S+$/.test(kv.url ?? '')) return { provider: 'generic', url: kv.url }
  return null
}

/** Tên bộ cài — PHẢI khớp artifactName trong electron-builder.cjs */
export function installerName(version: string, platform: string, arch: string): string | null {
  if (platform === 'darwin') return `AI-Edit-Studio-${version}-mac-${arch === 'arm64' ? 'arm64' : 'x64'}.dmg`
  if (platform === 'win32') return `AI-Edit-Studio-${version}-win-x64.exe`
  return null
}

/** Link tải bộ cài bản mới (dùng khi không tự cài được — Mac chưa ký số) */
export function downloadUrlFor(feed: UpdateFeed, version: string, platform: string, arch: string): string | null {
  if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(version)) return null
  const file = installerName(version, platform, arch)
  if (feed.provider === 'github') {
    const base = `https://github.com/${feed.owner}/${feed.repo}/releases`
    return file ? `${base}/download/v${version}/${file}` : `${base}/tag/v${version}`
  }
  const base = feed.url.replace(/\/+$/, '')
  return file ? `${base}/${encodeURIComponent(file)}` : base
}

/** Ghi chú phát hành (GitHub trả HTML) → văn bản thuần, an toàn để hiển thị */
export function plainNotes(notes: string | { version: string; note: string | null }[] | null | undefined): string | undefined {
  const raw = Array.isArray(notes) ? notes.map((n) => `${n.version}\n${n.note ?? ''}`).join('\n\n') : (notes ?? '')
  const text = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/(p|li|h\d|ul|ol|div)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text ? text.slice(0, 4000) : undefined
}

/** Lỗi kỹ thuật → câu tiếng Việt dễ hiểu */
export function friendlyUpdateError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|net::ERR_(INTERNET|NAME|CONNECTION|TIMED|NETWORK)/i.test(msg)) {
    return 'Không kết nối được máy chủ cập nhật — kiểm tra mạng rồi thử lại.'
  }
  if (/\b404\b|No published versions|Cannot find latest|Unable to find latest version/i.test(msg)) {
    return 'Chưa tìm thấy bản phát hành nào trên nguồn cập nhật (kho GitHub phải công khai và có Release).'
  }
  if (/sha512 checksum mismatch|signature|code sign/i.test(msg)) return 'File cập nhật không khớp chữ ký/kiểm tra toàn vẹn — đã huỷ để an toàn.'
  return `Lỗi cập nhật: ${msg.split('\n')[0].slice(0, 200)}`
}
