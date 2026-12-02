/**
 * MONTAGE — dựng video CHỈ NHẠC + VIDEO (không kịch bản, không lời thoại):
 *
 *  ingest  → quét media, tìm file nhạc, đo chuyển động từng clip (để biết giây nào có hành động)
 *  plan    → Claude xem LƯỚI KHUNG HÌNH của từng clip: hiểu clip quay gì, chủ đề chung, chỉ ra đúng khung có
 *            khoảnh khắc đáng giữ (vd thả đồ ăn vào nồi) → sắp thành câu chuyện. Không có Claude: dò theo chuyển động.
 *            Mỗi khoảnh khắc được tinh chỉnh tới đúng giây có hành động mạnh nhất; phần thừa bị cắt bỏ.
 *  assemble→ xếp điểm cắt theo nhịp nhạc, kết thúc tròn câu nhạc, màu/chuyển cảnh theo kiểu edit, chữ mở đầu,
 *            thương hiệu, whoosh ở chuyển cảnh (tuỳ chọn).
 */
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { ASPECT_PRESETS } from '@shared/aspect'
import { hashString } from '@shared/ids'
import type { AutoEditRequest, BeatInfo, DirectorStage, ProbeResult } from '@shared/ipc'
import { brandTextStyle, type BrandKit } from '@shared/library'
import { SCHEMA_VERSION, validateProjectIntegrity, type Asset, type Project, type Track, type VisualClip } from '@shared/schema/project'
import type { EditingStyle } from '@shared/schema/style'
import { sfxDef } from '@shared/sfx'
import { sec } from '@shared/time'
import { EFFECT_LABEL } from '@shared/timeline/effects'
import { assetFromProbe, createAudioClip, createEffectClip, createImageClip, createProject, createTextClip, createTrack, createVideoClip } from '@shared/timeline/factory'
import { cloneDeep } from '@shared/timeline/ops'
import type { MotionAnalysis } from '../media/analyze'
import { runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'
import { mapLimit, probeMedia, scanMediaFolder } from '../media/probe'
import { applyDirection } from './direction'
import { closeSmallGaps, musicLoop } from './director'
import { looksLikeMusic } from './matcher'
import { desiredLen, fitPicks, framesToRange, gridFor, heuristicHighlights, layoutOnBeats, phraseEnd, windowIn, type MontageClip, type Pick } from './montage-plan'
import type { ScenePlan } from './planner'
import { DEFAULT_CLAUDE_MODEL } from './providers/llm'
import { VisualPlanner } from './visuals'

export interface MontageDeps {
  bins: FfmpegBins
  onProgress: (stage: DirectorStage, progress: number, message: string, level?: 'info' | 'warn' | 'error') => void
  signal?: AbortSignal
  probe?: (path: string) => Promise<ProbeResult>
  /** đường cong chuyển động (có cache) */
  motion?: (path: string) => Promise<MotionAnalysis | null>
  beats?: (path: string) => Promise<BeatInfo | null>
  /** Claude xem khung hình (null = không có key → dò theo chuyển động) */
  claude?: { apiKey: string; model?: string } | null
  /** file SFX dựng sẵn (whoosh…) */
  sfx?: (id: string) => Promise<string>
}

export interface MontageInput {
  req: AutoEditRequest
  style: EditingStyle
  projectDir: string
  runId: string
  brand?: BrandKit | null
}

const KINDS = ['action', 'detail', 'result', 'reveal', 'people', 'establishing'] as const

const ClipsSchema = z.object({
  clips: z.array(
    z.object({
      clip: z.number().int().describe('Số clip đúng như trong đề'),
      subject: z.string().describe('Clip quay gì (ngắn gọn, tiếng Việt)'),
      unusable: z.boolean().describe('true nếu CẢ clip không dùng được: mờ nhoè, tối đen, rung mạnh, quay nhầm'),
      highlights: z
        .array(
          z.object({
            fromFrame: z.number().int().describe('Khung bắt đầu (1 = khung đầu)'),
            toFrame: z.number().int().describe('Khung kết thúc (>= fromFrame)'),
            what: z.string().describe('Khoảnh khắc gì, ≤ 8 từ (vd "Thả thịt bò vào nồi")'),
            importance: z.number().int().describe('1..5 — 5 = không thể thiếu cho câu chuyện'),
            kind: z.enum(KINDS),
          }),
        )
        .describe('Các khoảnh khắc đáng giữ; ảnh tĩnh: 1 khoảnh khắc fromFrame=toFrame=1'),
    }),
  ),
  topicGuess: z.string().describe('Chủ đề chung của các clip này'),
})
type ClipsAnalysis = z.infer<typeof ClipsSchema>

const StorySchema = z.object({
  topic: z.string().describe('Chủ đề video'),
  storyline: z.string().describe('Mạch kể 1–2 câu'),
  sequence: z.array(z.object({ clip: z.number().int(), highlight: z.number().int().describe('Số thứ tự khoảnh khắc trong clip (bắt đầu 1)') })).describe('Thứ tự các khoảnh khắc trong video'),
  title: z.string().describe('Chữ mở đầu ≤ 6 từ, "" nếu không cần'),
  cta: z.string().describe('Câu kêu gọi cuối ≤ 6 từ, "" nếu không phù hợp'),
})
type Story = z.infer<typeof StorySchema>

async function claudeJson<T>(
  key: string,
  model: string | undefined,
  content: Anthropic.Beta.BetaContentBlockParam[],
  schema: z.ZodType<T>,
  effort: 'low' | 'medium',
  maxTokens: number,
  signal?: AbortSignal,
): Promise<T> {
  const client = new Anthropic({ apiKey: key })
  const fmt = zodOutputFormat(schema)
  const stream = client.beta.messages.stream(
    {
      model: model || DEFAULT_CLAUDE_MODEL,
      max_tokens: maxTokens,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort, format: { type: 'json_schema', schema: fmt.schema } },
      messages: [{ role: 'user', content }],
    },
    { signal },
  )
  const msg = await stream.finalMessage()
  if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối phân tích')
  if (msg.stop_reason === 'max_tokens') throw new Error('Claude trả lời bị cắt (quá dài)')
  const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
  return fmt.parse(text) as T
}

