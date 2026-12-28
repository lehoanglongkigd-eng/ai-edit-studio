/**
 * Định vị & chạy FFmpeg/ffprobe. Thứ tự ưu tiên:
 *   cấu hình người dùng → biến môi trường FFMPEG_PATH/FFPROBE_PATH → binary đóng gói kèm app
 *   (ffmpeg-static, @ffprobe-installer) → lệnh trong PATH hệ thống.
 * KHÔNG import 'electron' ở đây để dùng được cả trong unit test/CLI.
 */
import { execFile, spawn } from 'node:child_process'
import { chmodSync, existsSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, sep } from 'node:path'

export interface FfmpegBins {
  ffmpeg: string
  ffprobe: string
  /** Phiên bản chính của ffmpeg (6, 7, …) — quyết định cú pháp một số tuỳ chọn */
  major: number
  version: string
  probeVersion: string
}

const req: NodeRequire = typeof require === 'function' ? require : createRequire(join(process.cwd(), 'package.json'))

/** Binary nằm trong app.asar không chạy được → trỏ sang app.asar.unpacked */
const unpacked = (p: string): string => p.replace(`app.asar${sep}`, `app.asar.unpacked${sep}`)

function bundledFfmpeg(): string | null {
  try {
    const p = req('ffmpeg-static') as string | null
    return p ? unpacked(p) : null
  } catch {
    return null
  }
}

function bundledFfprobe(): string | null {
  try {
    const p = (req('@ffprobe-installer/ffprobe') as { path: string }).path
    return p ? unpacked(p) : null
  } catch {
    return null
  }
}

function execText(bin: string, args: string[], timeoutMs = 15000, stdoutOnly = false): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { stderr: String(stderr) }))
      else resolve(stdoutOnly ? String(stdout) : String(stdout) + String(stderr))
    })
  })
}

/**
 * Binary đóng gói kèm app mà mất quyền chạy (vd ffprobe 644 ở bản Apple Silicon 0.9.1 → «Không tìm thấy FFmpeg»):
 * tự thêm quyền chạy. Chỉ áp cho file của app, không đụng file người dùng tự chỉ.
 */
export function ensureExecutable(file: string): boolean {
  if (process.platform === 'win32') return false
  try {
    const mode = statSync(file).mode
    if ((mode & 0o111) === 0o111) return false
    chmodSync(file, mode | 0o755)
    return true
  } catch {
    return false
  }
}

async function firstWorking(cands: (string | null | undefined)[], bundled?: string | null): Promise<{ path: string; version: string } | null> {
  for (const c of cands) {
    if (!c) continue
    if (c.includes(sep) && !existsSync(c)) continue
    if (c === bundled) ensureExecutable(c)
    try {
      const out = await execText(c, ['-version'])
      return { path: c, version: out.split('\n')[0] ?? '' }
    } catch {
      // thử ứng viên tiếp theo
    }
  }
  return null
}

let cache: { key: string; bins: FfmpegBins } | null = null

export async function resolveFfmpeg(overrides: { ffmpegPath?: string; ffprobePath?: string } = {}): Promise<FfmpegBins> {
  const key = `${overrides.ffmpegPath ?? ''}|${overrides.ffprobePath ?? ''}`
  if (cache?.key === key) return cache.bins
  const bf = bundledFfmpeg()
  const bp = bundledFfprobe()
  const ff = await firstWorking([overrides.ffmpegPath, process.env.FFMPEG_PATH, bf, 'ffmpeg'], bf)
  const fp = await firstWorking([overrides.ffprobePath, process.env.FFPROBE_PATH, bp, 'ffprobe'], bp)
  if (!ff) throw new Error('Không tìm thấy FFmpeg. Hãy cài FFmpeg hoặc chỉ đường dẫn trong Cài đặt.')
  if (!fp) throw new Error('Không tìm thấy ffprobe. Hãy cài FFmpeg hoặc chỉ đường dẫn trong Cài đặt.')
  const m = /version\s+n?(\d+)/i.exec(ff.version)
  const bins: FfmpegBins = { ffmpeg: ff.path, ffprobe: fp.path, major: m ? Number(m[1]) : 6, version: ff.version, probeVersion: fp.version }
  cache = { key, bins }
  return bins
}

/** Tuỳ chọn nạp filter graph từ file (tránh giới hạn độ dài dòng lệnh trên Windows) */
export function filterScriptArgs(bins: FfmpegBins, scriptPath: string): string[] {
  return bins.major >= 7 ? ['-/filter_complex', scriptPath] : ['-filter_complex_script', scriptPath]
}

export interface RunOptions {
  /** Nhận tiến độ: thời điểm đã xử lý (µs) */
  onProgress?: (outTimeUs: number) => void
  signal?: AbortSignal
  cwd?: string
}

export class CancelledError extends Error {
  constructor() {
    super('Đã huỷ')
    this.name = 'CancelledError'
  }
}

/** ghi lại lệnh ffmpeg lỗi (đặt từ main → nsv-edit.log) — ffmpeg.ts không import electron */
type FailHook = (info: { args: string[]; code: number | null; stderr: string }) => void
let failHook: FailHook | null = null
export function setFfmpegFailHook(fn: FailHook | null): void {
  failHook = fn
}

/**
 * Lý do dễ hiểu khi ffmpeg thoát lỗi mà không in gì ra stderr (VD mã 222 = ERANGE: bộ mã hoá phần cứng VideoToolbox từ chối
 * thông số, hay gặp khi chạy bản Intel trên máy Apple Silicon) — để thông báo không chỉ còn «FFmpeg lỗi (mã 222):».
 */
