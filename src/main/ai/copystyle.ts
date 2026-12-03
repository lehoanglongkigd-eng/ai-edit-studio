/**
 * COPY STYLE TỪ VIDEO MẪU: bỏ một video mẫu vào → app đo nhịp cắt + tông màu, chụp khung hình và
 * (nếu đã kết nối Claude) cho Claude xem để rút ra kiểu phụ đề, tiêu đề, sticker, chuyển cảnh, màu,
 * hiệu ứng phủ và quy tắc dựng → tạo một KIỂU EDIT mới để lần dựng AI sau edit y như mẫu.
 */
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { COLOR_LOOKS } from '@shared/color'
import { FONT_CATALOG, fontCssById, fontLabel } from '@shared/fonts'
import { newId } from '@shared/ids'
import { EffectTypeSchema, TextAnimationTypeSchema, TransitionTypeSchema, type TransitionType } from '@shared/schema/project'
import type { EditingStyle } from '@shared/schema/style'
import { statsFromCutTimes, type ObservedStats } from '@shared/styles/learn'
import { TRANSITION_LABEL } from '@shared/timeline/transitions'
import type { FfmpegBins } from '../media/ffmpeg'
import { runFfmpegCapture } from '../media/ffmpeg'
import { detectSceneCuts, probeMedia } from '../media/probe'
import { claudeClient } from '../brain/claude/client'
import { DEFAULT_CLAUDE_MODEL } from './providers/llm'

/** Thống kê màu trung bình của các khung hình mẫu (0..1) */
export interface FrameColorStats {
  luma: number
  contrast: number
  saturation: number
  /** R − B trung bình: > 0 ấm, < 0 lạnh */
  warmth: number
}

/** Tính thống kê màu từ ảnh RGB24 thô */
export function colorStatsFromRgb(buf: Uint8Array): FrameColorStats {
  const n = Math.floor(buf.length / 3)
  if (!n) return { luma: 0.5, contrast: 0.2, saturation: 0.3, warmth: 0 }
  let sl = 0
  let sl2 = 0
  let ss = 0
  let sw = 0
  for (let i = 0; i < n; i++) {
    const r = buf[i * 3] / 255
    const g = buf[i * 3 + 1] / 255
    const b = buf[i * 3 + 2] / 255
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const mx = Math.max(r, g, b)
    const mn = Math.min(r, g, b)
    sl += l
    sl2 += l * l
    ss += mx > 0 ? (mx - mn) / mx : 0
    sw += r - b
  }
  const luma = sl / n
  return { luma, contrast: Math.sqrt(Math.max(0, sl2 / n - luma * luma)), saturation: ss / n, warmth: sw / n }
}

/** Đoán bộ lọc màu gần nhất từ thống kê màu (khi không có Claude) */
export function guessLook(c: FrameColorStats): string {
  if (c.saturation < 0.07) return 'bw'
  if (c.contrast > 0.3 && c.saturation > 0.35) return 'punch'
  if (c.warmth > 0.12) return c.saturation > 0.45 ? 'food' : 'warm'
  if (c.warmth < -0.08) return 'cool'
  if (c.saturation < 0.2 && c.contrast < 0.18) return c.warmth > 0.04 ? 'vintage' : 'soft'
  if (c.luma > 0.58 && c.saturation < 0.3) return 'product'
  if (c.luma > 0.52 && c.saturation > 0.35) return 'bright'
  if (c.luma < 0.36 && c.contrast > 0.2) return 'cinema'
  return 'none'
}

const HEX = z.string().describe('Mã màu dạng #RRGGBB')
const FONT_IDS = FONT_CATALOG.map((f) => f.id) as [string, ...string[]]
const LOOK_IDS = COLOR_LOOKS.map((l) => l.id) as [string, ...string[]]

const TextLookSchema = z.object({
  present: z.boolean().describe('Video mẫu có dùng loại chữ này không'),
  position: z.enum(['top', 'middle', 'bottom']),
  fontId: z.enum(FONT_IDS).describe('Phông có sẵn trong app giống nhất với phông trong video'),
  color: HEX.describe('Màu chữ'),
  strokeColor: HEX.optional().describe('Màu viền chữ (nếu có viền)'),
  strokeWidth: z.number().describe('Độ dày viền chữ px trên khung 1080 (0 = không viền, thường 4–10)'),
  boxColor: HEX.optional().describe('Màu khối nền sau chữ (nếu chữ nằm trên khối màu)'),
  uppercase: z.boolean(),
  size: z.enum(['small', 'medium', 'large', 'huge']).describe('Cỡ chữ so với khung hình'),
  wordHighlight: z.boolean().describe('Tô màu từng từ đang đọc (kiểu karaoke/TikTok)'),
  highlightColor: HEX.optional(),
  animation: TextAnimationTypeSchema,
})

