import { describe, expect, it } from 'vitest'
import { downloadUrlFor, friendlyUpdateError, installerName, parseUpdateConfig, plainNotes } from '../src/main/updater-core'
import { mergeMacUpdateInfo, releaseNotesFor } from '../scripts/prepare-release.mjs'

describe('tự cập nhật — đọc cấu hình & link tải', () => {
  it('đọc app-update.yml GitHub và generic', () => {
    expect(parseUpdateConfig('owner: nsv-media\nrepo: ai-edit-studio\nprovider: github\nreleaseType: release\nupdaterCacheDirName: ai-edit-studio-updater\n')).toEqual({
      provider: 'github',
      owner: 'nsv-media',
      repo: 'ai-edit-studio',
    })
    expect(parseUpdateConfig("provider: generic\nurl: 'http://127.0.0.1:8765/updates'\n")).toEqual({ provider: 'generic', url: 'http://127.0.0.1:8765/updates' })
    expect(parseUpdateConfig('provider: github\n')).toBeNull()
    expect(parseUpdateConfig('provider: generic\nurl: javascript:alert(1)\n')).toBeNull()
  })

  it('tên bộ cài khớp artifactName & link tải đúng kiến trúc', () => {
    expect(installerName('0.3.1', 'darwin', 'arm64')).toBe('AI-Edit-Studio-0.3.1-mac-arm64.dmg')
    expect(installerName('0.3.1', 'darwin', 'x64')).toBe('AI-Edit-Studio-0.3.1-mac-x64.dmg')
    const gh = { provider: 'github' as const, owner: 'nsv', repo: 'app' }
    expect(downloadUrlFor(gh, '0.3.1', 'darwin', 'arm64')).toBe('https://github.com/nsv/app/releases/download/v0.3.1/AI-Edit-Studio-0.3.1-mac-arm64.dmg')
    expect(downloadUrlFor({ provider: 'generic', url: 'https://cdn.vd.vn/app/' }, '0.3.1', 'win32', 'x64')).toBe('https://cdn.vd.vn/app/AI-Edit-Studio-0.3.1-win-x64.exe')
    expect(downloadUrlFor(gh, '0.3.1/../../x', 'darwin', 'arm64')).toBeNull()
  })

  it('ghi chú HTML → văn bản thuần; lỗi → câu dễ hiểu', () => {
    expect(plainNotes('<ul><li>Thêm <b>tự cập nhật</b></li><li>Sửa lỗi &amp; tối ưu</li></ul>')).toBe('• Thêm tự cập nhật\n• Sửa lỗi & tối ưu')
    expect(plainNotes(null)).toBeUndefined()
    expect(friendlyUpdateError(new Error('getaddrinfo ENOTFOUND github.com'))).toMatch(/kết nối/)
    expect(friendlyUpdateError(new Error('HttpError: 404 Not Found'))).toMatch(/bản phát hành/)
  })
})

describe('phát hành — gộp file cập nhật Mac & ghi chú', () => {
  const arm = `version: 0.3.1
files:
  - url: AI-Edit-Studio-0.3.1-mac-arm64.zip
    sha512: AAA==
    size: 100
    blockMapSize: 10
path: AI-Edit-Studio-0.3.1-mac-arm64.zip
sha512: AAA==
releaseDate: '2026-12-02T01:00:00.000Z'
`
  const x64 = arm.replaceAll('arm64', 'x64').replaceAll('AAA==', 'BBB==')

  it('gộp arm64 + x64 thành một latest-mac.yml', () => {
    const merged = mergeMacUpdateInfo([arm, x64])
    expect(merged).toContain('  - url: AI-Edit-Studio-0.3.1-mac-arm64.zip\n    sha512: AAA==\n    size: 100\n    blockMapSize: 10\n  - url: AI-Edit-Studio-0.3.1-mac-x64.zip\n    sha512: BBB==')
    expect(merged.startsWith('version: 0.3.1\nfiles:\n')).toBe(true)
    expect(merged).toContain('path: AI-Edit-Studio-0.3.1-mac-arm64.zip')
    expect(mergeMacUpdateInfo([arm, arm]).match(/- url:/g)).toHaveLength(1)
    expect(() => mergeMacUpdateInfo([arm, x64.replace('version: 0.3.1', 'version: 0.3.2')])).toThrow(/không khớp/)
  })

  it('lấy ghi chú đúng phiên bản trong CHANGELOG', () => {
    const cl = '# Nhật ký\n\n## [0.3.1] — 2026-12-03\n- Tự cập nhật\n- Sửa lỗi\n\n## [0.3.0] — 2026-12-02\n- Beat-sync\n'
    expect(releaseNotesFor(cl, '0.3.1')).toBe('- Tự cập nhật\n- Sửa lỗi')
    expect(releaseNotesFor(cl, '0.3.0')).toBe('- Beat-sync')
    expect(releaseNotesFor(cl, '0.3')).toBeNull()
  })
})
