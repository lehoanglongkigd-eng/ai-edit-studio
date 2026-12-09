/**
 * HỌC TỪ LINK TIKTOK / YOUTUBE — tải clip mẫu bằng yt-dlp (mã nguồn mở, cài một lần khi người dùng đồng ý):
 *  - bản yt-dlp GHIM + sha256 (như whisper), cài vào `userData/tools/yt-dlp/`, tải tiếp được, kiểm mã khi tải xong;
 *  - chỉ nhận link tiktok.com / youtube.com / youtu.be; tham số dạng mảng (không qua shell), `--` trước link;
 *  - tối đa 1080p, 180 giây đầu, 300 MB; ghép bằng FFmpeg của app; bỏ cấu hình riêng của máy (`--ignore-config`);
 *  - lỗi trích xuất (trang đổi cách chạy) → tự cập nhật yt-dlp (`-U`, yt-dlp tự kiểm SHA2-256SUMS) rồi thử lại 1 lần;
 *    vẫn lỗi / cần đăng nhập → báo «tải video về máy rồi kéo thả vào».
 * Phần kiểm link, tham số, đọc tiến độ là hàm thuần (test không cần mạng).
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { downloadAsset, type WhisperAsset } from '../ai/whisper-install'
import { SAMPLE_MAX_SEC } from './measure'

export const YTDLP_VERSION = '2026.12.06'
const gh = (name: string): string => `https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/${name}`
const MAC: WhisperAsset = { name: 'yt-dlp_macos', url: gh('yt-dlp_macos'), size: 37_491_008, sha256: '4cc85940e10e5d7f8705d1461dba87fda6d9f703fc3ea3de978349c4492c1417' }
/** sha256 = trường `digest` của asset trên GitHub API (bản 2026.12.06) */
export const YTDLP_ASSETS: Record<string, WhisperAsset> = {
  'darwin-arm64': MAC,
  'darwin-x64': MAC,
  'win32-x64': { name: 'yt-dlp.exe', url: gh('yt-dlp.exe'), size: 23_634_477, sha256: 'ac8abef21e2c2a6a341cff7969b05497aad40390b22beb5ab1bd1cdcf8792df5' },
  'win32-arm64': { name: 'yt-dlp_arm64.exe', url: gh('yt-dlp_arm64.exe'), size: 22_827_788, sha256: 'c573b573e0a12d6889ab9c39a96377026cfb31b50503499f9793cca69c0f6c82' },
}
export const MAX_LINK_MB = 300

export const ytdlpAsset = (platform: string, arch: string): WhisperAsset | null => YTDLP_ASSETS[`${platform}-${arch}`] ?? null
export const ytdlpBin = (root: string, platform: string): string => join(root, 'yt-dlp', platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp')

const HOSTS: Record<string, 'tiktok' | 'youtube'> = {
  'tiktok.com': 'tiktok',
  'www.tiktok.com': 'tiktok',
  'm.tiktok.com': 'tiktok',
  'vm.tiktok.com': 'tiktok',
  'vt.tiktok.com': 'tiktok',
  'youtube.com': 'youtube',
  'www.youtube.com': 'youtube',
  'm.youtube.com': 'youtube',
  'youtu.be': 'youtube',
}

/** Link hợp lệ (TikTok / YouTube, http/https, không có thông tin đăng nhập) → link chuẩn; còn lại null */
export function parseSampleLink(input: string): { url: string; site: 'tiktok' | 'youtube' } | null {
  const raw = input.trim()
  if (!raw || raw.length > 500 || /\s/.test(raw)) return null
  let u: URL
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  if (u.username || u.password || u.port) return null
  const site = HOSTS[u.hostname.toLowerCase()]
  if (!site) return null
  if (u.pathname === '/' || u.pathname === '') return null
  u.protocol = 'https:'
  u.hash = ''
  return { url: u.href, site }
}

/** Tham số yt-dlp (mảng — không qua shell) */
export function ytdlpArgs(url: string, outDir: string, ffmpeg: string, resultFile: string): string[] {
  return [
    '--ignore-config',
    '--no-playlist',
    '--no-warnings',
    '--newline',
    '--progress',
    '--no-mtime',
    '--restrict-filenames',
    '-f',
    'bv*+ba/b',
    '-S',
    'res:1080,fps:30,vcodec:h264,acodec:aac', // học mẫu đo ở 15 khung/giây → 30 fps đủ, nhẹ gần nửa so với 60 fps
    '--merge-output-format',
    'mp4',
    '--max-filesize',
    `${MAX_LINK_MB}M`,
    '--download-sections',
    `*0-${SAMPLE_MAX_SEC}`,
    '--ffmpeg-location',
    ffmpeg,
    '-o',
    join(outDir, '%(extractor)s-%(id)s.%(ext)s'),
    // ghi kết quả ra file (--print sẽ bật chế độ im lặng → mất dòng tiến độ của FFmpeg)
    '--print-to-file',
    'after_move:{"path":%(filepath)j,"title":%(title)j,"duration":%(duration)j}',
    resultFile,
    '--',
    url,
  ]
}

const hms = (m: RegExpExecArray): number => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])