export const CopyStyleSchema = z.object({
  summary: z.string().describe('Mô tả ngắn (1 câu, tiếng Việt) phong cách dựng của video mẫu'),
  subtitles: TextLookSchema.describe('Phụ đề lời thoại/lời đọc'),
  titles: TextLookSchema.describe('Chữ tiêu đề lớn / chữ nhấn trên màn hình (không phải phụ đề)'),
  stickers: z.enum(['none', 'few', 'many']).describe('Mức dùng sticker/emoji/icon/mũi tên trang trí'),
  stickerNotes: z.string().describe('Kiểu sticker hay dùng (vd: emoji lửa, mũi tên đỏ, nhãn SALE) — rỗng nếu không có'),
  transitions: z.array(TransitionTypeSchema).describe('Các kiểu chuyển cảnh thấy trong video, kiểu dùng nhiều nhất đứng đầu; chỉ cắt thẳng → ["none"]'),
  colorLook: z.enum(LOOK_IDS).describe('Bộ lọc màu trong app gần nhất với tông màu video'),
  overlays: z.array(z.object({ effect: EffectTypeSchema, intensity: z.number().describe('0..1') })).describe('Hiệu ứng phủ cả video (hạt phim, viền đen điện ảnh, tối góc…); rỗng nếu không có'),
  zoomMotion: z.boolean().describe('Có zoom chậm / đẩy zoom (punch-in) vào hình không'),
  music: z.enum(['none', 'background', 'beat-driven']).describe('Nhạc nền: không có / nhạc nền nhẹ / cắt theo nhịp nhạc'),
  energy: z.enum(['calm', 'medium', 'fast']),
  rules: z.array(z.string()).describe('5–10 quy tắc dựng cụ thể (tiếng Việt) để AI dựng video mới y phong cách này'),
})
export type CopyStyleAnalysis = z.infer<typeof CopyStyleSchema>

const FONT_PX = { small: 44, medium: 56, large: 72, huge: 92 } as const
const HEX_RE = /^#[0-9a-fA-F]{6}$/
const hex = (v: string | undefined, d: string): string => (v && HEX_RE.test(v) ? v.toUpperCase() : d)
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const round2 = (v: number): number => Math.round(v * 100) / 100

