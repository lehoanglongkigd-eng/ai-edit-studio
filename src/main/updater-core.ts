/**
 * Phần thuần (không phụ thuộc Electron) của bộ tự cập nhật — để kiểm thử được.
 */
import { posix } from 'node:path'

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

/** Một file trong latest*.yml (url là tên file tương đối, sha512 dạng base64) */
export interface UpdateFile {
  url: string
  sha512: string
  size?: number
}

/** Gói .zip của bản Mac đúng kiến trúc (arm64 / x64) — dùng cho bộ tự cập nhật riêng của Mac */
export function pickMacZip(files: readonly UpdateFile[] | undefined, arch: string): UpdateFile | null {
  const want = arch === 'arm64' ? 'arm64' : 'x64'
  const re = new RegExp(`(?:-mac-${want}|-${want}-mac)\\.zip$`, 'i')
  return (files ?? []).find((f) => re.test(f.url) && !!f.sha512) ?? null
}

/** Link tải một file của bản phát hành */
export function releaseAssetUrl(feed: UpdateFeed, version: string, file: string): string | null {
  if (/^https?:\/\//i.test(file)) return file
  if (!/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(version) || !/^[\w.-]+$/.test(file)) return null
  if (feed.provider === 'github') return `https://github.com/${feed.owner}/${feed.repo}/releases/download/v${version}/${file}`
  return `${feed.url.replace(/\/+$/, '')}/${encodeURIComponent(file)}`
}

/** Thư mục .app đang chạy, từ đường dẫn file chạy (…/X.app/Contents/MacOS/X) */
export function macBundleOf(exePath: string): string | null {
  return /^(\/.+?\.app)\/Contents\/MacOS\/[^/]+$/.exec(exePath)?.[1] ?? null
}

const isTranslocated = (p: string): boolean => /\/AppTranslocation\//.test(p)
const inVolumes = (p: string): boolean => p.startsWith('/Volumes/')
/** /Applications/X.app hoặc ~/Applications/X.app */
const inAppsFolder = (p: string): boolean => /^(?:\/Users\/[^/]+)?\/Applications\/[^/]+\.app$/.test(p)
const privateVar = (p: string): string => p.replace(/^\/var\//, '/private/var/')

/**
 * (0.9.7) macOS chạy app chưa «được người dùng chuyển chỗ» (mở thẳng trong cửa sổ .dmg, mở từ Downloads…) từ một bản sao
 * tạm chỉ đọc (AppTranslocation). Tìm chỗ thật của app đó trong kết quả lệnh `mount` (dòng «<chỗ thật> on <chỗ tạm>
 * (nullfs, …)»). Không tìm được → null. Hàm thuần.
 */
export function translocationOrigin(mountText: string, bundle: string): string | null {
  if (!isTranslocated(bundle)) return null
  const b = privateVar(bundle)
  for (const line of mountText.split(/\r?\n/)) {
    const m = /^(\/.+?) on (\/.+?\/AppTranslocation\/[^/ ]+) \(nullfs/.exec(line)
    if (m && b.startsWith(`${privateVar(m[2])}/`)) return m[1]
  }
  return null
}

/**
 * (0.9.7) Mac tự cập nhật — thay app nào, cài vào thư mục nào (hàm thuần):
 *  - app chạy bình thường → thay đúng app đang chạy, tại chỗ;
 *  - app bị chạy từ chỗ tạm nhưng chỗ thật là thư mục Applications → thay app trong Applications (bản mới không còn bị
 *    macOS chạy từ chỗ tạm);
 *  - app chạy thẳng từ đĩa .dmg / chỗ tạm của file ở Downloads… → cài vào /Applications (có bản cũ ở đó thì thay bản đó).
 * `old` có thể chưa tồn tại (cài mới vào Applications).
 */
export function macUpdatePlan(bundle: string, origin: string | null): { old: string; dir: string; moved: boolean } {
  if (!isTranslocated(bundle) && !inVolumes(bundle)) return { old: bundle, dir: posix.dirname(bundle), moved: false }
  if (origin && inAppsFolder(origin)) return { old: origin, dir: posix.dirname(origin), moved: false }
  return { old: posix.join('/Applications', posix.basename(origin ?? bundle)), dir: '/Applications', moved: true }
}

/**
 * Script thay app trên Mac — chạy tách rời, đợi app thoát rồi mới thay:
 *   $1 pid app đang chạy · $2 app cũ · $3 app mới (đã giải nén, kiểm tra) · $4 đích · $5 "1" = mở lại · $6 file log
 * Dời app cũ sang bản sao lưu → chuyển app mới vào → (mở lại) → xoá bản sao lưu. Chưa có app cũ (cài mới vào
 * Applications khi app đang chạy từ .dmg) → chuyển thẳng app mới vào.
 * Lỗi giữa chừng → trả app cũ về chỗ cũ.
 */
export const MAC_SWAP_SCRIPT = `
PID="$1"; OLD="$2"; NEW="$3"; DST="$4"; RELAUNCH="$5"; LOG="$6"
log() { printf '%s [thay app] %s\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" >> "$LOG" 2>/dev/null; }
i=0
while kill -0 "$PID" 2>/dev/null; do
  i=$((i+1))
  if [ "$i" -gt 600 ]; then log "app chưa thoát sau 60 giây — bỏ qua lần cập nhật này"; exit 1; fi
  sleep 0.1
done
if [ ! -d "$NEW" ]; then log "không thấy bản mới: $NEW"; exit 1; fi
BAK="$OLD.nsv-old"
rm -rf "$BAK"
HAD=0
if [ -e "$OLD" ]; then
  if ! mv "$OLD" "$BAK"; then
    log "không dời được bản cũ: $OLD"
    [ "$RELAUNCH" = "1" ] && open "$OLD"
    exit 1
  fi
  HAD=1
fi
if [ "$DST" != "$OLD" ] && [ -e "$DST" ]; then rm -rf "$DST"; fi
if mv "$NEW" "$DST"; then
  log "đã cài bản mới: $DST"
  [ "$RELAUNCH" = "1" ] && open "$DST"
  rm -rf "$BAK"
  exit 0
fi
log "không chuyển được bản mới vào $DST — trả lại bản cũ"
rm -rf "$DST"
if [ "$HAD" = "1" ]; then
  mv "$BAK" "$OLD"
  [ "$RELAUNCH" = "1" ] && open "$OLD"
fi
exit 1
`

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