/** Lưới khung hình của một video (JPEG) — Claude đọc theo hàng, trái → phải */
export async function contactSheet(bins: FfmpegBins, path: string, durSec: number, out: string, signal?: AbortSignal): Promise<ReturnType<typeof gridFor>> {
  const g = gridFor(durSec)
  await runFfmpegCapture(
    bins,
    ['-loglevel', 'error', '-i', path, '-an', '-vf', `fps=${(1 / g.delta).toFixed(5)},scale='if(gt(iw,ih),320,180)':-2,tile=${g.cols}x${g.rows}:padding=4:color=black`, '-frames:v', '1', '-q:v', '5', out],
    signal,
  )
  return g
}

const natural = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

export async function runMontage(input: MontageInput, deps: MontageDeps): Promise<{ project: Project; warnings: string[] }> {
  const { req, style, runId } = input
  const opt = req.montage ?? {}
  const projectDir = resolve(input.projectDir)
  await mkdir(projectDir, { recursive: true })
  const probe = deps.probe ?? ((p: string) => probeMedia(deps.bins, p))
  const warnings: string[] = []
  let stage: DirectorStage = 'ingest'
  const say = (progress: number, message: string): void => deps.onProgress(stage, progress, message, 'info')
  const warn = (message: string): void => {
    warnings.push(message)
    deps.onProgress(stage, -1, message, 'warn')
  }
  const checkAbort = (): void => {
    if (deps.signal?.aborted) throw new Error('Đã huỷ')
  }
  const preset = ASPECT_PRESETS[req.aspectRatio]
  const W = preset.width
  const H = preset.height
  const startedAt = new Date().toISOString()
  const relPath = (abs: string): string => {
    const r = relative(projectDir, abs)
    return r && !r.startsWith('..') && !r.includes(':') ? r.split('\\').join('/') : abs
  }

  // ───────────── 1. ĐỌC MEDIA ─────────────
  say(0, 'Đang quét thư mục media…')
  const scanned = (await Promise.all(req.mediaFolders.map((f) => scanMediaFolder(f).catch(() => [] as string[])))).flat()
  const musicPick = opt.musicPath ? resolve(opt.musicPath) : null
  const mediaPaths = [...new Set([...req.mediaFiles, ...scanned].map((p) => resolve(p)))].filter((p) => p !== musicPick).sort(natural)
  let done = 0
  const probed = await mapLimit(mediaPaths, 4, async (p) => {
    checkAbort()
    try {
      return await probe(p)
    } catch (e) {
      warn(`Bỏ qua ${basename(p)}: ${(e as Error).message.split('\n')[0]}`)
      return null
    } finally {
      done++
      say((done / Math.max(1, mediaPaths.length)) * 0.3, `Đọc media ${done}/${mediaPaths.length}`)
    }
  })
  const project = createProject({ name: req.projectName, aspectRatio: req.aspectRatio })
  project.tracks = []
  const assets = probed.filter((r): r is ProbeResult => r !== null).map((r) => assetFromProbe(r.path, r.kind, r.meta))
  project.assets.push(...assets)
  // nhạc: file người dùng chọn, không thì file âm thanh giống nhạc nhất / dài nhất trong thư mục
  let music: Asset | undefined
  if (musicPick) {
    const pr = await probe(musicPick).catch(() => null)
    if (pr) {
      music = assetFromProbe(pr.path, 'audio', { ...pr.meta, hasVideo: false })
      project.assets.push(music)
    } else warn(`Không đọc được file nhạc ${basename(musicPick)}`)
  }
  if (!music) {
    const auds = assets.filter((a) => a.kind === 'audio' && (a.meta.duration ?? 0) > sec(5))
    auds.sort((a, b) => Number(looksLikeMusic(b)) - Number(looksLikeMusic(a)) || (b.meta.duration ?? 0) - (a.meta.duration ?? 0))
    music = auds[0]
  }
  if (!music) warn('Không có file nhạc — video sẽ không có nhạc nền (thêm nhạc vào thư mục media hoặc chọn file nhạc).')
  const visuals = assets.filter((a) => (a.kind === 'video' && (a.meta.duration ?? 0) >= sec(0.6)) || a.kind === 'image')
  if (!visuals.length) throw new Error('Không có video/ảnh nào trong media đã chọn.')
  say(0.3, `${visuals.length} hình/video${music ? ` · nhạc: ${music.name}` : ''}`)

  // chuyển động từng video (để tìm đúng giây có hành động)
  const motions = new Map<string, MotionAnalysis | null>()
  const vids = visuals.filter((a) => a.kind === 'video')
  done = 0
  await mapLimit(vids, 2, async (a) => {
    checkAbort()
    motions.set(a.id, deps.motion ? await deps.motion(a.path).catch(() => null) : null)
    done++
    say(0.3 + 0.7 * (done / Math.max(1, vids.length)), `Đo chuyển động ${done}/${vids.length}`)
  })
  // nhịp nhạc
  let beats: number[] = []
  let bpm = 0
  if (music && deps.beats) {
    const bi = await deps.beats(music.path).catch(() => null)
    if (bi?.beats.length) {
      beats = bi.beats
      bpm = bi.bpm
    }
  }

  // ───────────── 2. HIỂU NỘI DUNG & LÊN MẠCH ─────────────
  stage = 'plan'
  checkAbort()
  const durSec = (a: Asset): number => (a.kind === 'video' ? (a.meta.duration ?? 0) / 1e6 : 0)
  const clips: MontageClip[] = visuals.map((a, index) => ({ index, kind: a.kind === 'video' ? 'video' : 'image', duration: durSec(a), subject: '', unusable: false, highlights: [], motion: motions.get(a.id) ?? null }))
  let story: Story | null = null
  let topic = opt.topic?.trim() ?? ''
  const claude = opt.useClaude !== false ? deps.claude : null
  if (opt.useClaude !== false && !deps.claude) warn('Chưa kết nối Claude → chọn khoảnh khắc theo chuyển động (không hiểu nội dung). Kết nối Claude để AI xem và hiểu từng clip.')
  if (claude) {
    const dir = await mkdtemp(join(tmpdir(), 'nsv-montage-'))
    try {
      // lưới khung hình từng clip
      const sheets = new Map<number, { file: string; delta: number; frames: number; cols: number; rows: number }>()
      done = 0
      await mapLimit(clips, 3, async (c) => {
        checkAbort()
        const a = visuals[c.index]
        const file = join(dir, `c${c.index + 1}.jpg`)
        try {
          if (c.kind === 'video') sheets.set(c.index, { file, ...(await contactSheet(deps.bins, a.path, c.duration, file, deps.signal)) })
          else {
            await runFfmpegCapture(deps.bins, ['-loglevel', 'error', '-i', a.path, '-frames:v', '1', '-vf', 'scale=480:480:force_original_aspect_ratio=decrease', '-q:v', '5', file], deps.signal)
            sheets.set(c.index, { file, delta: 0, frames: 1, cols: 1, rows: 1 })
          }
        } catch {
          // clip lỗi → dò theo chuyển động
        }
        done++
        say((done / clips.length) * 0.25, `Chuẩn bị khung hình ${done}/${clips.length}`)
      })
      // Claude xem theo nhóm 6 clip
      const groups: MontageClip[][] = []
      const withSheet = clips.filter((c) => sheets.has(c.index))
      for (let i = 0; i < withSheet.length; i += 6) groups.push(withSheet.slice(i, i + 6))
      const guesses: string[] = []
      done = 0
      await mapLimit(groups, 2, async (g) => {
        checkAbort()
        const content: Anthropic.Beta.BetaContentBlockParam[] = []
        for (const c of g) {
          const sh = sheets.get(c.index)!
          const data = await readFile(sh.file).catch(() => null)
          if (!data) continue
          const head =
            c.kind === 'video'
              ? `Clip ${c.index + 1} — video ${c.duration.toFixed(1)}s, file "${visuals[c.index].name}". Lưới ${sh.frames} khung (${sh.cols} cột × ${sh.rows} hàng, đọc theo hàng từ trái sang phải, trên xuống dưới); khung 1 ở giây 0, mỗi khung cách ${sh.delta.toFixed(2)}s.`
              : `Clip ${c.index + 1} — ẢNH TĨNH, file "${visuals[c.index].name}".`
          content.push({ type: 'text', text: head })
          content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: data.toString('base64') } })
        }
        if (!content.length) return
        content.push({
          type: 'text',
          text: [
            'Bạn là biên tập viên video. Người dùng muốn dựng một video ngắn CHỈ có nhạc + hình (không lời thoại), cắt theo nhịp nhạc.',
            topic ? `Chủ đề người dùng gợi ý: "${topic}".` : 'Hãy tự nhận ra chủ đề.',
            'Với MỖI clip: cho biết clip quay gì, rồi chỉ ra các KHOẢNH KHẮC ĐÁNG GIỮ bằng số khung (fromFrame–toFrame).',
            'Chỉ lấy ĐÚNG những khung có hành động/điểm nhấn: vd thả nguyên liệu vào nồi, rót sốt, lật miếng thịt, cắt bánh, sản phẩm lộ diện, thành phẩm đẹp, biểu cảm người. BỎ phần chờ đợi, tay lóng ngóng, khung trống, cảnh lặp lại, chuyển máy lúng túng.',
            'Một khoảnh khắc thường chỉ 1–3 khung. Clip dài có thể có vài khoảnh khắc; clip không có gì đáng giữ thì highlights rỗng. unusable=true nếu cả clip hỏng.',
          ]
            .filter(Boolean)
            .join('\n'),
        })
        try {
          const r = await claudeJson<ClipsAnalysis>(claude.apiKey, claude.model, content, ClipsSchema, 'medium', 12000, deps.signal)
          for (const x of r.clips) {
            const c = clips[x.clip - 1]
            if (!c || !g.includes(c)) continue
            const sh = sheets.get(c.index)!
            c.subject = x.subject
            c.unusable = x.unusable
            c.highlights = x.highlights.map((h) => {
              const [from, to] = c.kind === 'video' ? framesToRange(h.fromFrame, h.toFrame, sh.delta, c.duration) : [0, 0]
              return { from, to, what: h.what, importance: Math.max(1, Math.min(5, h.importance)), kind: h.kind }
            })
          }
          if (r.topicGuess) guesses.push(r.topicGuess)
        } catch (e) {
          if ((e as Error).name === 'AbortError' || deps.signal?.aborted) throw e
          warn(`Claude xem clip lỗi: ${(e as Error).message.slice(0, 160)}`)
        }
        done++
        say(0.25 + 0.55 * (done / groups.length), `Claude đang xem & hiểu clip (${Math.min(withSheet.length, done * 6)}/${withSheet.length})`)
      })
      // mạch kể
      const described = clips.filter((c) => c.subject && !c.unusable && c.highlights.length)
      if (described.length) {
        const lines = described.map(
          (c) =>
            `Clip ${c.index + 1} (${c.kind === 'video' ? `video ${c.duration.toFixed(1)}s` : 'ảnh'}) — ${c.subject}: ` +
            c.highlights.map((h, k) => `[${k + 1}] ${c.kind === 'video' ? `${h.from.toFixed(1)}–${h.to.toFixed(1)}s ` : ''}${h.what} (quan trọng ${h.importance}, ${h.kind})`).join('; '),
        )
        const target = opt.durationSec || 0
        const avg = style.pacing.avgShotSec
        try {
          story = await claudeJson<Story>(
            claude.apiKey,
            claude.model,
            [
              {
                type: 'text',
                text: [
                  'Bạn là đạo diễn dựng video ngắn chỉ có nhạc + hình (montage cắt theo nhịp).',
                  topic ? `Chủ đề người dùng gợi ý: "${topic}".` : `Các nhóm clip được đoán chủ đề: ${guesses.join(' / ') || 'chưa rõ'}.`,
                  `Nhạc: ${music ? `${((music.meta.duration ?? 0) / 1e6).toFixed(0)}s${bpm ? `, ~${Math.round(bpm)} BPM` : ''}` : 'không có'}. ${target ? `Video dài khoảng ${target}s` : 'Độ dài tự chọn (thường 15–45s)'}, trung bình ${avg.toFixed(1)}s mỗi cảnh.`,
                  'Các khoảnh khắc đã chọn trong từng clip:',
                  ...lines,
                  'Hãy sắp các khoảnh khắc thành câu chuyện mạch lạc theo trình tự tự nhiên của chủ đề (vd nấu ăn: nguyên liệu → sơ chế → nấu → bày món → thành phẩm). Mở đầu bằng cảnh hút mắt, kết bằng thành phẩm/cảnh đẹp nhất. Bỏ khoảnh khắc trùng lặp hoặc kém. Không dùng một khoảnh khắc hai lần.',
                  `Chọn khoảng ${target ? Math.round(target / avg) : '12–25'} khoảnh khắc.`,
                ].join('\n'),
              },
            ],
            StorySchema,
            'low',
            6000,
            deps.signal,
          )
          topic = story.topic || topic
          say(0.9, `Chủ đề: ${story.topic} — ${story.storyline}`)
        } catch (e) {
          if (deps.signal?.aborted) throw e
          warn(`Claude lên mạch lỗi → giữ thứ tự file: ${(e as Error).message.slice(0, 160)}`)
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  // clip chưa có khoảnh khắc (không Claude / Claude bỏ sót / lỗi) → dò theo chuyển động
  for (const c of clips) {
    if (c.unusable || c.highlights.length || (claude && c.subject)) continue
    if (c.kind === 'image') c.highlights = [{ from: 0, to: 0, what: visuals[c.index].name, importance: 2, kind: 'detail' }]
    else if (c.motion) c.highlights = heuristicHighlights(c.motion)
    else c.highlights = [{ from: 0, to: Math.min(c.duration, 3), what: visuals[c.index].name, importance: 2, kind: 'action' }]
  }
  // bỏ clip tối đen (dò theo độ sáng) khi không có Claude
  for (const c of clips) {
    if (!c.motion || claude) continue
    const avgY = c.motion.luma.reduce((s, v) => s + v, 0) / Math.max(1, c.motion.luma.length)
    if (avgY < 22) c.unusable = true
  }

  // ───────────── 3. CHỌN & XẾP THEO NHỊP ─────────────
  stage = 'assemble'
  checkAbort()
  const avg = Math.max(0.6, style.pacing.avgShotSec)
  const minShot = Math.max(0.45, Math.min(avg * 0.5, style.pacing.minShotSec))
  const maxShot = Math.max(avg * 1.6, style.pacing.maxShotSec)
  const lenOf = (p: Pick): number => {
    const c = clips[p.clip]
    const h = c.highlights[p.highlight]
    const d = desiredLen(h, avg, minShot, maxShot)
    return c.kind === 'video' ? Math.min(d, Math.max(minShot, c.duration)) : d
  }
  const usable = (p: Pick): boolean => Boolean(clips[p.clip] && !clips[p.clip].unusable && clips[p.clip].highlights[p.highlight])
  let ordered: Pick[] = []
  if (story?.sequence.length) {
    const seen = new Set<string>()
    for (const s of story.sequence) {
      const p = { clip: s.clip - 1, highlight: s.highlight - 1 }
      const k = `${p.clip}:${p.highlight}`
      if (!usable(p) || seen.has(k)) continue
      seen.add(k)
      ordered.push(p)
    }
  }
  const all: Pick[] = clips.flatMap((c) => (c.unusable ? [] : c.highlights.map((_, highlight) => ({ clip: c.index, highlight }))))
  if (!ordered.length) ordered = all.filter((p) => clips[p.clip].highlights[p.highlight].importance >= 2)
  if (!ordered.length) ordered = all
  if (!ordered.length) throw new Error('Không tìm được khoảnh khắc nào dùng được trong media.')
  const inOrder = new Set(ordered.map((p) => `${p.clip}:${p.highlight}`))
  const extras = all.filter((p) => !inOrder.has(`${p.clip}:${p.highlight}`)).sort((x, y) => clips[y.clip].highlights[y.highlight].importance - clips[x.clip].highlights[x.highlight].importance)
  const withLen = (p: Pick): Pick & { len: number; importance: number } => ({ ...p, len: lenOf(p), importance: clips[p.clip].highlights[p.highlight].importance })
  const musicSec = music ? (music.meta.duration ?? 0) / 1e6 : Infinity
  const contentSec = ordered.reduce((s, p) => s + lenOf(p), 0)
  const want = opt.durationSec && opt.durationSec > 0 ? opt.durationSec : Math.max(12, Math.min(60, contentSec))
  const T0 = Math.min(want, musicSec)
  const fitted = fitPicks(ordered.map(withLen), extras.map(withLen), T0)
  const T = beats.length ? phraseEnd(beats, Math.min(T0, Math.max(fitted.reduce((s, p) => s + p.len, 0) * 1.6, minShot * 2)), musicSec) : T0
  const lay = layoutOnBeats(
    fitted.map((p) => p.len),
    beats,
    T,
    minShot,
  )
  const total = sec(lay.reduce((s, x) => Math.max(s, x.start + x.dur), 0))
  if (total <= 0) throw new Error('Không xếp được cảnh nào.')
  if (opt.durationSec && total < sec(opt.durationSec * 0.8)) warn(`Media chỉ đủ khoảnh khắc hay cho ${Math.round(total / 1e6)}s (muốn ${opt.durationSec}s) — thêm clip để video dài hơn.`)

  // ───────────── 4. DỰNG TIMELINE ─────────────
  say(0.1, `Dựng ${lay.length} cảnh theo nhịp nhạc (${(total / 1e6).toFixed(1)}s)`)
  const main = createTrack('video', 'main')
  const overlay = createTrack('video', 'overlay')
  const titleTrack = createTrack('text', 'title')
  const planner = new VisualPlanner({
    style,
    scenes: [],
    assets: project.assets,
    aspect: req.aspectRatio,
    width: W,
    height: H,
    genDir: join(projectDir, 'generated'),
    genEnabled: false,
    runId,
    seed: hashString(runId),
  })
  const keepAudio = Boolean(opt.keepOriginalAudio)
  const mainClips: VisualClip[] = []
  lay.forEach((slot, k) => {
    const p = fitted[k]
    const c = clips[p.clip]
    const h = c.highlights[p.highlight]
    const a = visuals[c.index]
    const start = sec(slot.start)
    const dur = sec(slot.dur)
    const reason = `Khoảnh khắc: ${h.what}${c.subject ? ` · ${c.subject}` : ''}`.slice(0, 200)
    const ai = { generated: true, runId, confidence: Math.min(1, 0.5 + h.importance / 10), reason }
    let clip: VisualClip
    if (c.kind === 'video') {
      const want = slot.dur
      // clip ngắn hơn đoạn → quay chậm nhẹ (tối đa 0,6×) cho đủ
      const speed = c.duration < want ? Math.max(0.6, c.duration / want) : 1
      const srcLen = Math.min(c.duration, want * speed)
      const s0 = windowIn(c.motion, h.from, h.to, srcLen, c.duration)
      clip = createVideoClip(a, start, { duration: dur, sourceIn: sec(s0), speed, muted: !keepAudio, volume: keepAudio ? 0.3 : 1, name: h.what, ai })
    } else {
      clip = createImageClip(a, start, { duration: dur, name: h.what, ai })
    }
    clip.sceneId = `m${c.index}`
    planner.applyLook(clip)
    mainClips.push(clip)
  })
  planner.applyTransitions(mainClips)
  for (const c of mainClips) delete c.sceneId
  main.clips.push(...mainClips)
  const assetDur = new Map(project.assets.map((a) => [a.id, a.meta.duration]))
  closeSmallGaps(main.clips, (id) => assetDur.get(id))

  // chữ mở đầu
  const titleText = (opt.title ?? true) && story?.title?.trim() ? story.title.trim() : ''
  const brand = input.brand ?? null
  if (titleText && total > sec(3)) {
    const titles = style.text.titles
    const st = brand ? brandTextStyle(titles.style, brand, 'heading') : titles.style
    const clip = createTextClip(titleText, sec(0.2), { kind: 'title', duration: Math.min(sec(2.8), total - sec(0.5)), style: cloneDeep(st), ai: { generated: true, runId, reason: 'Chữ mở đầu do Claude đặt' } })
    clip.transform.y = req.aspectRatio === '9:16' ? 0.3 : 0.4
    clip.animationIn = titles.animation !== 'none' ? { type: titles.animation, duration: sec(0.35) } : undefined
    if (!clip.animationIn) delete clip.animationIn
    titleTrack.clips.push(clip)
  }

  // thương hiệu (logo, hotline) + lời kêu gọi cuối
  let directionTracks: Track[] = []
  const cta = story?.cta?.trim() ?? ''
  if (brand || (cta && opt.title !== false)) {
    const plan: ScenePlan | null = cta ? { scenes: [], musicMood: '', cta } : null
    const d = await applyDirection({ plan, direct: Boolean(plan), brand, scenes: [], projectDir, relPath, W, H, ar: req.aspectRatio, total, runId, main, overlay, titleTrack, assets: project.assets })
    directionTracks = d.tracks
    if (d.notes.length) say(0.6, `Thêm: ${d.notes.join(', ')}`)
  }

  // nhạc nền
  const musicTrack = createTrack('audio', 'music')
  if (music) {
    const vol = Math.max(style.audio.music.volume, 0.85)
    musicTrack.clips.push(
      ...musicLoop(music.meta.duration ?? total, total).map((seg, k, list) =>
        createAudioClip(music!, seg.start, {
          duration: seg.duration,
          volume: vol,
          fadeIn: k === 0 ? sec(0.15) : sec(0.4),
          fadeOut: k === list.length - 1 ? sec(Math.min(2, Math.max(0.6, style.audio.music.fadeOutSec))) : sec(0.4),
          name: music!.name,
          ai: { generated: true, runId, reason: beats.length ? `Nhạc montage · cắt theo nhịp${bpm ? ` (~${Math.round(bpm)} BPM)` : ''}` : 'Nhạc montage' },
        }),
      ),
    )
  }

  // whoosh ở chuyển cảnh (tuỳ chọn)
  const sfxTrack = createTrack('audio', 'sfx')
  if (opt.sfx && deps.sfx) {
    const cuts = main.clips.filter((c) => (c.type === 'video' || c.type === 'image') && c.transitionIn && c.transitionIn.type !== 'none' && c.transitionIn.type !== 'fade' && c.transitionIn.type !== 'dip')
    if (cuts.length) {
      try {
        const def = sfxDef('whoosh')!
        const path = await deps.sfx('whoosh')
        const pr = await probe(path)
        const a = assetFromProbe(pr.path, 'audio', { ...pr.meta, hasVideo: false }, { type: 'generated', provider: 'nsv-sfx', license: 'SFX dựng sẵn của NSV Edit', createdAt: startedAt }, { tags: ['sfx'], name: `SFX · ${def.label}` })
        project.assets.push(a)
        for (const c of cuts) sfxTrack.clips.push(createAudioClip(a, Math.max(0, c.start - sec(def.dur / 2)), { volume: 0.55, ai: { generated: true, runId, reason: 'Whoosh ở chuyển cảnh' } }))
        say(0.8, `Thêm whoosh ở ${cuts.length} chuyển cảnh`)
      } catch (e) {
        warn(`Không tạo được SFX: ${(e as Error).message.slice(0, 120)}`)
      }
    }
  }

  // hiệu ứng phủ theo kiểu edit
  const fxTracks = (style.effects.overlays ?? [])
    .filter((o) => o.intensity > 0)
    .map((o) => {
      const tr = createTrack('effect', 'effect', `Hiệu ứng: ${EFFECT_LABEL[o.effect] ?? o.effect}`)
      const fx = createEffectClip(o.effect, 0, total)
      fx.intensity = o.intensity
      fx.ai = { generated: true, runId, reason: `Hiệu ứng của kiểu "${style.name}"` }
      tr.clips.push(fx)
      return tr
    })

  project.tracks = [main, overlay, ...fxTracks, titleTrack, ...directionTracks, sfxTrack, musicTrack].filter((tr) => tr.clips.length > 0 || tr.role === 'main')
  if (brand) project.settings.brandId = brand.id
  const now = new Date().toISOString()
  project.schemaVersion = SCHEMA_VERSION
  project.createdAt = startedAt
  project.updatedAt = now
  project.style = { id: style.id, name: style.name, version: style.version }
  project.source = { mediaFolders: req.mediaFolders, voicePaths: [] }
  const used = new Set(main.clips.map((c) => ('assetId' in c ? c.assetId : '')))
  project.generation = {
    runId,
    startedAt,
    finishedAt: now,
    styleId: style.id,
    styleVersion: style.version,
    providers: { llm: story ? `claude (${claude?.model || DEFAULT_CLAUDE_MODEL})` : 'motion-heuristic', vision: claude ? 'claude' : 'none', asr: 'none', tts: 'none', footage: 'local' },
    warnings,
    stats: {
      scenes: 0,
      shots: main.clips.length,
      generatedFootage: 0,
      placeholders: 0,
      durationSec: Math.round(total / 1e4) / 100,
      localAssets: assets.length,
      described: clips.filter((c) => c.subject).length,
      analyzedVideos: [...motions.values()].filter(Boolean).length,
      beatSync: beats.length ? 1 : 0,
      clipsUsed: used.size,
    },
  }
  if (topic) project.generation.topic = topic
  const integrity = validateProjectIntegrity(project)
  for (const e of integrity.errors) warn(`Lỗi dữ liệu: ${e}`)
  stage = 'done'
  say(1, `Xong: ${main.clips.length} cảnh từ ${used.size}/${visuals.length} clip${topic ? ` · chủ đề "${topic}"` : ''}`)
  return { project, warnings }
}
