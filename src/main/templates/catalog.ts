/**
 * CATALOG SOURCE cho Mẫu nhanh — hiểu thư mục source MỘT LẦN cho cả mẻ video:
 *   quét → đọc thông tin file → vai trò (bỏ nhạc / voice / file rác) → đường cong chuyển động (cache)
 *   → (có Claude) Claude xem lưới khung hình từng clip, chỉ ra khoảnh khắc đáng giữ — CACHE THEO TỪNG CLIP,
 *     lần sau / bản sau chỉ gửi clip mới → không tốn lượt nhìn lại.
 * Không có Claude: khoảnh khắc dò theo chuyển động + chất lượng hình.
 */
import { mkdir, readFile, rm } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import type { IgnoredFile, MediaEntry } from '@shared/brain/media-index'
import type { ProbeResult } from '@shared/ipc'
import { type UsageMeter, claudeClient } from '../brain/claude/client'
import { buildMediaIndex } from '../brain/index/build-index'
import { cacheGet, cacheSet, fileKey } from '../cache'
import type { MotionAnalysis } from '../media/analyze'
import { runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'
import { mapLimit, scanMediaFolderDetailed } from '../media/probe'
import { contactSheet, type SheetGrid } from '../media/sheets'
import { framesToRange, type Highlight } from '../ai/montage-plan'
import type { ClipInfo } from './grid'

export interface CatalogDeps {
  bins: FfmpegBins
  probe(path: string): Promise<ProbeResult>
  /** đường cong chuyển động (đã cache ở phía gọi) */
  motion(path: string): Promise<MotionAnalysis | null>
  /** chuyển động + lưới khung hình cho Claude trong một lượt giải mã (ghi lưới ra `out`) */
  motionSheet?(path: string, durSec: number, out: string, signal?: AbortSignal): Promise<{ motion: MotionAnalysis | null; grid: SheetGrid | null }>
  /** Claude xem khung hình (null = không có key / không dùng) */
  claude?: { apiKey: string; model: string; meter: UsageMeter } | null
  tmpDir: string
  signal?: AbortSignal
  say?(progress: number, message: string): void
  warn?(message: string): void
}

export interface Catalog {
  folders: string[]
  clips: ClipInfo[]
  /** media entry của từng clip hình (cùng id với ClipInfo) */
  media: MediaEntry[]
  /** file âm thanh trong source (có thể là nhạc người dùng để sẵn) */
  audio: MediaEntry[]
  ignored: IgnoredFile[]
  /** chủ đề Claude đoán (rỗng nếu không có Claude) */
  topic: string
  /** số clip đã được Claude xem (gồm cả từ cache) · số clip Claude xem MỚI lần này */
  seen: number
  fresh: number
  timings: Record<string, number>
}

const KINDS = ['action', 'detail', 'result', 'reveal', 'people', 'establishing'] as const
const SenseSchema = z.object({
  clips: z.array(
    z.object({
      clip: z.number().int().describe('Số clip đúng như trong đề'),
      subject: z.string().describe('Clip quay gì (ngắn gọn, tiếng Việt)'),
      unusable: z.boolean().describe('true nếu CẢ clip không dùng được: mờ nhoè, tối đen, rung mạnh, quay nhầm, màn hình đen'),
      people: z.boolean().describe('true nếu có người là chủ thể chính (nói vào máy, phỏng vấn, cận mặt)'),
      highlights: z
        .array(
          z.object({
            fromFrame: z.number().int().describe('Khung bắt đầu (1 = khung đầu)'),
            toFrame: z.number().int().describe('Khung kết thúc (>= fromFrame)'),
            what: z.string().describe('Khoảnh khắc gì, ≤ 8 từ'),
            importance: z.number().int().describe('1..5 — 5 = hút mắt nhất, đáng làm cảnh mở đầu'),
            kind: z.enum(KINDS),
          }),
        )
        .describe('Các khoảnh khắc đáng giữ; ảnh tĩnh: 1 khoảnh khắc fromFrame=toFrame=1'),
    }),
  ),
  topicGuess: z.string().describe('Chủ đề chung của các clip'),
})
type Sense = z.infer<typeof SenseSchema>

/** Kết quả Claude xem MỘT clip (cache theo nội dung file) */
interface ClipSense {
  v: 1
  subject: string
  unusable: boolean
  people: boolean
  highlights: Highlight[]
  topic: string
}

const natural = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
const SENSE_VERSION = 'v1'

async function askClaude(c: NonNullable<CatalogDeps['claude']>, content: Anthropic.ContentBlockParam[], signal?: AbortSignal): Promise<Sense> {
  const msg = await claudeClient(c.apiKey).messages.parse(
    {
      model: c.model,
      max_tokens: 8000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'low', format: zodOutputFormat(SenseSchema) },
      messages: [{ role: 'user', content }],
    },
    { signal },
  )
  c.meter.add(msg.model, msg.usage)
  if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối phân tích')
  if (!msg.parsed_output) throw new Error('Claude trả về không đúng định dạng')
  return msg.parsed_output
}