/** Ghép kết quả phân tích vào kiểu edit gốc → kiểu edit mới (hàm thuần, dễ kiểm thử) */
export function buildCopiedStyle(
  base: EditingStyle,
  input: { name: string; ref: string; stats: ObservedStats; color: FrameColorStats | null; ai: CopyStyleAnalysis | null; durationSec: number },
): { style: EditingStyle; changes: string[] } {
  const s = JSON.parse(JSON.stringify(base)) as EditingStyle
  const { stats, ai, color } = input
  const changes: string[] = []
  const now = new Date().toISOString()
  s.id = newId('style')
  s.name = `Copy: ${input.name}`.slice(0, 60)
  s.builtIn = false
  s.version = 1
  s.updatedAt = now
  s.description = ai?.summary?.trim() || `Chép nhịp dựng${color ? ' và tông màu' : ''} từ video mẫu ${input.name}`

  // ── Nhịp cắt: lấy thẳng theo video mẫu (không trộn dần như "học") ──
  const med = stats.medianShotSec ?? stats.avgShotSec
  if (med) {
    const P = s.pacing
    P.avgShotSec = round2(clamp(med, 0.4, 15))
    P.minShotSec = round2(clamp(stats.minShotSec ?? P.avgShotSec * 0.5, 0.3, P.avgShotSec))
    P.maxShotSec = round2(Math.max(P.avgShotSec * 1.4, clamp(stats.maxShotSec ?? P.avgShotSec * 2, P.avgShotSec, 25)))
    P.cutOn = P.avgShotSec < 1.6 ? 'phrase' : 'sentence'
    changes.push(`Nhịp cắt ${P.avgShotSec}s/shot (${stats.shotCount ?? '?'} shot trong ${Math.round(input.durationSec)}s)`)
  }

  // ── Màu ──
  const look = ai?.colorLook ?? (color ? guessLook(color) : undefined)
  if (look) {
    s.effects.colorLook = look
    s.effects.colorPreset = 'none'
    changes.push(`Tông màu: ${COLOR_LOOKS.find((l) => l.id === look)?.name ?? look}`)
  }

  if (ai) {
    // ── Chuyển cảnh ──
    const pool = [...new Set(ai.transitions.filter((t) => t !== 'none' && TransitionTypeSchema.safeParse(t).success))] as TransitionType[]
    const T = s.transitions
    if (!pool.length) {
      T.betweenScenes = 'none'
      T.withinScene = 'none'
      T.withinProbability = 0
      delete T.betweenPool
      delete T.withinPool
      changes.push('Chuyển cảnh: cắt thẳng')
    } else {
      T.betweenScenes = pool[0]
      T.withinScene = pool[0]
      T.withinProbability = ai.energy === 'fast' ? 0.45 : ai.energy === 'medium' ? 0.25 : 0.12
      T.durationSec = ai.energy === 'fast' ? 0.25 : ai.energy === 'medium' ? 0.4 : 0.6
      if (pool.length >= 2) {
        T.betweenPool = pool.slice(0, 8)
        T.withinPool = pool.slice(0, 8)
      } else {
        delete T.betweenPool
        delete T.withinPool
      }
      changes.push(`Chuyển cảnh: ${pool.map((t) => TRANSITION_LABEL[t] ?? t).join(', ')}`)
    }

    // ── Phụ đề & tiêu đề ──
    const textLook = (dst: EditingStyle['text']['subtitles']['style'], t: CopyStyleAnalysis['subtitles']): void => {
      dst.fontFamily = fontCssById(t.fontId)
      dst.fontSize = FONT_PX[t.size]
      dst.fontWeight = t.size === 'small' ? 700 : 800
      dst.color = hex(t.color, '#FFFFFF')
      dst.uppercase = t.uppercase
      if (t.strokeWidth > 0) dst.stroke = { color: hex(t.strokeColor, '#000000'), width: clamp(Math.round(t.strokeWidth), 1, 16) }
      else delete dst.stroke
      if (t.boxColor) dst.background = { color: hex(t.boxColor, '#000000'), padding: 14, radius: 10 }
      else delete dst.background
      if (t.wordHighlight) dst.highlight = { color: hex(t.highlightColor, '#FFE600') }
      else delete dst.highlight
    }
    const sub = s.text.subtitles
    sub.enabled = ai.subtitles.present
    if (ai.subtitles.present) {
      textLook(sub.style, ai.subtitles)
      sub.position = ai.subtitles.position
      sub.animation = ai.subtitles.animation
      sub.maxLines = ai.subtitles.size === 'huge' || ai.subtitles.size === 'large' ? 1 : 2
      sub.maxCharsPerLine = ai.subtitles.size === 'huge' ? 14 : ai.subtitles.size === 'large' ? 22 : 32
      changes.push(`Phụ đề: ${fontLabel(sub.style.fontFamily)}, ${sub.style.color}${sub.style.stroke ? ' viền' : ''}${sub.style.background ? ' nền khối' : ''}${sub.style.highlight ? ' tô từng từ' : ''}, ${sub.position === 'top' ? 'trên' : sub.position === 'middle' ? 'giữa' : 'dưới'}`)
    } else changes.push('Phụ đề: tắt (video mẫu không có phụ đề)')
    const tit = s.text.titles
    tit.showSceneTitles = ai.titles.present
    if (ai.titles.present) {
      textLook(tit.style, ai.titles)
      tit.animation = ai.titles.animation
      changes.push(`Tiêu đề: ${fontLabel(tit.style.fontFamily)}${tit.style.uppercase ? ' IN HOA' : ''}`)
    }

    // ── Hiệu ứng ──
    s.effects.kenBurnsOnVideo = ai.zoomMotion
    s.effects.kenBurnsOnImages = ai.zoomMotion || s.effects.kenBurnsOnImages
    if (ai.zoomMotion) s.effects.kenBurnsStrength = ai.energy === 'fast' ? 0.8 : 0.5
    const ov = ai.overlays.filter((o) => EffectTypeSchema.safeParse(o.effect).success).map((o) => ({ effect: o.effect, intensity: round2(clamp(o.intensity, 0.05, 1)) }))
    s.effects.overlays = ov
    if (ov.length) changes.push(`Hiệu ứng phủ: ${ov.map((o) => o.effect).join(', ')}`)
    s.effects.stickers = ai.stickers
    if (ai.stickers !== 'none') changes.push(`Sticker: ${ai.stickers === 'many' ? 'nhiều' : 'ít'}${ai.stickerNotes ? ` (${ai.stickerNotes})` : ''}`)

    // ── Nhạc ──
    s.audio.music.enabled = ai.music !== 'none'
    s.pacing.beatSync = ai.music === 'beat-driven'

    // ── Quy tắc cho AI dựng ──
    const extra: string[] = []
    if (ai.stickers !== 'none') extra.push(`Dùng sticker ${ai.stickers === 'many' ? 'thường xuyên (hầu hết các cảnh)' : 'điểm xuyết ở cảnh quan trọng'}${ai.stickerNotes ? `: ${ai.stickerNotes}` : ''}.`)
    s.rules = [...ai.rules.map((r) => r.trim()).filter(Boolean), ...extra].slice(0, 14)
    changes.push(`${s.rules.length} quy tắc dựng do Claude rút ra`)
  } else {
    s.rules = [...s.rules.filter((r) => !r.startsWith('Nhịp video mẫu')), med ? `Nhịp video mẫu: khoảng ${round2(med)} giây mỗi shot.` : ''].filter(Boolean)
  }

  s.learning = {
    learnRate: s.learning.learnRate,
    samples: 1,
    history: [
      {
        at: now,
        source: 'reference-video',
        ref: input.ref,
        observed: Object.fromEntries(
          Object.entries({ ...stats, ...(color ? { luma: round2(color.luma), saturation: round2(color.saturation), warmth: round2(color.warmth) } : {}), claude: Boolean(ai) })
            .filter(([, v]) => typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean')
            .map(([k, v]) => [k, typeof v === 'number' ? round2(v) : (v as string | boolean)]),
        ),
        changes,
      },
    ],
  }
  return { style: s, changes }
}

/** Đọc 1 khung hình thô RGB24 cỡ nhỏ (để đo màu) */
function rawFrame(bins: FfmpegBins, path: string, t: number, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(bins.ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-ss', t.toFixed(2), '-i', path, '-frames:v', '1', '-vf', 'scale=48:48', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { windowsHide: true })
    const out: Buffer[] = []
    child.stdout.on('data', (d: Buffer) => out.push(d))
    child.stderr.resume()
    const onAbort = (): void => void child.kill('SIGKILL')
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', reject)
    child.on('close', () => {
      signal?.removeEventListener('abort', onAbort)
      resolve(Buffer.concat(out))
    })
  })
}

