/**
 * NHẬT KÝ HÌNH ("đôi mắt" rẻ): mỗi shot → một lưới khung hình → Claude Haiku 5.5 ghi lại
 * loại shot, mô tả ngắn, mã SP đọc được, có người không, mặt ở đâu, nhoè/tối/rung, khung hỏng.
 * Một lần gọi cho mỗi file video (≤ 12 shot/lần), ảnh tĩnh gom ≤ 8 ảnh/lần. Có cache theo file.
 * Lỗi/không có key → trả shot heuristic (app vẫn chạy được, chỉ kém thông minh hơn).
 */
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { ShotTypeSchema, type Shot, type ShotType } from '@shared/brain/media-index'
import { activeMeter, claudeClient, type UsageMeter } from '../claude/client'
import type { FfmpegBins } from '../../media/ffmpeg'
import { rangeSheet, stillThumb } from '../../media/sheets'
import { heuristicShots, type RawShot } from './shots'

export const SHOT_LOG_VERSION = 1
const MAX_SHOTS_PER_CALL = 12
const MAX_IMAGES_PER_CALL = 8

export type CacheFn = <T>(kind: string, src: string, extra: string, make: () => Promise<T>) => Promise<T>

export interface ShotLogDeps {
  bins: FfmpegBins
  apiKey: string | null
  /** mặc định claude-haiku-5-5 */
  model: string
  tmpDir: string
  cache?: CacheFn
  meter?: UsageMeter
  /** mã SP có trong kịch bản — giúp đọc mã trên bao bì */
  knownCodes?: string[]
  signal?: AbortSignal
}

const FaceBand = z.enum(['top', 'middle', 'bottom', 'none'])

const VideoLogSchema = z.object({
  shots: z.array(
    z.object({
      shot: z.number().int(),
      type: ShotTypeSchema,
      summary: z.string(),
      codes: z.array(z.string()),
      people: z.boolean(),
      faceBand: FaceBand,
      blur: z.boolean(),
      dark: z.boolean(),
      shaky: z.boolean(),
      badFrames: z.array(z.number().int()),
    }),
  ),
})
type VideoLog = z.infer<typeof VideoLogSchema>

const ImageLogSchema = z.object({
  images: z.array(
    z.object({
      image: z.number().int(),
      type: ShotTypeSchema,
      summary: z.string(),
      codes: z.array(z.string()),
      people: z.boolean(),
      /** ảnh nền trong/sạch, dùng được làm ảnh sản phẩm */
      clean: z.boolean(),
    }),
  ),
})
export type ImageLog = z.infer<typeof ImageLogSchema>['images'][number]

const TYPE_GUIDE = `Shot types:
- host: a presenter/host talking to camera (any framing)
- product-closeup: close or medium shot where a product/appliance is the main subject
- hands-demo: hands using/operating/demonstrating a product
- packaging: product box, label, packaging, unboxing
- lifestyle: people using products in a home/kitchen scene, not talking to camera
- screen-grab: screenshot of a phone/computer/app/livestream UI
- slate: clapperboard, a hand/paper showing scene/take numbers, or the camera pointing at the floor/nothing between takes
- graphic: designed graphic, poster, banner, text card, logo artwork
- other: anything else`

function codesLine(codes?: string[]): string {
  const c = (codes ?? []).filter(Boolean).slice(0, 40)
  return c.length ? `Known product codes in this project (match these spellings when you can read them): ${c.join(', ')}.` : ''
}

function usageOf(meter: UsageMeter | undefined, model: string, usage: unknown): void {
  const u = usage as Parameters<UsageMeter['add']>[1]
  meter?.add(model, u)
  const act = activeMeter()
  if (act && act !== meter) act.add(model, u)
}

const r2 = (v: number): number => Math.round(v * 100) / 100

/** Trừ các khoảng [a,b] trong `bad` khỏi các đoạn dùng được */
export function subtractRanges(ranges: [number, number][], bad: [number, number][], minLen = 0.6): [number, number][] {
  let cur = ranges.map((r) => [...r] as [number, number])
  for (const [ba, bb] of bad) {
    const next: [number, number][] = []
    for (const [a, b] of cur) {
      if (bb <= a || ba >= b) next.push([a, b])
      else {
        if (ba > a) next.push([a, ba])
        if (bb < b) next.push([bb, b])
      }
    }
    cur = next
  }
  return cur.filter(([a, b]) => b - a >= minLen).map(([a, b]) => [r2(a), r2(b)])
}

/** Số khung cho lưới một shot: ~1 khung / 1.5 giây, 3..6 */
export const framesForShot = (len: number): number => Math.max(3, Math.min(6, Math.round(len / 1.5)))

