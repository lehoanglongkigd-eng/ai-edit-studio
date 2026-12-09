/**
 * «EDIT THEO MẪU» — học từ link TikTok / YouTube (yt-dlp): chỉ nhận đúng trang, tham số dạng mảng (link sau `--`),
 * giới hạn 1080p / 180 s / 300 MB, đọc tiến độ, phân loại lỗi, lỗi trích xuất → cập nhật yt-dlp rồi thử lại 1 lần.
 * Không gọi mạng, không chạy yt-dlp thật (lệnh chạy giả).
 */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { classifyYtdlpError, fetchLinkClip, parseSampleLink, parseYtdlpProgress, parseYtdlpResult, progressReader, ytdlpArgs, ytdlpAsset, ytdlpBin, type YtdlpDeps } from '../src/main/sample/ytdlp'

const ROOT = join(tmpdir(), `nsv-sample-link-${process.pid}`)

beforeAll(async () => {
  await mkdir(ROOT, { recursive: true })
})
afterAll(async () => {
  await rm(ROOT, { recursive: true, force: true })
})

describe('link TikTok / YouTube', () => {
  it('chỉ nhận tiktok.com / youtube.com / youtu.be, chuẩn hoá https, bỏ link lạ / có mật khẩu / trang chủ', () => {
    expect(parseSampleLink('https://www.tiktok.com/@kenh/video/7400000000000000001?is_from_webapp=1')).toEqual({ url: 'https://www.tiktok.com/@kenh/video/7400000000000000001?is_from_webapp=1', site: 'tiktok' })
    expect(parseSampleLink('vt.tiktok.com/ZSabc123/')?.site).toBe('tiktok')
    expect(parseSampleLink('http://youtu.be/dQw4w9WgXcQ#t=10')).toEqual({ url: 'https://youtu.be/dQw4w9WgXcQ', site: 'youtube' })
    expect(parseSampleLink('https://www.youtube.com/shorts/abc123')?.site).toBe('youtube')
    for (const bad of ['', 'https://evil.com/tiktok.com/x', 'https://tiktok.com.evil.com/a', 'https://user:pw@youtube.com/watch?v=1', 'https://www.youtube.com/', 'file:///etc/passwd', 'https://youtube.com:8080/watch?v=1', '--exec rm x', 'https://youtu.be/a b'])
      expect(parseSampleLink(bad)).toBeNull()
  })

  it('tham số: mảng, link đứng sau «--», giới hạn 1080p / 180 s / 300 MB, FFmpeg của app, bỏ cấu hình riêng', () => {
    const a = ytdlpArgs('https://youtu.be/x', '/tmp/out', '/app/ffmpeg', '/tmp/out/.kq.txt')
    expect(a[a.indexOf('--print-to-file') + 2]).toBe('/tmp/out/.kq.txt')
    expect(a).not.toContain('--print') // --print bật chế độ im lặng → mất tiến độ
    expect(a.slice(-2)).toEqual(['--', 'https://youtu.be/x'])
    expect(a).toContain('--ignore-config')
    expect(a).toContain('--no-playlist')
    expect(a[a.indexOf('--max-filesize') + 1]).toBe('300M')
    expect(a[a.indexOf('--download-sections') + 1]).toBe('*0-180')
    expect(a[a.indexOf('-S') + 1]).toMatch(/^res:1080/)
    expect(a[a.indexOf('--ffmpeg-location') + 1]).toBe('/app/ffmpeg')
    expect(a.some((x) => /--exec|--cookies/.test(x))).toBe(false)
  })

  it('tiến độ, kết quả, lỗi', () => {
    expect(parseYtdlpProgress('[download]  42.5% of   10.00MiB at  1.00MiB/s ETA 00:05')).toBeCloseTo(0.425)
    expect(parseYtdlpProgress('frame=  300 fps=60 time=00:01:30.00 bitrate=1000kbits/s')).toBeCloseTo(0.5)
    expect(parseYtdlpProgress('[info] abc')).toBeNull()
    // clip ngắn hơn 180 s: tổng lấy theo «Duration:» FFmpeg in ra trước
    const read = progressReader()
    expect(read('  Duration: 00:00:20.00, start: 0.000000, bitrate: 3557 kb/s')).toBeNull()
    expect(read('frame=  300 fps=60 q=-1.0 size=1024kB time=00:00:10.00 bitrate=1.0kbits/s')).toBeCloseTo(0.5)
    const long = progressReader()
    long('  Duration: 00:10:34.57, start: 0.000000')
    expect(long('size=1kB time=00:01:30.00 bitrate=1')).toBeCloseTo(0.5) // video dài: chỉ tải 180 s đầu
    expect(parseYtdlpResult('[download] 100%\n{"path":"/tmp/out/tiktok-1.mp4","title":"Clip hay","duration":245.3}\n')).toEqual({ path: '/tmp/out/tiktok-1.mp4', title: 'Clip hay', durationSec: 180 })
    expect(parseYtdlpResult('không có gì')).toBeNull()
    expect(classifyYtdlpError('ERROR: [youtube] x: Sign in to confirm you’re not a bot').kind).toBe('login')
    expect(classifyYtdlpError('ERROR: [TikTok] 123: Unable to extract universal data').kind).toBe('extract')
    expect(classifyYtdlpError('ERROR: Private video').kind).toBe('private')
    const other = classifyYtdlpError('ERROR: lạ quá')
    expect(other.kind).toBe('other')
    expect(other.message).toMatch(/kéo thả/)
  })

  it('bản ghim cho Mac / Windows (x64, ARM); máy khác → null', () => {
    expect(ytdlpAsset('darwin', 'arm64')?.name).toBe('yt-dlp_macos')
    expect(ytdlpAsset('win32', 'x64')?.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(ytdlpAsset('win32', 'arm64')?.name).toBe('yt-dlp_arm64.exe')
    expect(ytdlpAsset('linux', 'x64')).toBeNull()
  })

  it('tải: lỗi trích xuất → chạy «-U» rồi thử lại 1 lần; tiến độ gửi ra ngoài', async () => {
    const root = join(ROOT, 'tools')
    const bin = ytdlpBin(root, 'darwin')
    await mkdir(join(root, 'yt-dlp'), { recursive: true })
    await writeFile(bin, '#!/bin/sh\n')
    const out = join(ROOT, 'links')
    const clip = join(out, 'tiktok-7400.mp4')
    const calls: string[][] = []
    let n = 0
    const deps: YtdlpDeps = {
      root,
      platform: 'darwin',
      arch: 'arm64',
      fetch: async () => new Response(''),
      run: async (_bin, args, onLine) => {
        calls.push(args)
        if (args[0] === '-U') return { code: 0, stdout: 'Updated yt-dlp', stderr: '' }
        n++
        if (n === 1) return { code: 1, stdout: '', stderr: 'ERROR: [TikTok] 7400: Unable to extract webpage video data' }
        onLine('[download]  50.0% of 2.00MiB')
        await writeFile(clip, 'mp4')
        await writeFile(args[args.indexOf('--print-to-file') + 2], `{"path":${JSON.stringify(clip)},"title":"Clip TikTok","duration":21.5}\n`)
        return { code: 0, stdout: '', stderr: '' }
      },
    }
    const seen: string[] = []
    const r = await fetchLinkClip('https://www.tiktok.com/@kenh/video/7400', { deps, outDir: out, ffmpeg: '/ff', progress: (p) => seen.push(`${p.stage}:${Math.round(p.progress * 100)}`), signal: new AbortController().signal })
    expect(r).toEqual({ path: clip, title: 'Clip TikTok', durationSec: 21.5, url: 'https://www.tiktok.com/@kenh/video/7400' })
    expect(calls.map((c) => c[0])).toEqual(['--ignore-config', '-U', '--ignore-config'])
    expect(seen).toContain('update:0')
    expect(seen).toContain('download:50')
  })

  it('cần đăng nhập → báo rõ, không cập nhật; link sai / chưa cài → báo trước khi chạy', async () => {
    const root = join(ROOT, 'tools2')
    await mkdir(join(root, 'yt-dlp'), { recursive: true })
    await writeFile(ytdlpBin(root, 'win32'), 'x')
    const calls: string[][] = []
    const deps: YtdlpDeps = {
      root,
      platform: 'win32',
      arch: 'x64',
      fetch: async () => new Response(''),
      run: async (_b, args) => {
        calls.push(args)
        return { code: 1, stdout: '', stderr: 'ERROR: [youtube] abc: Sign in to confirm your age' }
      },
    }
    const o = { deps, outDir: join(ROOT, 'l2'), ffmpeg: '/ff', progress: () => undefined, signal: new AbortController().signal }
    await expect(fetchLinkClip('https://youtu.be/abc', o)).rejects.toThrow(/đăng nhập/)
    expect(calls).toHaveLength(1)
    await expect(fetchLinkClip('https://vimeo.com/123', o)).rejects.toThrow(/TikTok hoặc YouTube/)
    await expect(fetchLinkClip('https://youtu.be/abc', { ...o, deps: { ...deps, root: join(ROOT, 'chua-cai') } })).rejects.toThrow(/Chưa cài/)
  })
})
