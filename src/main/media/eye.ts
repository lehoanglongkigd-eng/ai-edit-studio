/**
 * "MẮT THẦN" — đọc hiểu media nguồn:
 *  - Hình (macOS): công cụ native aies-vision (Apple Vision, offline) → mặt người, dáng người, chữ trên hình,
 *    nhãn nội dung, vùng chủ thể.
 *  - Tiếng (mọi máy): tỉ lệ có tiếng nói.  Điểm cắt cảnh: từ phân tích video sẵn có.
 *  Kết quả gộp lại (summarizeEye) → biết clip nào là người nói, video đã dựng, ảnh sản phẩm…
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { summarizeEye, eyeTimes, type EyeNativeResult } from '@shared/eye'
import type { AssetEye } from '@shared/schema/project'

export interface EyeItem {
  id: string
  path: string
  kind: 'video' | 'image'
  times?: number[]
}

/** Chạy công cụ native cho một loạt media; trả về theo id. Lần đầu trên máy có thể mất ~1 phút (macOS nạp model). */
export function runVisionNative(bin: string, items: EyeItem[], opts: { ocr?: 'fast' | 'accurate' | 'off'; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<Map<string, EyeNativeResult>> {
  return new Promise((resolve, reject) => {
    const out = new Map<string, EyeNativeResult>()
    if (!items.length) return resolve(out)
    const child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let buf = ''
    let err = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs ?? 90_000 + items.length * 8_000)
    const onAbort = (): void => {
      child.kill('SIGKILL')
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString('utf8')
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        if (!line) continue
        try {
          const r = JSON.parse(line) as EyeNativeResult & { id: string }
          out.set(r.id, r)
        } catch {
          // dòng hỏng → bỏ
        }
      }
    })
    child.stderr.on('data', (d: Buffer) => (err += d.toString()))
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      if (opts.signal?.aborted) return reject(new Error('Đã huỷ'))
      if (code !== 0 && !out.size) return reject(new Error(`Mắt Thần lỗi (${code}): ${err.slice(-300)}`))
      resolve(out)
    })
    child.stdin.end(JSON.stringify({ items, ocr: opts.ocr ?? 'fast', maxSize: 640 }))
  })
}

export interface EyeServices {
  /** đường dẫn công cụ native (null = máy không có → chỉ dùng tiếng nói/điểm cắt) */
  nativeBin: string | null
  speech?: (path: string) => Promise<{ hasAudio: boolean; speechRatio: number; durationSec: number }>
  cuts?: (path: string) => Promise<number[]>
}

/** Đọc hiểu một media (không cache — nơi gọi tự cache theo đường dẫn + thời điểm sửa file) */
export async function lookAt(svc: EyeServices, path: string, kind: 'video' | 'image', durationSec: number | undefined, signal?: AbortSignal): Promise<AssetEye> {
  let native: EyeNativeResult | null = null
  if (svc.nativeBin && existsSync(svc.nativeBin)) {
    try {
      const times = kind === 'video' ? eyeTimes(durationSec ?? 0) : undefined
      native = (await runVisionNative(svc.nativeBin, [{ id: 'x', path, kind, times }], { signal })).get('x') ?? null
    } catch {
      native = null
    }
  }
  let speech: { hasAudio: boolean; speechRatio: number; durationSec: number } | undefined
  let cuts: number[] | undefined
  if (kind === 'video') {
    ;[speech, cuts] = await Promise.all([svc.speech?.(path).catch(() => undefined), svc.cuts?.(path).catch(() => undefined)])
  }
  return summarizeEye({
    kind,
    native,
    durationSec: durationSec ?? speech?.durationSec,
    hasAudio: speech?.hasAudio,
    speechRatio: speech?.speechRatio,
    cuts,
  })
}
