/**
 * TẠO THUMBNAIL KHI XUẤT (0.9) — «AI vẽ từ khung hình»:
 *  1. lấy ~8 khung ứng viên từ MP4 vừa xuất (ưu tiên đoạn hook);
 *  2. Claude (model nhẹ, có xem ảnh) chọn khung hợp ghi chú + viết câu lệnh vẽ tiếng Anh — không có Claude → khung đầu đoạn hook;
 *  3. OpenAI gpt-image-2 /images/edits vẽ lại từ khung đó theo ghi chú, KHÔNG chèn chữ (AI hay viết sai dấu tiếng Việt) —
 *     không có khoá ảnh / lỗi → dùng nguyên khung hình (miễn phí);
 *  4. dán tít do app vẽ sẵn (ảnh PNG của bộ vẽ chữ) → `<video>_thumb.jpg`, đúng kích thước khung video.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import type { TextOverlay } from '@shared/ipc'
import { claudeClient, type UsageMeter } from '../brain/claude/client'
import { costUsd } from '../brain/claude/pricing'
import { openAiImageEdit } from '../ai/providers/footage'
import { runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'

export const THUMB_CLAUDE_MODEL = 'claude-haiku-5-5'

export interface ThumbInput {
  video: string
  out: string
  /** khung video (px) — thumbnail cùng kích thước */
  width: number
  height: number
  durationSec: number
  /** ghi chú kiểu ảnh (vd «mặt người ngạc nhiên, nền đỏ, chữ to giật tít») */
  note: string
  /** tít đã vẽ bằng bộ vẽ chữ của app (toạ độ theo khung video) */
  overlays?: TextOverlay[]
  /** độ dài đoạn hook (giây) — ưu tiên khung trong đoạn này */
  hookSec?: number
}

export interface ThumbDeps {
  bins: FfmpegBins
  tmpDir: string
  claude?: { apiKey: string; model?: string } | null
  image?: { cfg: { baseUrl: string; model: string }; apiKey: string | null } | null
  meter?: UsageMeter
  signal?: AbortSignal
  say?(message: string): void
}