export function ffmpegExitHint(code: number | null): string {
  if (code === null) return 'ffmpeg bị hệ điều hành dừng giữa chừng (thiếu bộ nhớ hoặc bị tắt)'
  const err = code > 128 ? 256 - code : 0
  if (err === 34) return 'ffmpeg báo lỗi ERANGE (thường do bộ mã hoá phần cứng VideoToolbox từ chối thông số) — xuất lại bằng mã hoá phần mềm sẽ được'
  if (err === 12) return 'ffmpeg hết bộ nhớ — đóng bớt ứng dụng rồi thử lại'
  if (err === 28) return 'ổ đĩa đầy — dọn bớt dung lượng rồi thử lại'
  if (err === 2) return 'ffmpeg không thấy file đầu vào (file bị dời / xoá?)'
  if (err === 13) return 'ffmpeg không có quyền đọc / ghi thư mục này'
  return 'ffmpeg không ghi lý do'
}

const failMessage = (code: number | null, text: string, lines = 15): string => {
  const t = text.trim()
  return t ? `FFmpeg lỗi (mã ${code}):\n${t.split('\n').slice(-lines).join('\n')}` : `FFmpeg lỗi (mã ${code}): ${ffmpegExitHint(code)}`
}

/** Chạy ffmpeg với tiến độ qua -progress */
export function runFfmpeg(bins: FfmpegBins, args: string[], opts: RunOptions = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new CancelledError())
    const full = ['-hide_banner', '-nostdin', '-y', '-progress', 'pipe:1', '-nostats', '-loglevel', 'error', ...args]
    const child = spawn(bins.ffmpeg, full, { cwd: opts.cwd, windowsHide: true })
    let tail = ''
    let buf = ''
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString()
      const lines = buf.split('\n')
      buf = lines.pop() ?? ''
      for (const line of lines) {
        if (line.startsWith('out_time_us=') || line.startsWith('out_time_ms=')) {
          const v = Number(line.split('=')[1])
          if (Number.isFinite(v) && v >= 0) opts.onProgress?.(v)
        }
      }
    })
    child.stderr.on('data', (d: Buffer) => {
      tail = (tail + d.toString()).slice(-6000)
    })
    const onAbort = (): void => {
      child.kill('SIGKILL')
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', (e) => reject(e))
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort)
      if (opts.signal?.aborted) return reject(new CancelledError())
      if (code === 0) return resolve()
      failHook?.({ args: full, code, stderr: tail })
      reject(new Error(failMessage(code, tail)))
    })
  })
}

/** Chạy ffmpeg và lấy toàn bộ stderr (dùng cho silencedetect/showinfo) */
export function runFfmpegCapture(bins: FfmpegBins, args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bins.ffmpeg, ['-hide_banner', '-nostdin', '-y', ...args], { windowsHide: true })
    const chunks: Buffer[] = []
    child.stderr.on('data', (d: Buffer) => chunks.push(d))
    child.stdout.resume()
    const onAbort = (): void => {
      child.kill('SIGKILL')
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', reject)
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      const text = Buffer.concat(chunks).toString()
      if (signal?.aborted) reject(new CancelledError())
      else if (code === 0) resolve(text)
      else {
        failHook?.({ args, code, stderr: text.slice(-3000) })
        reject(new Error(failMessage(code, text.slice(-1500), 40).replace(/^(FFmpeg lỗi \(mã [^)]*\)):\n/, '$1: ')))
      }
    })
  })
}

export function runFfprobeJson(bins: FfmpegBins, args: string[]): Promise<unknown> {
  // chỉ đọc stdout: file hơi hỏng (quay điện thoại, livestream) làm ffprobe in dòng lỗi ra stderr → lẫn vào JSON thì không đọc được
  return execText(bins.ffprobe, ['-v', 'error', '-print_format', 'json', ...args], 30000, true).then((out) => {
    const start = out.indexOf('{')
    return JSON.parse(start >= 0 ? out.slice(start) : out) as unknown
  })
}

/** Lấy mẫu âm thanh PCM 16-bit mono (dùng cho waveform) */
/** `part` = chỉ giải mã một khúc (giây trong file), dùng cho bản ghi dài cả tiếng */
export function decodePcmMono(bins: FfmpegBins, src: string, sampleRate: number, part?: { from: number; sec: number; signal?: AbortSignal }): Promise<Int16Array> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      bins.ffmpeg,
      ['-hide_banner', '-nostdin', '-loglevel', 'error', ...(part ? ['-ss', part.from.toFixed(3), '-t', part.sec.toFixed(3)] : []), '-i', src, '-vn', '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', 'pipe:1'],
      { windowsHide: true },
    )
    const chunks: Buffer[] = []
    let err = ''
    const stop = (): void => void child.kill('SIGKILL')
    part?.signal?.addEventListener('abort', stop, { once: true })
    child.stdout.on('data', (d: Buffer) => chunks.push(d))
    child.stderr.on('data', (d: Buffer) => {
      err += d.toString()
    })
    child.on('error', reject)
    child.on('close', (code) => {
      part?.signal?.removeEventListener('abort', stop)
      if (code !== 0) return reject(new Error(err.slice(-800)))
      const b = Buffer.concat(chunks)
      resolve(new Int16Array(b.buffer, b.byteOffset, Math.floor(b.byteLength / 2)))
    })
  })
}