/** Mốc thời gian lấy khung hình: giữa các shot (rải đều) + ngay sau vài điểm cắt (bắt khung chuyển cảnh) */
export function sampleTimes(cuts: number[], dur: number, n = 8, atCuts = 4): { t: number; kind: 'shot' | 'cut' }[] {
  const pts = [0, ...cuts.filter((c) => c > 0.05 && c < dur - 0.05).sort((a, b) => a - b), dur]
  const mids: number[] = []
  for (let i = 1; i < pts.length; i++) if (pts[i] - pts[i - 1] > 0.2) mids.push((pts[i - 1] + pts[i]) / 2)
  const pick = <T,>(arr: T[], k: number): T[] => (arr.length <= k ? arr : Array.from({ length: k }, (_, i) => arr[Math.floor(((i + 0.5) * arr.length) / k)]))
  const shots = mids.length ? pick(mids, n) : Array.from({ length: n }, (_, i) => (dur * (i + 0.5)) / n)
  const cutTs = pick(
    cuts.filter((c) => c > 0.3 && c < dur - 0.3),
    atCuts,
  ).map((c) => c + 0.06)
  return [...shots.map((t) => ({ t, kind: 'shot' as const })), ...cutTs.map((t) => ({ t, kind: 'cut' as const }))].sort((a, b) => a.t - b.t)
}

export interface CopyStyleOptions {
  bins: FfmpegBins
  path: string
  base: EditingStyle
  apiKey: string | null
  model?: string
  signal?: AbortSignal
}