/** Tiến độ 0..1 từ một dòng yt-dlp («[download]  42.3% …») hoặc FFmpeg («time=00:01:02.50» / `totalSec` giây cần tải) */
export function parseYtdlpProgress(line: string, totalSec = SAMPLE_MAX_SEC): number | null {
  const pct = /\[download\]\s+(\d+(?:\.\d+)?)%/.exec(line)
  if (pct) return Math.min(1, Number(pct[1]) / 100)
  const t = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line)
  if (t) return Math.min(1, hms(t) / Math.max(1, totalSec))
  return null
}

/** Bộ đọc tiến độ có nhớ: FFmpeg in «Duration: …» của nguồn trước → tổng = min(độ dài, 180 s) */
export function progressReader(): (line: string) => number | null {
  let total = SAMPLE_MAX_SEC
  return (line) => {
    const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line)
    if (d) {
      total = Math.min(SAMPLE_MAX_SEC, Math.max(1, hms(d)))
      return null
    }
    return parseYtdlpProgress(line, total)
  }
}

export type LinkErrorKind = 'extract' | 'login' | 'private' | 'size' | 'other'

/** Lỗi yt-dlp → loại lỗi + câu báo tiếng Việt */
export function classifyYtdlpError(out: string): { kind: LinkErrorKind; message: string } {
  const fallback = ' Tải video về máy rồi kéo thả vào ô clip mẫu.'
  if (/sign in to confirm|login required|log in|cookies/i.test(out)) return { kind: 'login', message: `Trang yêu cầu đăng nhập để xem video này.${fallback}` }
  if (/private video|video unavailable|this video is private|not available|has been removed/i.test(out)) return { kind: 'private', message: `Video riêng tư / đã xoá / không xem được ở khu vực này.${fallback}` }
  if (/max-filesize|larger than max|File is larger/i.test(out)) return { kind: 'size', message: `Video quá lớn (> ${MAX_LINK_MB} MB).${fallback}` }
  if (/unable to extract|unable to download (webpage|api)|nsig|signature|HTTP Error 4(03|29)|unsupported url|no video formats/i.test(out)) return { kind: 'extract', message: `Không đọc được video từ link (trang vừa đổi cách chạy).${fallback}` }
  const last = out.split('\n').filter((l) => /ERROR/i.test(l)).pop()?.replace(/^ERROR:\s*/i, '').slice(0, 160)
  return { kind: 'other', message: `${last ? `${last}.` : 'Không tải được video.'}${fallback}` }
}

/** Kết quả ghi bởi `--print-to-file after_move:{…}` */
export function parseYtdlpResult(stdout: string): { path: string; title: string; durationSec: number } | null {
  for (const line of stdout.split('\n').reverse()) {
    const l = line.trim()
    if (!l.startsWith('{"path"')) continue
    try {
      const j = JSON.parse(l) as { path?: string; title?: string; duration?: number | null }
      if (typeof j.path === 'string' && j.path) return { path: j.path, title: (j.title ?? '').trim() || 'Clip từ link', durationSec: Math.min(SAMPLE_MAX_SEC, Math.max(0, Number(j.duration) || 0)) }
    } catch {
      /* dòng khác */
    }
  }
  return null
}

export interface YtdlpDeps {
  /** thư mục công cụ của app (userData/tools) */
  root: string
  platform: NodeJS.Platform
  arch: string
  fetch(url: string, init: { signal: AbortSignal; headers: Record<string, string> }): Promise<Response>
  /** chạy lệnh (mảng tham số) → mã thoát + đầu ra; gọi onLine với từng dòng */
  run?(bin: string, args: string[], onLine: (line: string) => void, signal: AbortSignal): Promise<{ code: number | null; stdout: string; stderr: string }>
}

export type LinkProgress = (p: { stage: 'install' | 'update' | 'download'; progress: number; message: string }) => void