export async function buildCatalog(folders: string[], deps: CatalogDeps): Promise<Catalog> {
  const timings: Record<string, number> = {}
  let mark = Date.now()
  const lap = (k: string): void => {
    timings[k] = Math.round((Date.now() - mark) / 100) / 10
    mark = Date.now()
  }
  const say = (p: number, m: string): void => deps.say?.(p, m)
  const check = (): void => {
    if (deps.signal?.aborted) throw new Error('Đã huỷ')
  }
  const roots = [...new Set(folders.map((f) => resolve(f)))]
  const scans = await Promise.all(roots.map((f) => scanMediaFolderDetailed(f).catch((e: Error) => ({ files: [] as string[], ignored: [{ path: f, reason: e.message.split('\n')[0] }] }))))
  const files = [...new Set(scans.flatMap((s) => s.files))].sort(natural)
  if (!files.length) throw new Error(`Không thấy video/ảnh nào trong ${roots.map((r) => `"${basename(r)}"`).join(', ')}.`)
  say(0.02, `${files.length} file trong source`)
  lap('scan')

  // vai trò theo thư mục/tên file (không nghe lời, không Mắt Thần — nhanh)
  const idx = await buildMediaIndex({ root: roots[0], files, ignored: scans.flatMap((s) => s.ignored), quick: true }, { probe: deps.probe, signal: deps.signal, onProgress: (p, m) => say(0.02 + p * 0.18, m) })
  const visual = idx.media.filter((m) => (m.kind === 'video' && (m.durationSec ?? 0) >= 0.6) || m.kind === 'image').filter((m) => m.role !== 'music' && m.role !== 'sfx' && m.role !== 'voice' && m.role !== 'logo')
  const audio = idx.media.filter((m) => m.kind === 'audio')
  if (!visual.length) throw new Error('Source không có video/ảnh dùng được (chỉ có âm thanh hoặc file hỏng).')
  // B-roll tắt tiếng: file "host" vẫn là hình dùng được
  for (const m of visual) if (m.role === 'host' || m.role === 'unknown' || m.role === 'reference') m.role = m.kind === 'image' ? 'product' : 'broll'
  lap('probe')

  // Claude xem khung hình — chỉ clip chưa có trong cache. Kiểm tra cache TRƯỚC để biết clip nào cần lưới khung hình.
  const sense = new Map<string, ClipSense>()
  const keys = new Map<string, string>()
  let topic = ''
  let fresh = 0
  if (deps.claude)
    await Promise.all(
      visual.map(async (m) => {
        const k = await fileKey(m.path, `sense|${SENSE_VERSION}`)
        keys.set(m.id, k)
        const hit = await cacheGet<ClipSense>('clipsense', k)
        if (hit?.v === 1) sense.set(m.id, hit)
      }),
    )
  const todo = deps.claude ? visual.filter((m) => !sense.has(m.id)) : []
  const dir = join(deps.tmpDir, `sense-${Date.now().toString(36)}`)
  const sheets = new Map<string, { file: string; delta: number; frames: number; cols: number; rows: number }>()
  const motions = new Map<string, MotionAnalysis | null>()
  const vids = visual.filter((m) => m.kind === 'video')
  if (todo.length) await mkdir(dir, { recursive: true })
  try {
    // chuyển động (cache) — để biết giây nào có hành động. Clip cần lưới khung hình cho Claude:
    // đo chuyển động + dựng lưới trong CÙNG MỘT lượt giải mã (footage 4K: nhanh gấp đôi)
    const needSheet = new Set(todo.filter((m) => m.kind === 'video').map((m) => m.id))
    let done = 0
    await mapLimit(vids, 3, async (m) => {
      check()
      if (needSheet.has(m.id) && deps.motionSheet) {
        const file = join(dir, `${m.id}.jpg`)
        const r = await deps.motionSheet(m.path, m.durationSec ?? 1, file, deps.signal).catch(() => null)
        motions.set(m.id, r?.motion ?? null)
        if (r?.grid) sheets.set(m.id, { file, ...r.grid })
      } else motions.set(m.id, await deps.motion(m.path).catch(() => null))
      done++
      say(0.2 + 0.4 * (done / Math.max(1, vids.length)), `Đo chuyển động ${done}/${vids.length}`)
    })
    lap('motion')

    if (todo.length) {
      // lưới còn thiếu: ảnh tĩnh, clip mà lượt gộp bị lỗi
      const rest = todo.filter((m) => !sheets.has(m.id))
      done = 0
      await mapLimit(rest, 3, async (m) => {
        check()
        const file = join(dir, `${m.id}.jpg`)
        try {
          if (m.kind === 'video') sheets.set(m.id, { file, ...(await contactSheet(deps.bins, m.path, m.durationSec ?? 1, file, deps.signal)) })
          else {
            await runFfmpegCapture(deps.bins, ['-loglevel', 'error', '-i', m.path, '-frames:v', '1', '-vf', 'scale=480:480:force_original_aspect_ratio=decrease', '-q:v', '5', file], deps.signal)
            sheets.set(m.id, { file, delta: 0, frames: 1, cols: 1, rows: 1 })
          }
        } catch {
          // clip lỗi → dò theo chuyển động
        }
        done++
        say(0.6 + 0.1 * (done / rest.length), `Chuẩn bị khung hình ${done}/${rest.length}`)
      })
      const withSheet = todo.filter((m) => sheets.has(m.id))
      const groups: MediaEntry[][] = []
      for (let i = 0; i < withSheet.length; i += 6) groups.push(withSheet.slice(i, i + 6))
      done = 0
      await mapLimit(groups, 3, async (g) => {
        check()
        const content: Anthropic.ContentBlockParam[] = []
        for (const [i, m] of g.entries()) {
          const sh = sheets.get(m.id)!
          const data = await readFile(sh.file).catch(() => null)
          if (!data) continue
          content.push({
            type: 'text',
            text:
              m.kind === 'video'
                ? `Clip ${i + 1} — video ${(m.durationSec ?? 0).toFixed(1)}s, file "${m.name}". Lưới ${sh.frames} khung (${sh.cols} cột × ${sh.rows} hàng, đọc theo hàng trái→phải, trên→dưới); khung 1 ở giây 0, mỗi khung cách ${sh.delta.toFixed(2)}s.`
                : `Clip ${i + 1} — ẢNH TĨNH, file "${m.name}".`,
          })
          content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: data.toString('base64') } })
        }
        if (!content.length) return
        content.push({
          type: 'text',
          text: [
            'Bạn là biên tập viên video tin tức / mạng xã hội. Các clip này là source thô để dựng video ngắn (nhạc + voice + chữ), hình làm B-roll.',
            'Với MỖI clip: cho biết clip quay gì, rồi chỉ ra các KHOẢNH KHẮC ĐÁNG GIỮ bằng số khung (fromFrame–toFrame).',
            'importance 5 = hình hút mắt nhất (hành động mạnh, biểu cảm, khoảnh khắc lộ diện, cảnh toàn ấn tượng) — đáng làm 2 giây mở đầu video. Cảnh chờ đợi, khung trống, máy rung lắc, chuyển máy = bỏ.',
            'kind: action (hành động) · detail (cận chi tiết) · result (kết quả/thành phẩm) · reveal (lộ diện) · people (người, biểu cảm) · establishing (toàn cảnh).',
            'Mỗi khoảnh khắc thường 1–4 khung. Clip không có gì đáng giữ → highlights rỗng; unusable=true nếu cả clip hỏng.',
          ].join('\n'),
        })
        try {
          const r = await askClaude(deps.claude!, content, deps.signal)
          if (r.topicGuess) topic ||= r.topicGuess
          for (const x of r.clips) {
            const m = g[x.clip - 1]
            if (!m) continue
            const sh = sheets.get(m.id)!
            const dur = m.durationSec ?? 0
            const cs: ClipSense = {
              v: 1,
              subject: x.subject,
              unusable: x.unusable,
              people: x.people,
              topic: r.topicGuess,
              highlights: x.highlights.map((h) => {
                const [from, to] = m.kind === 'video' ? framesToRange(h.fromFrame, h.toFrame, sh.delta, dur) : [0, 0]
                return { from, to, what: h.what, importance: Math.max(1, Math.min(5, h.importance)), kind: h.kind }
              }),
            }
            sense.set(m.id, cs)
            fresh++
            await cacheSet('clipsense', keys.get(m.id)!, cs)
          }
        } catch (e) {
          if ((e as Error).name === 'AbortError' || deps.signal?.aborted) throw e
          deps.warn?.(`Claude xem clip lỗi — dùng phân tích chuyển động cho ${g.length} clip: ${(e as Error).message.slice(0, 140)}`)
        }
        done++
        say(0.7 + 0.28 * (done / groups.length), `Claude đang xem clip (${Math.min(withSheet.length, done * 6)}/${withSheet.length})`)
      })
    }
    if (deps.claude) topic ||= [...sense.values()].find((s) => s.topic)?.topic ?? ''
  } finally {
    if (todo.length) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
  lap('sense')

  const clips: ClipInfo[] = visual.map((m, order) => {
    const s = sense.get(m.id)
    if (s?.subject) m.description = s.subject
    return {
      id: m.id,
      name: m.name,
      kind: m.kind === 'image' ? 'image' : 'video',
      durationSec: m.kind === 'video' ? (m.durationSec ?? 0) : 0,
      order,
      unusable: s?.unusable ?? false,
      people: s?.people ?? false,
      subject: s?.subject ?? '',
      highlights: s?.highlights ?? [],
      motion: motions.get(m.id) ?? null,
    }
  })
  if (clips.every((c) => c.unusable)) for (const c of clips) c.unusable = false
  say(1, `Đã hiểu ${clips.length} clip${sense.size ? ` (Claude xem ${sense.size}, mới ${fresh})` : ''}`)
  return { folders: roots, clips, media: visual, audio, ignored: idx.ignored, topic, seen: sense.size, fresh, timings }
}
