/**
 * Cấu hình đóng gói electron-builder: macOS (.dmg + .zip) & Windows (.exe NSIS).
 * Build mỗi nền tảng trên chính hệ điều hành đó (FFmpeg/ffprobe tải theo nền tảng lúc npm install)
 * — xem .github/workflows/build.yml.
 *
 * NGUỒN TỰ CẬP NHẬT (ghi vào app lúc build → app-update.yml):
 *   UPDATE_REPO=chu-kho/ten-kho   → GitHub Releases (CI tự đặt = kho GitHub đang chạy)
 *   UPDATE_URL=https://may-chu/…  → máy chủ web bất kỳ (thư mục chứa latest*.yml + bộ cài)
 *   không đặt gì                  → bản build KHÔNG tự cập nhật (dùng thử tại máy)
 */
function publishConfig() {
  const url = (process.env.UPDATE_URL || '').trim()
  const repo = (process.env.UPDATE_REPO || '').trim()
  if (url) {
    if (!/^https?:\/\//.test(url)) throw new Error(`UPDATE_URL phải bắt đầu bằng http(s):// — đang là "${url}"`)
    return [{ provider: 'generic', url }]
  }
  if (repo) {
    const m = /^([\w.-]+)\/([\w.-]+)$/.exec(repo)
    if (!m) throw new Error(`UPDATE_REPO phải có dạng chu-kho/ten-kho — đang là "${repo}"`)
    return [{ provider: 'github', owner: m[1], repo: m[2], releaseType: 'release' }]
  }
  return null
}

/** Tên file bộ cài — PHẢI khớp installerName() trong src/main/updater-core.ts */
const ARTIFACT_MAC = 'AI-Edit-Studio-${version}-mac-${arch}.${ext}'
const ARTIFACT_WIN = 'AI-Edit-Studio-${version}-win-${arch}.${ext}'

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'vn.aieditstudio.app',
  // tên hiển thị (tên .app/.exe, Dock, lối tắt) — tên nội bộ trong package.json giữ "AI Edit Studio"
  // để thư mục dữ liệu & key đã lưu không đổi; tên file bộ cài giữ AI-Edit-Studio-* cho bản cũ tự cập nhật được
  productName: 'CUKCUK',
  copyright: 'Copyright © 2026',
  directories: {
    buildResources: 'build',
    output: 'release/${version}',
  },
  files: ['out/**', 'package.json', '!**/*.map'],
  asar: true,
  // Binary FFmpeg/ffprobe phải nằm ngoài app.asar mới chạy được
  asarUnpack: ['node_modules/ffmpeg-static/**', 'node_modules/@ffprobe-installer/**'],
  // tài nguyên kèm app (model lọc ồn RNNoise…) → <app>/Resources/rnnoise/…
  extraResources: [{ from: 'resources', to: '.', filter: ['**/*', '!**/README.md'] }],
  npmRebuild: false,
  publish: publishConfig(),
  mac: {
    category: 'public.app-category.video',
    // .zip dùng cho tự cập nhật, .dmg để cài lần đầu
    target: ['dmg', 'zip'],
    icon: 'build/icon.png',
    hardenedRuntime: true,
    // Chưa có chứng chỉ Apple Developer → ký ad-hoc ("-") cho chữ ký khớp nội dung app.
    // Không ký, macOS báo app "bị hỏng"; ký ad-hoc thì chỉ báo "không xác minh được" kèm nút Mở.
    identity: process.env.CSC_LINK ? undefined : '-',
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    artifactName: ARTIFACT_MAC,
  },
  dmg: {
    writeUpdateInfo: false,
  },
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    // (0.17) app đổi tên thành CUKCUK nhưng file chạy và thư mục cài giữ tên cũ: quyền mạng của Windows (điện thoại), biểu tượng
    // đã ghim ở thanh tác vụ và kết nối Claude Desktop đều nhớ đúng đường dẫn này
    executableName: 'NSV Edit',
    icon: 'build/icon.ico',
    artifactName: ARTIFACT_WIN,
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    shortcutName: 'CUKCUK',
  },
}