export interface ThumbResult {
  path: string
  /** giây của khung hình đã chọn */
  frameSec: number
  /** AI đã vẽ lại ảnh */
  redrawn: boolean
  /** đã dán tít */
  titled: boolean
  by: 'claude' | 'auto'
  warnings: string[]
  /** (0.9) tiền Claude chọn khung (USD) */
  claudeUsd?: number
  /** (0.9) tiền ảnh AI vẽ lại (USD, theo bảng giá model) — không biết giá thì chỉ có imageTokens */
  imageUsd?: number
  imageTokens?: number
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const r2 = (v: number): number => Math.round(v * 100) / 100

/** Giây các khung ứng viên (hàm thuần): ~1/3 trong đoạn hook, còn lại rải đều; bỏ 0,4 s đầu / cuối */
export function thumbTimes(durationSec: number, n = 8, hookSec?: number): number[] {
  const d = Math.max(0.5, durationSec)
  const lo = Math.min(0.4, d / 4)
  const hi = Math.max(lo, d - Math.min(0.4, d / 4))
  const hook = hookSec && hookSec > lo + 0.3 ? Math.min(hookSec, hi) : 0
  const nh = hook ? Math.min(3, Math.max(1, Math.round(n / 3))) : 0
  const out: number[] = []
  for (let i = 0; i < nh; i++) out.push(lo + ((i + 0.5) / nh) * (hook - lo))
  const a = hook || lo
  for (let i = 0; i < n - nh; i++) out.push(a + ((i + 0.5) / (n - nh)) * (hi - a))
  return [...new Set(out.map((t) => r2(clamp(t, lo, hi))))].sort((x, y) => x - y)
}

/** Kích thước gửi gpt-image (mỗi cạnh chia hết cho 16) theo hướng khung (hàm thuần) */
export function thumbImageSize(width: number, height: number): string {
  return height > width ? '1152x2048' : width > height ? '2048x1152' : '1536x1536'
}

/** Câu lệnh vẽ lại (hàm thuần): giữ chủ thể, theo ghi chú, KHÔNG chữ */
export function thumbPrompt(note: string, promptEn?: string): string {
  const base = promptEn?.trim() || `Turn this video frame into an eye-catching social media thumbnail. Style notes from the creator (Vietnamese): «${note.trim() || 'nổi bật, tương phản cao'}».`
  return `${base} Keep the main subject recognizable and well lit, bold contrast and saturated colors, clean background, leave the lower third calm for a headline. Absolutely no text, no letters, no numbers, no captions, no logos, no watermarks.`
}

/** Kích thước file thumbnail (hàm thuần): ngang → 1280 rộng (chuẩn YouTube, < 2 MB); dọc / vuông → giữ khung video */
export function thumbOutSize(width: number, height: number): { width: number; height: number } {
  if (width <= height || width <= 1280) return { width, height }
  return { width: 1280, height: Math.round((1280 * height) / width / 2) * 2 }
}

/** Bộ lọc FFmpeg (hàm thuần): ảnh nền phủ kín khung W×H, dán lần lượt các ảnh tít, rồi thu về cỡ file ra → nhãn [out] */
export function thumbFilter(width: number, height: number, overlays: { x: number; y: number }[], out = thumbOutSize(width, height)): string {
  const parts = [`[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1[b0]`]
  overlays.forEach((o, i) => parts.push(`[b${i}][${i + 1}:v]overlay=${Math.round(o.x)}:${Math.round(o.y)}[b${i + 1}]`))
  parts.push(`[b${overlays.length}]${out.width === width && out.height === height ? 'null' : `scale=${out.width}:${out.height}:flags=lanczos`}[out]`)
  return parts.join(';')
}

const PickSchema = z.object({
  frame: z.number().int().describe('Số thứ tự khung (bắt đầu từ 1) hợp ghi chú nhất: chủ thể rõ, biểu cảm mạnh, không mờ nhoè'),
  promptEn: z.string().describe('Câu lệnh TIẾNG ANH để AI vẽ lại khung đó thành thumbnail theo ghi chú (chủ thể, biểu cảm, nền, màu, ánh sáng). Không yêu cầu chữ.'),
  why: z.string(),
})

async function grab(bins: FfmpegBins, video: string, t: number, out: string, vf: string, signal?: AbortSignal): Promise<boolean> {
  await runFfmpegCapture(bins, ['-loglevel', 'error', '-y', '-ss', t.toFixed(2), '-i', video, '-frames:v', '1', '-vf', vf, '-q:v', '3', out], signal).catch((e) => {
    if (signal?.aborted) throw e
  })
  return Boolean(await readFile(out).catch(() => null))
}

export async function makePlatformThumbnail(i: ThumbInput, d: ThumbDeps): Promise<ThumbResult> {
  const warnings: string[] = []
  const dir = join(d.tmpDir, `thumb-${Date.now().toString(36)}`)
  await mkdir(dir, { recursive: true })
  try {
    // 1. khung ứng viên (ảnh nhỏ cho Claude)
    d.say?.('Đang chọn khung hình cho thumbnail…')
    const times = thumbTimes(i.durationSec, 8, i.hookSec)
    const cands: { t: number; small: string }[] = []
    for (const [k, t] of times.entries()) {
      const small = join(dir, `c${k}.jpg`)
      if (await grab(d.bins, i.video, t, small, 'scale=512:512:force_original_aspect_ratio=decrease', d.signal)) cands.push({ t, small })
    }
    if (!cands.length) throw new Error('Không lấy được khung hình nào từ video vừa xuất.')
    // 2. chọn khung (Claude xem ảnh) — mặc định khung đầu đoạn hook
    let pick = cands[0]
    let promptEn: string | undefined
    let by: ThumbResult['by'] = 'auto'
    let claudeUsd = 0
    let imageCost: { usd?: number; tokens?: number } = {}
    if (d.claude && cands.length > 1) {
      try {
        const content: Anthropic.ContentBlockParam[] = []
        for (const [k, c] of cands.entries()) {
          content.push({ type: 'text', text: `Khung ${k + 1} — giây ${c.t.toFixed(1)}` })
          content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: (await readFile(c.small)).toString('base64') } })
        }
        content.push({ type: 'text', text: `Đây là các khung hình của một video ngắn. Chọn MỘT khung làm thumbnail cho nền tảng (TikTok / Reels / YouTube) theo ghi chú của người dùng: «${i.note.trim() || 'nổi bật, bắt mắt'}». Ảnh sẽ được AI vẽ lại theo ghi chú rồi app tự dán tít ở nửa dưới — viết promptEn mô tả ảnh cần vẽ (KHÔNG chữ).` })
        const model = d.claude.model || THUMB_CLAUDE_MODEL
        const msg = await claudeClient(d.claude.apiKey).messages.parse(
          { model, max_tokens: 1500, output_config: { format: zodOutputFormat(PickSchema) }, messages: [{ role: 'user', content }] },
          { signal: d.signal },
        )
        claudeUsd += d.meter ? d.meter.add(msg.model, msg.usage) : costUsd(msg.model, msg.usage)
        const r = msg.parsed_output
        if (r) {
          pick = cands[clamp(Math.round(r.frame), 1, cands.length) - 1]
          promptEn = r.promptEn
          by = 'claude'
        }
      } catch (e) {
        if (d.signal?.aborted) throw e
        warnings.push(`Claude chọn khung lỗi (${(e as Error).message.split('\n')[0].slice(0, 100)}) → dùng khung đầu đoạn hook.`)
      }
    }
    // khung gốc đủ nét
    const frame = join(dir, 'frame.png')
    if (!(await grab(d.bins, i.video, pick.t, frame, `scale=${i.width}:${i.height}:force_original_aspect_ratio=increase,crop=${i.width}:${i.height}`, d.signal)))
      throw new Error('Không lấy được khung hình đã chọn.')
    // 3. AI vẽ lại (không chữ)
    let base = frame
    let redrawn = false
    if (d.image) {
      d.say?.('AI đang vẽ lại thumbnail theo ghi chú…')
      try {
        const r = await openAiImageEdit(d.image.cfg, d.image.apiKey, { images: [frame], prompt: thumbPrompt(i.note, promptEn), size: thumbImageSize(i.width, i.height), quality: 'medium', out: join(dir, 'ai.png'), signal: d.signal })
        base = r.path
        redrawn = true
        imageCost = { ...(r.usd != null ? { usd: r.usd } : {}), ...(r.tokens ? { tokens: r.tokens } : {}) }
      } catch (e) {
        if (d.signal?.aborted) throw e
        warnings.push(`AI vẽ ảnh lỗi (${(e as Error).message.split('\n')[0].slice(0, 120)}) → dùng nguyên khung hình.`)
      }
    } else warnings.push('Chưa bật ảnh AI (OpenAI) → thumbnail là khung hình gốc + tít.')
    // 4. dán tít của app
    const ovs = (i.overlays ?? []).filter((o) => o.pngBase64)
    const pngs: string[] = []
    for (const [k, o] of ovs.entries()) {
      const f = join(dir, `t${k}.png`)
      await writeFile(f, Buffer.from(o.pngBase64, 'base64'))
      pngs.push(f)
    }
    await mkdir(dirname(i.out), { recursive: true })
    await runFfmpegCapture(
      d.bins,
      ['-loglevel', 'error', '-y', '-i', base, ...pngs.flatMap((p) => ['-i', p]), '-filter_complex', thumbFilter(i.width, i.height, ovs), '-map', '[out]', '-frames:v', '1', '-q:v', '2', i.out],
      d.signal,
    )
    return {
      path: i.out,
      frameSec: pick.t,
      redrawn,
      titled: ovs.length > 0,
      by,
      warnings,
      ...(claudeUsd ? { claudeUsd: Math.round(claudeUsd * 10000) / 10000 } : {}),
      ...(imageCost.usd != null ? { imageUsd: imageCost.usd } : {}),
      ...(imageCost.tokens ? { imageTokens: imageCost.tokens } : {}),
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Nguồn ảnh AI cho thumbnail (hàm thuần): OpenAI-compatible đã cấu hình; api.openai.com mà chưa có khoá → không dùng */
export function thumbImageCfg(img: { type: 'none' } | { type: 'openai-compatible'; baseUrl: string; model: string }, key: string | null): ThumbDeps['image'] {
  if (img.type !== 'openai-compatible') return null
  if (!key && /api\.openai\.com/.test(img.baseUrl)) return null
  return { cfg: { baseUrl: img.baseUrl, model: img.model }, apiKey: key }
}
