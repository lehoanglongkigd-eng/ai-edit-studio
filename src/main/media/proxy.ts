/**
 * Tạo proxy xem trước (hàng đợi chạy nền, cache theo đường dẫn + dung lượng + thời điểm sửa file).
 * Proxy: cạnh ngắn 540px, H.264 khung khoá mỗi 12 khung (tua mượt), giữ nguyên thời gian & âm thanh.
 * Xuất video KHÔNG dùng proxy — luôn đọc file gốc.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { renameRetry } from '../fs-retry'
import { join } from 'node:path'
import { proxySize } from '@shared/proxy'
import { runFfmpeg, type FfmpegBins } from './ffmpeg'
import { sdrFilterFor } from './hdr'

export const PROXY_VERSION = 1

export async function proxyPathFor(dir: string, src: string, hdr = false): Promise<string> {
  const st = await stat(src)
  // (0.9.4) proxy của video HDR được chuyển về SDR → khoá khác proxy cũ (đọc thẳng HDR, màu nhạt) để tạo lại
  const key = createHash('sha1').update(`${src}|${st.size}|${st.mtimeMs}|v${PROXY_VERSION}${hdr ? '|sdr' : ''}`).digest('hex').slice(0, 24)
  return join(dir, `${key}.mp4`)
}

/**
 * Tham số ffmpeg tạo một proxy (`width`×`height` = kích thước hiển thị của nguồn).
 * Đo trên 4K H.264: giải mã + libx264 phần mềm nhanh hơn VideoToolbox (phải chép khung 4K từ GPU về) → dùng phần mềm.
 */
export function proxyArgs(src: string, out: string, width: number, height: number, sdr: string | null = null): string[] {
  const s = proxySize(width, height)
  return [
    '-i',
    src,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-vf',
    `scale=${s.width}:${s.height}:flags=bilinear${sdr ? `,${sdr}` : ''},format=yuv420p`,
    '-fps_mode',
    'passthrough',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '26',
    '-tune',
    'fastdecode',
    '-g',
    '12',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    '-f',
    'mp4',
    out,
  ]
}

export interface ProxyRequest {
  path: string
  width: number
  height: number
}

/** Hàng đợi tạo proxy: tối đa `concurrency` file cùng lúc, mỗi file chỉ làm một lần */
export class ProxyQueue {
  private queue: ProxyRequest[] = []
  private running = 0
  private pending = new Set<string>()
  private failed = new Set<string>()
  private readonly ctrl = new AbortController()
  private cleaned = false

  constructor(
    private readonly dir: string,
    private readonly bins: () => Promise<FfmpegBins>,
    private readonly onEvent: (e: { path: string; proxy: string | null; queued: number; error?: string }) => void,
    private readonly concurrency = 2,
  ) {}

  /** Trả về proxy đã có (đường dẫn → proxy); file chưa có thì xếp hàng tạo */
  async request(items: ProxyRequest[]): Promise<Record<string, string | null>> {
    await mkdir(this.dir, { recursive: true })
    if (!this.cleaned) {
      // file dở dang từ lần thoát app giữa chừng
      this.cleaned = true
      for (const f of await readdir(this.dir).catch(() => [] as string[])) if (f.endsWith('.part.mp4')) await rm(join(this.dir, f), { force: true }).catch(() => undefined)
    }
    const out: Record<string, string | null> = {}
    const b = await this.bins().catch(() => null)
    for (const it of items) {
      try {
        const p = await proxyPathFor(this.dir, it.path, Boolean(b && (await sdrFilterFor(b, it.path))))
        if (existsSync(p)) {
          out[it.path] = p
          continue
        }
      } catch {
        out[it.path] = null
        continue
      }
      out[it.path] = null
      if (!this.pending.has(it.path) && !this.failed.has(it.path)) {
        this.pending.add(it.path)
        this.queue.push(it)
      }
    }
    this.pump()
    return out
  }

  get queued(): number {
    return this.pending.size
  }

  /** Dừng hết (khi thoát app) — không để ffmpeg chạy mồ côi */
  stop(): void {
    this.queue = []
    this.ctrl.abort()
  }

  private pump(): void {
    while (this.running < this.concurrency && this.queue.length && !this.ctrl.signal.aborted) {
      const it = this.queue.shift()!
      this.running++
      void this.make(it).finally(() => {
        this.running--
        this.pending.delete(it.path)
        this.pump()
      })
    }
  }

  private async make(it: ProxyRequest): Promise<void> {
    let part = ''
    try {
      // file gốc bị dời / xoá trước lượt của nó → stat lỗi: báo lỗi như mọi lỗi khác (không thành Promise lỗi chưa bắt)
      const b = await this.bins()
      const sdr = await sdrFilterFor(b, it.path)
      const out = await proxyPathFor(this.dir, it.path, Boolean(sdr))
      part = out.replace(/\.mp4$/, '.part.mp4')
      await runFfmpeg(b, proxyArgs(it.path, part, it.width, it.height, sdr), { signal: this.ctrl.signal })
      await renameRetry(part, out)
      this.onEvent({ path: it.path, proxy: out, queued: this.pending.size - 1 })
    } catch (e) {
      if (part) await rm(part, { force: true }).catch(() => undefined)
      if (this.ctrl.signal.aborted) return
      this.failed.add(it.path)
      this.onEvent({ path: it.path, proxy: null, queued: this.pending.size - 1, error: e instanceof Error ? e.message : String(e) })
    }
  }
}
