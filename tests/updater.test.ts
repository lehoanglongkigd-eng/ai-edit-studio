import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  downloadUrlFor,
  friendlyUpdateError,
  installerName,
  MAC_SWAP_SCRIPT,
  macBundleOf,
  macUpdatePlan,
  translocationOrigin,
  parseUpdateConfig,
  pickMacZip,
  plainNotes,
  releaseAssetUrl,
} from '../src/main/updater-core'
import { introFrom, mergeMacUpdateInfo, plainChanges, releaseNotesFor, releasePage, withNotes } from '../scripts/prepare-release.mjs'

/** đúng thư viện electron-updater dùng để đọc latest.yml */
const { load } = createRequire(import.meta.url)('js-yaml') as { load(s: string): unknown }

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

  it('(0.17.1) trang tải lấy đúng đoạn mô tả trong README: tên app, MAICOLONK phát triển, tính năng, hai ngôn ngữ, ngắn gọn', () => {
    const readme = readFileSync(join(__dirname, '../README.md'), 'utf8')
    const intro = introFrom(readme)!
    expect(intro.startsWith('**CUKCUK** là app ra lệnh cho CapCut dựng video ngắn, phát triển bởi **MAICOLONK**.')).toBe(true)
    expect(intro).toContain('**CUKCUK** is an app that builds short videos for you in CapCut, developed by **MAICOLONK**.')
    const [vi, en] = intro.split('\n---\n').map((x) => x.split('\n').filter((l) => l.startsWith('- ')))
    // hai bên nói cùng một chuyện, mỗi tính năng một dòng ngắn
    expect(vi.length).toBe(en.length)
    expect(vi.length).toBeLessThanOrEqual(8)
    for (const l of [...vi, ...en]) expect(l.length, l).toBeLessThanOrEqual(82)
    expect(intro).not.toMatch(/<!--|<p|<img|\]\((?!https)/)
    expect(introFrom(readme.replaceAll('\n', '\r\n'))).toBe(intro)
    expect(introFrom('# Không có đoạn đánh dấu')).toBeNull()
    expect(releasePage('Mô tả', 'v0.17.1', 'chu/kho')).toBe("Mô tả\n\n[Có gì mới / What's new](https://github.com/chu/kho/blob/v0.17.1/CHANGELOG.md)\n")
    expect(releasePage('Mô tả', 'v0.17.1', undefined)).toBe('Mô tả\n')
  })

  it('(0.17.1) «Có gì mới» của app nằm trong latest.yml: chữ trơn, app cũ đọc được, phần tải về không đổi', () => {
    const news = plainChanges('**Nói rõ `giọng`.**\n\n- Tên dạng mới: «Có giọng đọc»\n- Xem [cách dùng](docs/x.md)\n')
    expect(news).toBe('Nói rõ giọng.\n\n• Tên dạng mới: «Có giọng đọc»\n• Xem cách dùng')
    const yml = withNotes(arm.replaceAll('\n', '\r\n'), news)
    const { releaseNotes, ...rest } = load(yml) as Record<string, unknown>
    expect(releaseNotes).toBe(news)
    expect(rest).toEqual(load(arm))
    expect(plainNotes(releaseNotes as string)).toBe(news)
    expect(withNotes(yml, 'khác')).toBe(yml)
    // đúng ghi chú của bản đang có trong mã
    const version = (JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8')) as { version: string }).version
    const real = plainChanges(releaseNotesFor(readFileSync(join(__dirname, '../CHANGELOG.md'), 'utf8'), version)!)
    expect((load(withNotes(mergeMacUpdateInfo([arm, x64]), real)) as { releaseNotes: string }).releaseNotes).toBe(real)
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

  it('thư mục .app từ đường dẫn file chạy', () => {
    expect(macBundleOf('/Applications/NSV Edit.app/Contents/MacOS/NSV Edit')).toBe('/Applications/NSV Edit.app')
    expect(macBundleOf('/usr/local/bin/node')).toBeNull()
  })

  // (0.9.7) máy thật: app mở thẳng trong cửa sổ .dmg → macOS chạy từ chỗ tạm → trước đây báo «tải bản mới» mãi
  const MOUNT = [
    '/dev/disk3s5 on /System/Volumes/Data (apfs, local, journaled, nobrowse, protect, root data)',
    '/dev/disk7s1 on /Volumes/NSV Edit 0.9.5-arm64 (hfs, local, nodev, nosuid, read-only, journaled, noowners, quarantine, mounted by mac)',
    '/Volumes/NSV Edit 0.9.5-arm64/NSV Edit.app on /private/var/folders/nf/brn95/T/AppTranslocation/EC9DEFA6-235F (nullfs, local, nodev, nosuid, read-only, noowners, quarantine, nobrowse, mounted by mac)',
    '/Users/a/Downloads/NSV Edit.app on /private/var/folders/nf/brn95/T/AppTranslocation/77AA-01 (nullfs, local, nodev, nosuid, read-only, noowners, quarantine, nobrowse, mounted by mac)',
    '/Applications/NSV Edit.app on /private/var/folders/nf/brn95/T/AppTranslocation/0B0B-02 (nullfs, local, read-only, nobrowse)',
  ].join('\n')
  const tmp = (id: string): string => `/private/var/folders/nf/brn95/T/AppTranslocation/${id}/d/NSV Edit.app`

  it('tìm chỗ thật của app bị macOS chạy từ chỗ tạm (đọc lệnh mount)', () => {
    expect(translocationOrigin(MOUNT, tmp('EC9DEFA6-235F'))).toBe('/Volumes/NSV Edit 0.9.5-arm64/NSV Edit.app')
    expect(translocationOrigin(MOUNT, tmp('77AA-01'))).toBe('/Users/a/Downloads/NSV Edit.app')
    // Electron có thể trả /var/… thay vì /private/var/…
    expect(translocationOrigin(MOUNT, tmp('0B0B-02').replace('/private/var/', '/var/'))).toBe('/Applications/NSV Edit.app')
    expect(translocationOrigin(MOUNT, tmp('FFFF'))).toBeNull()
    expect(translocationOrigin(MOUNT, '/Applications/NSV Edit.app')).toBeNull()
    expect(translocationOrigin('', tmp('EC9DEFA6-235F'))).toBeNull()
  })

  it('cài bản mới vào đâu: tại chỗ / Applications (cả khi đang chạy từ .dmg, từ Downloads)', () => {
    expect(macUpdatePlan('/Applications/NSV Edit.app', null)).toEqual({ old: '/Applications/NSV Edit.app', dir: '/Applications', moved: false })
    expect(macUpdatePlan('/Users/a/Applications/NSV Edit.app', null)).toEqual({ old: '/Users/a/Applications/NSV Edit.app', dir: '/Users/a/Applications', moved: false })
    expect(macUpdatePlan('/Users/a/Desktop/NSV Edit.app', null).old).toBe('/Users/a/Desktop/NSV Edit.app')
    // mở thẳng trong .dmg → cài vào Applications (bản 0.9.5 đã kéo vào đó sẽ được thay)
    expect(macUpdatePlan(tmp('EC9DEFA6-235F'), '/Volumes/NSV Edit 0.9.5-arm64/NSV Edit.app')).toEqual({ old: '/Applications/NSV Edit.app', dir: '/Applications', moved: true })
    expect(macUpdatePlan('/Volumes/NSV Edit 0.9.5-arm64/NSV Edit.app', null)).toEqual({ old: '/Applications/NSV Edit.app', dir: '/Applications', moved: true })
    expect(macUpdatePlan(tmp('77AA-01'), '/Users/a/Downloads/NSV Edit.app').old).toBe('/Applications/NSV Edit.app')
    expect(macUpdatePlan(tmp('FFFF'), null).old).toBe('/Applications/NSV Edit.app')
    // chỗ thật nằm trong Applications → thay đúng bản đó
    expect(macUpdatePlan(tmp('0B0B-02'), '/Applications/NSV Edit.app')).toEqual({ old: '/Applications/NSV Edit.app', dir: '/Applications', moved: false })
    expect(macUpdatePlan(tmp('0B0B-02'), '/Users/a/Applications/NSV Edit.app').dir).toBe('/Users/a/Applications')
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

    it('(0.9.7) chưa có app trong Applications (đang chạy từ .dmg) → chuyển thẳng bản mới vào', () => {
      const { root, apps, staged, log } = setup()
      try {
        const dst = join(apps, 'NSV Edit.app')
        const next = join(staged, 'NSV Edit.app')
        fakeApp(next, 'mới')
        expect(run(999999, dst, next, dst, log)).toBe(0)
        expect(readFileSync(join(dst, 'Contents', 'mark.txt'), 'utf8')).toBe('mới')
        expect(existsSync(next)).toBe(false)
        expect(existsSync(`${dst}.nsv-old`)).toBe(false)
        // không chuyển được vào đích → không có gì để trả lại, báo lỗi
        fakeApp(next, 'mới')
        expect(run(999999, join(root, 'khong-co', 'NSV Edit.app'), next, join(root, 'khong-co', 'NSV Edit.app'), log)).toBe(1)
        expect(readFileSync(log, 'utf8')).toMatch(/không chuyển được bản mới/)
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
