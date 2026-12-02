import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  downloadUrlFor,
  friendlyUpdateError,
  installerName,
  MAC_SWAP_SCRIPT,
  macBundleOf,
  macLocationBlocker,
  parseUpdateConfig,
  pickMacZip,
  plainNotes,
  releaseAssetUrl,
} from '../src/main/updater-core'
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

describe('Mac tự cập nhật (app ký ad-hoc)', () => {
  const files = [
    { url: 'AI-Edit-Studio-0.4.4-mac-arm64.zip', sha512: 'A==', size: 10 },
    { url: 'AI-Edit-Studio-0.4.4-mac-arm64.dmg', sha512: 'B==', size: 11 },
    { url: 'AI-Edit-Studio-0.4.4-mac-x64.zip', sha512: 'C==', size: 12 },
  ]

  it('chọn đúng gói .zip theo kiến trúc, link tải theo nguồn', () => {
    expect(pickMacZip(files, 'arm64')?.sha512).toBe('A==')
    expect(pickMacZip(files, 'x64')?.sha512).toBe('C==')
    expect(pickMacZip(files.slice(0, 2), 'x64')).toBeNull()
    expect(pickMacZip(undefined, 'arm64')).toBeNull()
    const gh = { provider: 'github' as const, owner: 'o', repo: 'r' }
    expect(releaseAssetUrl(gh, '0.4.4', files[0].url)).toBe('https://github.com/o/r/releases/download/v0.4.4/AI-Edit-Studio-0.4.4-mac-arm64.zip')
    expect(releaseAssetUrl({ provider: 'generic', url: 'http://127.0.0.1:9/feed/' }, '0.4.4', files[0].url)).toBe('http://127.0.0.1:9/feed/AI-Edit-Studio-0.4.4-mac-arm64.zip')
    expect(releaseAssetUrl(gh, '0.4.4', '../x.zip')).toBeNull()
    expect(releaseAssetUrl(gh, 'abc', files[0].url)).toBeNull()
  })

  it('nhận ra vị trí app không tự thay được', () => {
    expect(macBundleOf('/Applications/NSV Edit.app/Contents/MacOS/NSV Edit')).toBe('/Applications/NSV Edit.app')
    expect(macBundleOf('/usr/local/bin/node')).toBeNull()
    expect(macLocationBlocker('/Applications/NSV Edit.app')).toBeNull()
    expect(macLocationBlocker('/Users/a/Applications/NSV Edit.app')).toBeNull()
    expect(macLocationBlocker('/private/var/folders/x/AppTranslocation/ABC/d/NSV Edit.app')).toMatch(/Applications/)
    expect(macLocationBlocker('/Volumes/NSV Edit 0.4.4/NSV Edit.app')).toMatch(/\.dmg/)
    expect(macLocationBlocker(null)).toMatch(/vị trí/)
  })

  describe.skipIf(process.platform === 'win32')('script thay app', () => {
    const fakeApp = (path: string, mark: string): void => {
      mkdirSync(join(path, 'Contents', 'MacOS'), { recursive: true })
      writeFileSync(join(path, 'Contents', 'mark.txt'), mark)
    }
    const run = (pid: number, oldApp: string, next: string, dst: string, log: string): number =>
      spawnSync('/bin/sh', ['-c', MAC_SWAP_SCRIPT, 'nsv-update', String(pid), oldApp, next, dst, '0', log]).status ?? -1
    const setup = (): { root: string; apps: string; staged: string; log: string } => {
      const root = mkdtempSync(join(tmpdir(), 'nsv-swap-'))
      const apps = join(root, 'Applications')
      const staged = join(root, 'pending-update', 'staged')
      mkdirSync(apps, { recursive: true })
      mkdirSync(staged, { recursive: true })
      return { root, apps, staged, log: join(root, 'updater.log') }
    }

    it('đợi app thoát rồi thay app (đổi tên AI Edit Studio → NSV Edit), xoá bản cũ', async () => {
      const { root, apps, staged, log } = setup()
      try {
        const oldApp = join(apps, 'AI Edit Studio.app')
        const next = join(staged, 'NSV Edit.app')
        const dst = join(apps, 'NSV Edit.app')
        fakeApp(oldApp, 'cũ')
        fakeApp(next, 'mới')
        // "app đang chạy" thoát sau 0.4 giây — script phải đợi
        const app = spawn('/bin/sleep', ['0.4'])
        const t0 = Date.now()
        const code = await new Promise<number>((resolve) => {
          const c = spawn('/bin/sh', ['-c', MAC_SWAP_SCRIPT, 'nsv-update', String(app.pid), oldApp, next, dst, '0', log])
          c.on('exit', (n) => resolve(n ?? -1))
        })
        expect(code).toBe(0)
        expect(Date.now() - t0).toBeGreaterThanOrEqual(350)
        expect(readFileSync(join(dst, 'Contents', 'mark.txt'), 'utf8')).toBe('mới')
        expect(existsSync(oldApp)).toBe(false)
        expect(existsSync(`${oldApp}.nsv-old`)).toBe(false)
        expect(existsSync(next)).toBe(false)
        expect(readFileSync(log, 'utf8')).toMatch(/đã cài bản mới/)
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    })

    it('cùng tên: thay tại chỗ', () => {
      const { root, apps, staged, log } = setup()
      try {
        const oldApp = join(apps, 'NSV Edit.app')
        const next = join(staged, 'NSV Edit.app')
        fakeApp(oldApp, 'cũ')
        fakeApp(next, 'mới')
        expect(run(999999, oldApp, next, oldApp, log)).toBe(0)
        expect(readFileSync(join(oldApp, 'Contents', 'mark.txt'), 'utf8')).toBe('mới')
        expect(existsSync(`${oldApp}.nsv-old`)).toBe(false)
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    })

    it('lỗi giữa chừng → giữ nguyên app cũ', () => {
      const { root, apps, staged, log } = setup()
      try {
        const oldApp = join(apps, 'NSV Edit.app')
        fakeApp(oldApp, 'cũ')
        // thiếu bản mới
        expect(run(999999, oldApp, join(staged, 'NSV Edit.app'), oldApp, log)).toBe(1)
        expect(readFileSync(join(oldApp, 'Contents', 'mark.txt'), 'utf8')).toBe('cũ')
        // không chuyển được bản mới vào đích → trả app cũ về chỗ cũ
        const next = join(staged, 'NSV Edit.app')
        fakeApp(next, 'mới')
        expect(run(999999, oldApp, next, join(root, 'khong-co', 'NSV Edit.app'), log)).toBe(1)
        expect(readFileSync(join(oldApp, 'Contents', 'mark.txt'), 'utf8')).toBe('cũ')
        expect(existsSync(`${oldApp}.nsv-old`)).toBe(false)
        expect(readFileSync(log, 'utf8')).toMatch(/trả lại bản cũ/)
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    })
  })
})