/** Chạy tiến trình, gom đầu ra, huỷ được, quá 10 phút thì dừng */
function runProc(bin: string, args: string[], onLine: (line: string) => void, signal: AbortSignal): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((res, rej) => {
    const child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const feed = (buf: Buffer, to: 'out' | 'err'): void => {
      const s = buf.toString('utf8')
      if (to === 'out') stdout = (stdout + s).slice(-200_000)
      else stderr = (stderr + s).slice(-200_000)
      for (const l of s.split(/\r|\n/)) if (l.trim()) onLine(l)
    }
    child.stdout.on('data', (b: Buffer) => feed(b, 'out'))
    child.stderr.on('data', (b: Buffer) => feed(b, 'err'))
    const kill = (): void => void child.kill()
    const timer = setTimeout(kill, 10 * 60_000)
    signal.addEventListener('abort', kill)
    child.on('error', (e) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', kill)
      rej(e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', kill)
      res({ code, stdout, stderr })
    })
  })
}

export const ytdlpInstalled = (d: Pick<YtdlpDeps, 'root' | 'platform'>): boolean => existsSync(ytdlpBin(d.root, d.platform))

/** Cài yt-dlp (bản ghim, kiểm sha256) — chỉ gọi khi người dùng đồng ý */
export async function installYtdlp(d: YtdlpDeps, progress: LinkProgress, signal: AbortSignal): Promise<string> {
  const bin = ytdlpBin(d.root, d.platform)
  if (existsSync(bin)) return bin
  const a = ytdlpAsset(d.platform, d.arch)
  if (!a) throw new Error('Máy này chưa hỗ trợ tải video từ link — tải video về máy rồi kéo thả vào.')
  await mkdir(join(d.root, 'yt-dlp'), { recursive: true })
  await downloadAsset(d, a, bin, (got, total) => progress({ stage: 'install', progress: total ? got / total : 0, message: `Cài công cụ tải video (${Math.round(got / 1048576)}/${Math.round(total / 1048576)} MB)…` }), signal)
  if (d.platform !== 'win32') await chmod(bin, 0o755)
  return bin
}

/**
 * Tải clip mẫu từ link (yt-dlp đã cài) → file mp4 trong `outDir`. Lỗi trích xuất → cập nhật yt-dlp + thử lại 1 lần.
 */
export async function fetchLinkClip(
  link: string,
  o: { deps: YtdlpDeps; outDir: string; ffmpeg: string; progress: LinkProgress; signal: AbortSignal },
): Promise<{ path: string; title: string; durationSec: number; url: string }> {
  const parsed = parseSampleLink(link)
  if (!parsed) throw new Error('Chỉ nhận link TikTok hoặc YouTube (vd https://www.tiktok.com/@kenh/video/…).')
  const bin = ytdlpBin(o.deps.root, o.deps.platform)
  if (!existsSync(bin)) throw new Error('Chưa cài công cụ tải video.')
  await mkdir(o.outDir, { recursive: true })
  const run = o.deps.run ?? runProc
  const attempt = async (): Promise<{ ok: true; r: NonNullable<ReturnType<typeof parseYtdlpResult>> } | { ok: false; err: ReturnType<typeof classifyYtdlpError> }> => {
    const site = parsed.site === 'tiktok' ? 'TikTok' : 'YouTube'
    o.progress({ stage: 'download', progress: 0, message: `Đang đọc video từ ${site}…` })
    const resultFile = join(o.outDir, `.ket-qua-${process.pid}-${Math.random().toString(36).slice(2)}.txt`)
    const read = progressReader()
    let last = -1
    try {
      const r = await run(bin, ytdlpArgs(parsed.url, o.outDir, o.ffmpeg, resultFile), (line) => {
        const p = read(line)
        if (p == null || Math.round(p * 100) === last) return
        last = Math.round(p * 100)
        o.progress({ stage: 'download', progress: p, message: `Đang tải video từ ${site}… ${last}%` })
      }, o.signal)
      if (o.signal.aborted) throw new Error('Đã huỷ')
      const got = r.code === 0 ? parseYtdlpResult(await readFile(resultFile, 'utf8').catch(() => '')) : null
      if (got && existsSync(got.path)) return { ok: true, r: got }
      return { ok: false, err: classifyYtdlpError(`${r.stderr}\n${r.stdout}`) }
    } finally {
      await rm(resultFile, { force: true }).catch(() => undefined)
    }
  }
  let a = await attempt()
  if (!a.ok && a.err.kind === 'extract') {
    o.progress({ stage: 'update', progress: 0, message: 'Đang cập nhật công cụ tải video…' })
    await run(bin, ['-U'], () => undefined, o.signal).catch(() => null)
    if (o.signal.aborted) throw new Error('Đã huỷ')
    a = await attempt()
  }
  if (!a.ok) throw new Error(a.err.message)
  return { ...a.r, url: parsed.url }
}