/** Gộp nhật ký AI vào shot thô */
export function mergeShotLog(mediaId: string, raw: RawShot[], times: number[][], log: VideoLog['shots']): Shot[] {
  return raw.map((r, i) => {
    const l = log.find((x) => x.shot === i + 1)
    const base = r.usable.length ? r.usable : r.out - r.in >= 0.6 ? ([[r.in, r.out]] as [number, number][]) : []
    if (!l) return { ...heuristicShots(mediaId, [r])[0], id: `${mediaId}#${i}` }
    const ts = times[i] ?? []
    const half = ts.length > 1 ? (ts[1] - ts[0]) / 2 : (r.out - r.in) / 2
    const bad: [number, number][] = l.badFrames
      .filter((k) => k >= 1 && k <= ts.length)
      .map((k) => [Math.max(r.in, ts[k - 1] - half), Math.min(r.out, ts[k - 1] + half)])
    const allBad = ts.length > 0 && l.badFrames.filter((k) => k >= 1 && k <= ts.length).length >= ts.length
    const usable = allBad || l.type === 'slate' ? [] : subtractRanges(base, bad)
    const q = r.score * (l.blur ? 0.6 : 1) * (l.dark || r.dark ? 0.6 : 1) * (l.shaky ? 0.8 : 1)
    return {
      id: `${mediaId}#${i}`,
      in: r.in,
      out: r.out,
      type: l.type,
      summary: l.summary.trim().slice(0, 240),
      codes: [...new Set(l.codes.map((c) => c.trim().toUpperCase()).filter((c) => c.length >= 2 && c.length <= 24))],
      quality: {
        score: Math.round(Math.min(1, Math.max(0, q)) * 1000) / 1000,
        ...(l.blur ? { blur: true } : {}),
        ...(l.dark || r.dark ? { dark: true } : {}),
        ...(l.shaky ? { shaky: true } : {}),
      },
      usable,
      faceBand: l.faceBand === 'none' ? null : l.faceBand,
      people: l.people,
      source: 'claude',
    } satisfies Shot
  })
}

function hashBounds(raw: RawShot[]): string {
  return raw.map((r) => `${r.in.toFixed(2)}-${r.out.toFixed(2)}`).join(',')
}

async function callVideoLog(deps: ShotLogDeps, name: string, sheets: { file: string; n: number; len: number }[], offset: number): Promise<VideoLog> {
  const client = claudeClient(deps.apiKey, { maxRetries: 2, timeout: 120_000 })
  const content: Array<{ type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg'; data: string } }> = []
  content.push({
    type: 'text',
    text: `You are the camera logger for a Vietnamese short-video editing app. Below are contact sheets of consecutive shots from the source file "${name}". Each sheet shows evenly spaced frames of ONE shot, read left to right, top to bottom (frame 1 is the first).

${TYPE_GUIDE}

${codesLine(deps.knownCodes)}

For every shot return: shot (number as labelled), type, summary (Vietnamese, at most 20 words: who/what is visible, which product, what action), codes (product model codes you can actually READ on screen, e.g. "A-004"; empty if none legible — never guess), people (any person visible), faceBand (vertical position of the main face: top / middle / bottom, or none), blur, dark, shaky, badFrames (frame numbers that are unusable: heavy motion blur, lens covered, black, camera being moved between setups, clapper/slate).`,
  })
  for (let i = 0; i < sheets.length; i++) {
    const s = sheets[i]
    content.push({ type: 'text', text: `Shot ${offset + i + 1} — ${s.n} frames over ${s.len.toFixed(1)} s` })
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: (await readFile(s.file)).toString('base64') } })
  }
  const msg = await client.messages.parse(
    {
      model: deps.model,
      max_tokens: 4000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'low', format: zodOutputFormat(VideoLogSchema) },
      messages: [{ role: 'user', content }],
    },
    { signal: deps.signal },
  )
  usageOf(deps.meter, msg.model, msg.usage)
  if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối ghi nhật ký hình')
  if (!msg.parsed_output) throw new Error('Nhật ký hình trả về không đúng định dạng')
  return msg.parsed_output
}

/**
 * Nhật ký hình của một file video. Không có key → shot heuristic.
 * `host` = file quay host (shot mặc định 'host' khi AI không chạy).
 */