export async function copyStyleFromVideo(o: CopyStyleOptions): Promise<{ style: EditingStyle; changes: string[]; usedClaude: boolean }> {
  const pr = await probeMedia(o.bins, o.path)
  const dur = (pr.meta.duration ?? 0) / 1e6
  if (pr.kind !== 'video' || dur <= 0.5) throw new Error('File mẫu không phải video hoặc quá ngắn')
  const cuts = await detectSceneCuts(o.bins, o.path, 0.32, o.signal)
  const stats = statsFromCutTimes(cuts, dur)
  const times = sampleTimes(cuts, dur)

  // ── Đo màu ──
  const colors: FrameColorStats[] = []
  for (const { t, kind } of times) {
    if (kind !== 'shot') continue
    const raw = await rawFrame(o.bins, o.path, t, o.signal).catch(() => Buffer.alloc(0))
    if (raw.length >= 48 * 48 * 3) colors.push(colorStatsFromRgb(raw))
  }
  const avg = (k: keyof FrameColorStats): number => colors.reduce((a, c) => a + c[k], 0) / Math.max(1, colors.length)
  const color: FrameColorStats | null = colors.length ? { luma: avg('luma'), contrast: avg('contrast'), saturation: avg('saturation'), warmth: avg('warmth') } : null

  // ── Claude xem khung hình ──
  let ai: CopyStyleAnalysis | null = null
  const key = o.apiKey ?? process.env.ANTHROPIC_API_KEY ?? null
  if (key) {
    const dir = await mkdtemp(join(tmpdir(), 'aies-copy-'))
    try {
      const content: Anthropic.Beta.BetaContentBlockParam[] = []
      for (const [i, { t, kind }] of times.entries()) {
        const f = join(dir, `f${i}.jpg`)
        await runFfmpegCapture(o.bins, ['-loglevel', 'error', '-ss', t.toFixed(2), '-i', o.path, '-frames:v', '1', '-vf', 'scale=640:640:force_original_aspect_ratio=decrease', '-q:v', '4', f], o.signal)
        const data = await readFile(f).catch(() => null)
        if (!data) continue
        content.push({ type: 'text', text: `Khung ${i + 1} — giây ${t.toFixed(1)}${kind === 'cut' ? ' (ngay sau điểm cắt: có thể đang chuyển cảnh)' : ''}` })
        content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: data.toString('base64') } })
      }
      if (content.length) {
        content.push({
          type: 'text',
          text: [
            `Đây là các khung hình của một video mẫu (${pr.meta.width}×${pr.meta.height}, dài ${dur.toFixed(1)}s, ${stats.shotCount ?? '?'} shot, trung bình ${stats.medianShotSec?.toFixed(2) ?? '?'}s/shot).`,
            color ? `Tông màu đo được: sáng ${color.luma.toFixed(2)}, tương phản ${color.contrast.toFixed(2)}, bão hoà ${color.saturation.toFixed(2)}, ấm-lạnh ${color.warmth.toFixed(2)}.` : '',
            'Người dùng muốn app dựng video mới Y NHƯ phong cách video này. Hãy phân tích kỹ: kiểu phụ đề (vị trí, phông gần nhất, màu, viền, khối nền, in hoa, cỡ, có tô màu từng từ không), chữ tiêu đề/chữ nhấn, sticker/emoji, chuyển cảnh, tông màu, hiệu ứng phủ, chuyển động zoom, nhạc, năng lượng.',
            'Phân biệt phụ đề lời thoại (chạy theo lời đọc, thường ở dưới/giữa) với chữ tiêu đề lớn. Chỉ báo những gì thực sự thấy trong khung hình; không chắc thì chọn phương án phổ biến nhất của video ngắn mạng xã hội.',
            'Quy tắc dựng: viết cụ thể, đo được, hướng dẫn được AI dựng (vd "Mở đầu bằng cảnh cận sản phẩm 1 giây kèm chữ lớn", "Mỗi câu thoại 1 cảnh, cắt nhanh 0,8–1,2s").',
          ]
            .filter(Boolean)
            .join('\n'),
        })
        const client = claudeClient(key)
        const fmt = zodOutputFormat(CopyStyleSchema)
        const stream = client.beta.messages.stream(
          {
            model: o.model || DEFAULT_CLAUDE_MODEL,
            max_tokens: 8000,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            thinking: { type: 'adaptive' },
            output_config: { effort: 'medium', format: { type: 'json_schema', schema: fmt.schema } },
            messages: [{ role: 'user', content }],
          },
          { signal: o.signal },
        )
        const msg = await stream.finalMessage()
        if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối phân tích video này')
        const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
        ai = fmt.parse(text) as CopyStyleAnalysis
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  const name = basename(o.path).replace(/\.[^.]+$/, '')
  const r = buildCopiedStyle(o.base, { name, ref: o.path, stats, color, ai, durationSec: dur })
  return { ...r, usedClaude: Boolean(ai) }
}
