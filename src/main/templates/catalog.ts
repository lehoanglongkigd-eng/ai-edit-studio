/**
 * CATALOG SOURCE cho Mẫu nhanh — hiểu thư mục source MỘT LẦN cho cả mẻ video:
 *   quét → đọc thông tin file → vai trò (bỏ nhạc / voice / file rác) → đường cong chuyển động (cache)
 *   → (có Claude) Claude xem lưới khung hình từng clip, chỉ ra khoảnh khắc đáng giữ — CACHE THEO TỪNG CLIP,
 *     lần sau / bản sau chỉ gửi clip mới → không tốn lượt nhìn lại.
 * Không có Claude: khoảnh khắc dò theo chuyển động + chất lượng hình.
 * (0.9.4) Nhanh hơn: đo chuyển động chỉ giải mã khung khoá (xem motionDecodePlan) · Claude xem từng nhóm 6 clip NGAY khi
 *   lưới khung hình của nhóm xong (chồng lên lúc giải mã, tối đa 4 nhóm cùng lúc) · Mắt Thần (Apple Vision) nhìn cả loạt
 *   song song. Kết quả thêm: chất lượng hình, mặt người, chữ trên hình, LỌC SOURCE (verdicts — chưa tính lạc đề, cần hook).
 */
import { mkdir, readFile, rm } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import type Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import type { IgnoredFile, MediaEntry } from '@shared/brain/media-index'
import type { ProbeResult } from '@shared/ipc'
import { keepFiles } from '@shared/templates/shots'
import { type UsageMeter, claudeClient } from '../brain/claude/client'
import { buildMediaIndex } from '../brain/index/build-index'
import { cacheGet, cacheSet, fileKey } from '../cache'
import type { MotionAnalysis } from '../media/analyze'
import { cameraNote, cameraRanges, type CameraAnalysis } from '../media/camera'
import { runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'
import { mapLimit, scanMediaFolderDetailed } from '../media/probe'
import { contactSheet, type SheetGrid } from '../media/sheets'
import { framesToRange, heuristicHighlights, type Highlight } from '../ai/montage-plan'
import type { ClipInfo } from './grid'
import type { ClipEye, EyeClip } from './source-eye'
import { filterVerdicts, type SourceVerdict } from './source-filter'

export interface CatalogDeps {
  bins: FfmpegBins
  probe(path: string): Promise<ProbeResult>
  /** đường cong chuyển động (đã cache ở phía gọi) */
  motion(path: string): Promise<MotionAnalysis | null>
  /** chuyển động + lưới khung hình cho Claude trong một lượt giải mã (ghi lưới ra `out`) */
  motionSheet?(path: string, durSec: number, out: string, signal?: AbortSignal): Promise<{ motion: MotionAnalysis | null; grid: SheetGrid | null }>
  /** (0.18) đo máy rung / lia ở vài đoạn của một clip dài (clip ngắn đã đo luôn trong `motionSheet`) */
  camera?(path: string, durSec: number, ranges: [number, number][], signal?: AbortSignal): Promise<CameraAnalysis | null>
  /** Claude xem khung hình (null = không có key / không dùng) */
  claude?: { apiKey: string; model: string; meter: UsageMeter } | null
  /** (0.9.4) Mắt Thần cho cả loạt clip (cache theo file) — không có = bỏ qua */
  eye?(clips: EyeClip[], signal?: AbortSignal): Promise<Map<string, ClipEye>>
  tmpDir: string
  /** (0.18) file người dùng đã bỏ khỏi lệnh: không đọc tới */
  drop?: string[]
  /** (0.17) bản ghi dài để cắt livestream: chỉ cần biết có file nào, dài bao nhiêu, khỏi giải mã xem hình */
  light?: boolean
  signal?: AbortSignal
  say?(progress: number, message: string): void
  warn?(message: string): void
}

/** (0.10) thư mục không có video / ảnh nào dùng được — mẫu Kiến thức / Beauty vẫn dựng tiếp bằng thẻ chữ */
export class EmptySourceError extends Error {}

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
  /** (0.9.4) Mắt Thần từng clip (theo id) */
  eyes: Record<string, ClipEye>
  /** (0.9.4) lọc source theo thứ tự `clips` (chưa tính lạc đề — cần hook, xem offTopicCheck) */
  verdicts: SourceVerdict[]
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

/** tối đa chừng này giây giải mã cho việc đo máy quay ở các clip dài (ước lượng, clip 4K 60 hình) */
const CAMERA_BUDGET = 60
const natural = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
/** v2 (0.18): Claude được báo khung nào máy rung, khung nào lia êm (nhìn hình đứng yên thì không biết được) */
const SENSE_VERSION = 'v2'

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
  const found = [...new Set(scans.flatMap((s) => s.files))].sort(natural)
  const files = keepFiles(found.map((path) => ({ path })), deps.drop).map((f) => f.path)
  if (found.length && !files.length) throw new EmptySourceError('Bạn đã bỏ hết clip trong source.')
  if (!files.length) throw new EmptySourceError(`Không thấy video/ảnh nào trong ${roots.map((r) => `"${basename(r)}"`).join(', ')}.`)
  say(0.02, `${files.length} file trong source`)
  lap('scan')

  // vai trò theo thư mục/tên file (không nghe lời, không Mắt Thần — nhanh)
  const root = extname(roots[0]) && files.includes(roots[0]) ? dirname(roots[0]) : roots[0]
  const idx = await buildMediaIndex({ root, files, ignored: scans.flatMap((s) => s.ignored), quick: true }, { probe: deps.probe, signal: deps.signal, onProgress: (p, m) => say(0.02 + p * 0.18, m) })
  const visual = idx.media.filter((m) => (m.kind === 'video' && (m.durationSec ?? 0) >= 0.6) || m.kind === 'image').filter((m) => m.role !== 'music' && m.role !== 'sfx' && m.role !== 'voice' && m.role !== 'logo')
  const audio = idx.media.filter((m) => m.kind === 'audio')
  if (!visual.length) throw new EmptySourceError('Source không có video/ảnh dùng được (chỉ có âm thanh hoặc file hỏng).')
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
  const vids = deps.light ? [] : visual.filter((m) => m.kind === 'video')
  if (todo.length) await mkdir(dir, { recursive: true })

  // Mắt Thần nhìn cả loạt — song song với giải mã (Neural Engine, không tranh CPU)
  let eyeDone = !deps.eye
  const eyeP = deps.eye
    ? deps
        .eye(visual.map((m) => ({ id: m.id, path: m.path, kind: m.kind === 'image' ? ('image' as const) : ('video' as const), durationSec: m.durationSec ?? 0 })), deps.signal)
        .catch(() => new Map<string, ClipEye>())
        .finally(() => (eyeDone = true))
    : Promise.resolve(new Map<string, ClipEye>())

  // Claude xem từng nhóm 6 clip NGAY khi lưới của nhóm xong (chồng lên lúc giải mã), tối đa 4 nhóm cùng lúc
  let decoded = 0
  let looked = 0
  const total = vids.length
  const progress = (): void => {
    const parts = [`Đo hình ${decoded}/${total}`]
    if (todo.length) parts.push(`Claude đã xem ${looked}/${todo.length}`)
    if (deps.eye) parts.push(eyeDone ? 'Mắt Thần xong' : 'Mắt Thần đang nhìn')
    const dec = decoded / Math.max(1, total)
    say(0.2 + 0.75 * (todo.length ? 0.6 * dec + 0.4 * (looked / todo.length) : dec), parts.join(' · '))
  }
  const askGroup = async (g: MediaEntry[]): Promise<void> => {
    check()
    const content: Anthropic.ContentBlockParam[] = []
    for (const [i, m] of g.entries()) {
      const sh = sheets.get(m.id)!
      const data = await readFile(sh.file).catch(() => null)
      if (!data) continue
      const cam = motions.get(m.id)?.camera
      const note = cam && m.kind === 'video' ? cameraNote(cam, sh.delta, sh.frames) : ''
      content.push({
        type: 'text',
        text:
          m.kind === 'video'
            ? `Clip ${i + 1} — video ${(m.durationSec ?? 0).toFixed(1)}s, file "${m.name}". Lưới ${sh.frames} khung (${sh.cols} cột × ${sh.rows} hàng, đọc theo hàng trái→phải, trên→dưới); khung 1 ở giây 0, mỗi khung cách ${sh.delta.toFixed(2)}s.${note ? ` Máy quay (app đo từng khung hình): ${note}.` : ''}`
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
        'importance 5 = hình hút mắt nhất (hành động mạnh, biểu cảm, khoảnh khắc lộ diện, cảnh toàn ấn tượng) — đáng làm 2 giây mở đầu video. Cảnh chờ đợi, khung trống, chuyển máy = bỏ.',
        'Khung app ghi «rung» thì đừng đưa vào khoảnh khắc, trừ khi cả clip chỉ có vậy mà hình quá đáng giá. Khung «lia êm», «đẩy máy vào gần» là khúc quay đẹp: khoảnh khắc nên ôm trọn cú lia đó. Khung ngay lúc bấm quay và bấm dừng thường xấu.',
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
    looked += g.length
    progress()
  }
  const asking: Promise<void>[] = []
  let slots = 4
  const waiting: (() => void)[] = []
  const limited = (fn: () => Promise<void>): Promise<void> =>
    new Promise<void>((res) => (slots > 0 ? (slots--, res()) : waiting.push(res))).then(() =>
      fn().finally(() => {
        const next = waiting.shift()
        if (next) next()
        else slots++
      }),
    )
  const ready: MediaEntry[] = []
  const dispatch = (all: boolean): void => {
    while (ready.length >= 6 || (all && ready.length)) {
      // phần dư cuối chia đều (7 → 4 + 3) thay vì 6 + 1
      const n = !all || ready.length <= 6 ? Math.min(6, ready.length) : Math.ceil(ready.length / Math.ceil(ready.length / 6))
      const g = ready.splice(0, n)
      asking.push(limited(() => askGroup(g)))
    }
  }
  try {
    // ảnh tĩnh cần cho Claude: thu nhỏ (nhanh) trước để nhóm đầu gửi sớm
    const stills = todo.filter((m) => m.kind !== 'video')
    await mapLimit(stills, 4, async (m) => {
      check()
      const file = join(dir, `${m.id}.jpg`)
      try {
        await runFfmpegCapture(deps.bins, ['-loglevel', 'error', '-i', m.path, '-frames:v', '1', '-vf', 'scale=480:480:force_original_aspect_ratio=decrease', '-q:v', '5', file], deps.signal)
        sheets.set(m.id, { file, delta: 0, frames: 1, cols: 1, rows: 1 })
        ready.push(m)
      } catch {
        // ảnh lỗi → bỏ qua
      }
    })
    dispatch(false)
    // chuyển động (cache) — để biết giây nào có hành động. Clip cần lưới khung hình cho Claude:
    // đo chuyển động + dựng lưới trong CÙNG MỘT lượt giải mã; clip cần Claude xem đi trước
    const needSheet = new Set(todo.filter((m) => m.kind === 'video').map((m) => m.id))
    const order = [...vids].sort((a, b) => Number(needSheet.has(b.id)) - Number(needSheet.has(a.id)))
    await mapLimit(order, 4, async (m) => {
      check()
      if (needSheet.has(m.id)) {
        const file = join(dir, `${m.id}.jpg`)
        const r = deps.motionSheet ? await deps.motionSheet(m.path, m.durationSec ?? 1, file, deps.signal).catch(() => null) : null
        motions.set(m.id, r?.motion ?? (deps.motionSheet ? null : await deps.motion(m.path).catch(() => null)))
        if (r?.grid) sheets.set(m.id, { file, ...r.grid })
        else {
          // lượt gộp lỗi → dựng lưới riêng
          try {
            sheets.set(m.id, { file, ...(await contactSheet(deps.bins, m.path, m.durationSec ?? 1, file, deps.signal)) })
          } catch {
            // clip lỗi → dò theo chuyển động
          }
        }
        if (sheets.has(m.id)) {
          ready.push(m)
          dispatch(false)
        }
      } else motions.set(m.id, await deps.motion(m.path).catch(() => null))
      decoded++
      progress()
    })
    lap('motion')
    dispatch(true)
    await Promise.all(asking)
    if (deps.claude) topic ||= [...sense.values()].find((s) => s.topic)?.topic ?? ''
  } finally {
    if (todo.length) await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
  lap('sense')
  // (0.18) clip dài ở trên chỉ giải mã khung khoá, không biết chỗ nào rung → đo riêng quanh các khoảnh khắc hay.
  // Có trần thời gian: cả thư mục clip dài thì đo những clip đầu, còn lại chọn cảnh như trước
  if (deps.camera && !deps.light) {
    let left = CAMERA_BUDGET
    const todoCam = vids.flatMap((m) => {
      const x = motions.get(m.id)
      if (!x || x.camera) return []
      const dur = m.durationSec ?? 0
      const ranges = cameraRanges(sense.get(m.id)?.highlights ?? heuristicHighlights(x), dur)
      const cost = ranges.reduce((a, r) => a + r[1] - r[0], 0) * Math.max(0.05, (0.6 * (m.width ?? 1920) * (m.height ?? 1080)) / (3840 * 2160))
      if (!ranges.length || cost > left) return []
      left -= cost
      return [{ m, x, dur, ranges }]
    })
    if (todoCam.length) say(0.96, `Xem chỗ nào máy rung, chỗ nào lia đẹp trong ${todoCam.length} clip dài…`)
    await mapLimit(todoCam, 3, async ({ m, x, dur, ranges }) => {
      check()
      const camera = await deps.camera!(m.path, dur, ranges, deps.signal).catch(() => null)
      if (camera) motions.set(m.id, { ...x, camera })
    })
    if (todoCam.length) lap('camera')
  }
  const eyes = await eyeP
  lap('eye')

  // lọc source (hàm thuần): quá ngắn / tối / cháy sáng / nhoè / Claude thấy hỏng / đã dựng sẵn / quay màn hình / trùng cảnh
  const verdicts = filterVerdicts(
    visual.map((m) => {
      const s = sense.get(m.id)
      return {
        id: m.id,
        path: m.path,
        name: m.name,
        kind: m.kind === 'image' ? ('image' as const) : ('video' as const),
        durationSec: m.kind === 'video' ? (m.durationSec ?? 0) : 0,
        motion: motions.get(m.id) ?? null,
        eye: eyes.get(m.id) ?? null,
        ai: s ? { unusable: s.unusable, subject: s.subject } : null,
        best: s?.highlights.reduce((a, h) => Math.max(a, h.importance), 0) ?? 0,
      }
    }),
  )
  const clips: ClipInfo[] = visual.map((m, order) => {
    const s = sense.get(m.id)
    const e = eyes.get(m.id)
    if (s?.subject) m.description = s.subject
    return {
      id: m.id,
      name: m.name,
      kind: m.kind === 'image' ? 'image' : 'video',
      durationSec: m.kind === 'video' ? (m.durationSec ?? 0) : 0,
      order,
      unusable: s?.unusable ?? false,
      people: s?.people ?? (e ? e.face >= 0.5 : false),
      subject: s?.subject ?? '',
      highlights: s?.highlights ?? [],
      motion: motions.get(m.id) ?? null,
      path: m.path,
      quality: verdicts[order].quality,
      ...(m.fps ? { fps: m.fps } : {}),
      ...(e ? { face: e.face, ...(e.text.length ? { onScreenText: e.text.slice(0, 4) } : {}) } : {}),
    }
  })
  if (clips.every((c) => c.unusable)) for (const c of clips) c.unusable = false
  const dropped = verdicts.filter((v) => !v.keep).length
  say(1, `Đã hiểu ${clips.length} clip${sense.size ? ` (Claude xem ${sense.size}, mới ${fresh})` : ''}${eyes.size ? ` · Mắt Thần ${eyes.size}` : ''}${dropped ? ` · ${dropped} clip nên bỏ` : ''}`)
  return { folders: roots, clips, media: visual, audio, ignored: idx.ignored, topic, seen: sense.size, fresh, timings, eyes: Object.fromEntries(eyes), verdicts }
}