export async function logVideoShots(
  deps: ShotLogDeps,
  media: { id: string; path: string; name: string; portrait: boolean; host?: boolean; faceBand?: Shot['faceBand'] },
  raw: RawShot[],
): Promise<{ shots: Shot[]; error?: string }> {
  const fallback = (): Shot[] => heuristicShots(media.id, raw, { host: media.host, people: media.host, faceBand: media.faceBand })
  if (!raw.length) return { shots: [] }
  if (!deps.apiKey) return { shots: fallback() }
  const run = async (): Promise<Shot[]> => {
    const dir = join(deps.tmpDir, `shotlog_${media.id}_${Date.now().toString(36)}`)
    await mkdir(dir, { recursive: true })
    try {
      const all: Shot[] = []
      for (let off = 0; off < raw.length; off += MAX_SHOTS_PER_CALL) {
        const part = raw.slice(off, off + MAX_SHOTS_PER_CALL)
        const sheets: { file: string; n: number; len: number }[] = []
        const times: number[][] = []
        for (let i = 0; i < part.length; i++) {
          const r = part[i]
          const n = framesForShot(r.out - r.in)
          const file = join(dir, `s${off + i}.jpg`)
          const rs = await rangeSheet(deps.bins, media.path, r.in, r.out, n, file, { portrait: media.portrait, signal: deps.signal })
          sheets.push({ file, n: rs.times.length, len: r.out - r.in })
          times.push(rs.times)
        }
        const log = await callVideoLog(deps, media.name, sheets, off)
        // số shot trong log đánh theo toàn file → đổi về chỉ số trong phần này
        const local = log.shots.map((s) => ({ ...s, shot: s.shot - off }))
        const merged = mergeShotLog(media.id, part, times, local).map((s, i) => ({ ...s, id: `${media.id}#${off + i}` }))
        all.push(...merged)
      }
      return all
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
  try {
    const shots = deps.cache
      ? await deps.cache<Shot[]>('shotlog', media.path, `v${SHOT_LOG_VERSION}|${deps.model}|${hashBounds(raw)}|${(deps.knownCodes ?? []).join(',')}`, run)
      : await run()
    return { shots }
  } catch (e) {
    if (deps.signal?.aborted) throw e
    return { shots: fallback(), error: (e as Error).message.split('\n')[0] }
  }
}

/** Nhật ký ảnh tĩnh (ảnh SP, logo, ảnh người…), gom nhiều ảnh mỗi lần gọi */
export async function logImages(deps: ShotLogDeps, items: { id: string; path: string; name: string }[]): Promise<{ logs: Map<string, ImageLog>; error?: string }> {
  const logs = new Map<string, ImageLog>()
  if (!items.length || !deps.apiKey) return { logs }
  let error: string | undefined
  for (let off = 0; off < items.length; off += MAX_IMAGES_PER_CALL) {
    const part = items.slice(off, off + MAX_IMAGES_PER_CALL)
    const run = async (): Promise<ImageLog[]> => {
      const dir = join(deps.tmpDir, `imglog_${Date.now().toString(36)}_${off}`)
      await mkdir(dir, { recursive: true })
      try {
        const content: Array<{ type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg'; data: string } }> = []
        content.push({
          type: 'text',
          text: `You are the media logger for a Vietnamese short-video editing app. Log each still image below.

${TYPE_GUIDE}

${codesLine(deps.knownCodes)}

For every image return: image (number as labelled), type, summary (Vietnamese, at most 20 words), codes (product model codes you can actually READ; never guess), people (any person visible), clean (true if it is a clean product photo/packshot usable full-screen in an ad).`,
        })
        for (let i = 0; i < part.length; i++) {
          const f = join(dir, `i${i}.jpg`)
          await stillThumb(deps.bins, part[i].path, f, deps.signal)
          content.push({ type: 'text', text: `Image ${i + 1} — file "${part[i].name}"` })
          content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: (await readFile(f)).toString('base64') } })
        }
        const client = claudeClient(deps.apiKey, { maxRetries: 2, timeout: 120_000 })
        const msg = await client.messages.parse(
          {
            model: deps.model,
            max_tokens: 3000,
            thinking: { type: 'adaptive' },
            output_config: { effort: 'low', format: zodOutputFormat(ImageLogSchema) },
            messages: [{ role: 'user', content }],
          },
          { signal: deps.signal },
        )
        usageOf(deps.meter, msg.model, msg.usage)
        if (msg.stop_reason === 'refusal' || !msg.parsed_output) throw new Error('Nhật ký ảnh không dùng được')
        return msg.parsed_output.images
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined)
      }
    }
    try {
      const key = part.map((p) => p.path).join('|')
      const res = deps.cache ? await deps.cache<ImageLog[]>('imglog', part[0].path, `v${SHOT_LOG_VERSION}|${deps.model}|${key}`, run) : await run()
      for (const l of res) {
        const it = part[l.image - 1]
        if (it) logs.set(it.id, { ...l, codes: [...new Set(l.codes.map((c) => c.trim().toUpperCase()).filter(Boolean))] })
      }
    } catch (e) {
      if (deps.signal?.aborted) throw e
      error = (e as Error).message.split('\n')[0]
    }
  }
  return { logs, error }
}

/** Shot của ảnh tĩnh (một shot 0..0) từ nhật ký ảnh */
export function imageShot(mediaId: string, log: ImageLog | undefined, fallbackType: ShotType = 'other'): Shot {
  return {
    id: `${mediaId}#0`,
    in: 0,
    out: 0,
    type: log?.type ?? fallbackType,
    summary: log?.summary ?? '',
    codes: log?.codes ?? [],
    quality: { score: log ? (log.clean ? 0.9 : 0.6) : 0.5 },
    usable: [],
    faceBand: null,
    people: log?.people ?? false,
    source: log ? 'claude' : 'heuristic',
  }
}
