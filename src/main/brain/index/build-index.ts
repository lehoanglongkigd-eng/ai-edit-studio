/**
 * DỰNG TRÍ NHỚ MEDIA (MediaIndex) cho một thư mục dự án:
 *   đọc thông tin file → Mắt Thần → vai trò → nhận lời file host (ASR v2) → chia shot → nhật ký hình (Haiku).
 * Mọi dịch vụ nặng được tiêm vào (có cache ở phía gọi) → test chạy được bằng dịch vụ giả.
 */
import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { basename, dirname, relative, resolve } from 'node:path'
import { codesInText, fileNameCodes } from '@shared/brain/codes'
import type { IgnoredFile, MediaEntry, MediaIndex, MediaRole, Shot, TranscriptChunk } from '@shared/brain/media-index'
import type { ProbeResult } from '@shared/ipc'
import type { AssetEye } from '@shared/schema/project'
import { mapLimit } from '../../media/probe'
import { decideRole, folderRole } from './roles'
import { imageShot, logImages, logVideoShots, type ShotLogDeps } from './shot-log'
import { eyeShotType, faceBandOf, heuristicShots, rawShots, type AnalysisLike } from './shots'

export const INDEX_VERSION = 1

export interface IndexServices {
  probe(path: string): Promise<ProbeResult>
  analyze?(path: string): Promise<AnalysisLike>
  eye?(path: string, kind: 'video' | 'image', durationSec?: number): Promise<AssetEye | null>
  /** tỉ lệ thời gian có tiếng nói (0..1) — dùng khi không có Mắt Thần */
  speechRatio?(path: string): Promise<number>
  /** nhận lời một file host (ASR v2, đã có cache ở phía gọi) */
  transcribe?(path: string, durationSec: number): Promise<TranscriptChunk[]>
  /** nhật ký hình bằng Claude Haiku (null = chỉ heuristic) */
  shotLog?: ShotLogDeps | null
  onProgress?(progress: number, message: string): void
  warn?(message: string): void
  signal?: AbortSignal
}

export interface BuildIndexInput {
  /** thư mục gốc dự án (để đọc vai trò theo thư mục) */
  root?: string
  files: string[]
  ignored: IgnoredFile[]
  overrides?: Record<string, MediaRole>
  knownCodes?: string[]
  /** chỉ đọc nhanh (thẻ "AI hiểu được"): không nhận lời, không chia shot, không gọi AI */
  quick?: boolean
}

export async function mediaIdOf(path: string): Promise<string> {
  const st = await stat(path).catch(() => null)
  return createHash('sha1')
    .update(`${resolve(path)}|${st?.size ?? 0}|${st?.mtimeMs ?? 0}`)
    .digest('hex')
    .slice(0, 10)
}

const sec = (us?: number): number | undefined => (us != null ? Math.round((us / 1e6) * 1000) / 1000 : undefined)

export function indexHash(media: MediaEntry[]): string {
  return createHash('sha1')
    .update(`v${INDEX_VERSION}|` + media.map((m) => `${m.id}:${m.role}:${m.transcript?.length ?? 0}:${m.shots?.length ?? 0}`).join(','))
    .digest('hex')
    .slice(0, 16)
}

function describe(m: MediaEntry): string | undefined {
  const parts = [...new Set((m.shots ?? []).map((s) => s.summary).filter(Boolean))]
  const d = parts.join(' · ')
  return d ? d.slice(0, 300) : undefined
}

export async function buildMediaIndex(input: BuildIndexInput, svc: IndexServices): Promise<MediaIndex> {
  const say = (p: number, m: string): void => svc.onProgress?.(Math.max(0, Math.min(1, p)), m)
  const check = (): void => {
    if (svc.signal?.aborted) throw new Error('Đã huỷ')
  }
  const ignored = [...input.ignored]
  const files = [...new Set(input.files.map((f) => resolve(f)))]
  const known = input.knownCodes ?? []

  // ── 1. đọc thông tin file ──
  let done = 0
  const probed = await mapLimit(files, 4, async (p) => {
    check()
    try {
      const pr = await svc.probe(p)
      return { pr, id: await mediaIdOf(p) }
    } catch (e) {
      ignored.push({ path: p, reason: `không đọc được: ${(e as Error).message.split('\n')[0]}` })
      return null
    } finally {
      done++
      say((done / Math.max(1, files.length)) * 0.15, `Đọc media ${done}/${files.length}`)
    }
  })
  const entries: { pr: ProbeResult; id: string; eye: AssetEye | null; speech?: number }[] = probed.filter((x): x is { pr: ProbeResult; id: string } => x !== null).map((x) => ({ ...x, eye: null }))

  // ── 2. Mắt Thần / tiếng nói ──
  done = 0
  const root = input.root ? resolve(input.root) : null
  const relDirOf = (p: string): string => (root ? relative(root, dirname(p)) : '')
  await mapLimit(entries, 2, async (e) => {
    check()
    const k = e.pr.kind
    if ((k === 'video' || k === 'image') && svc.eye && !input.quick) {
      e.eye = await svc.eye(e.pr.path, k, sec(e.pr.meta.duration)).catch(() => null)
    }
    if (k === 'video' && e.pr.meta.hasAudio && svc.speechRatio && (!e.eye || e.eye.speech == null)) {
      e.speech = await svc.speechRatio(e.pr.path).catch(() => undefined)
    }
    // file âm thanh ngoài thư mục nhạc/sfx: có nhiều tiếng nói → có thể là file thu giọng đọc (voice)
    const dirRole = folderRole(relDirOf(e.pr.path))
    if (k === 'audio' && svc.speechRatio && dirRole !== 'music' && dirRole !== 'sfx' && (sec(e.pr.meta.duration) ?? 0) <= 900) {
      e.speech = await svc.speechRatio(e.pr.path).catch(() => undefined)
    }
    done++
    say(0.15 + (done / Math.max(1, entries.length)) * 0.15, `Mắt Thần xem ${done}/${entries.length}`)
  })

  // ── 3. vai trò ──
  const media: MediaEntry[] = entries.map((e) => {
    const p = e.pr.path
    const relDir = relDirOf(p)
    const name = basename(p)
    const dec = decideRole({
      name,
      kind: e.pr.kind,
      relDir: relDir.startsWith('..') ? '' : relDir,
      durationSec: sec(e.pr.meta.duration),
      hasAudio: e.pr.meta.hasAudio,
      eye: e.eye,
      speechRatio: e.speech,
      override: input.overrides?.[p],
    })
    const eyeText = e.eye?.text?.slice(0, 12)
    return {
      id: e.id,
      path: p,
      name,
      kind: e.pr.kind,
      role: dec.role,
      roleWhy: dec.why,
      ...(e.pr.meta.duration != null ? { durationSec: sec(e.pr.meta.duration) } : {}),
      ...(e.pr.meta.width ? { width: e.pr.meta.width } : {}),
      ...(e.pr.meta.height ? { height: e.pr.meta.height } : {}),
      hasAudio: e.pr.meta.hasAudio,
      ...(e.pr.kind === 'video' && e.pr.meta.codec ? { codec: e.pr.meta.codec } : {}),
      ...(e.pr.kind === 'video' && e.pr.meta.fps ? { fps: e.pr.meta.fps } : {}),
      ...(e.eye ? { eyeRole: e.eye.role } : {}),
      ...(eyeText?.length ? { eyeText } : {}),
      ...(e.eye?.faceBox ? { faceBox: e.eye.faceBox } : {}),
      codes: [...new Set([...fileNameCodes(name, known), ...(eyeText?.length ? codesInText(eyeText.join(' '), known) : [])])],
    } satisfies MediaEntry
  })
  if (input.quick) return { v: 1, media, ignored, hash: indexHash(media) }

  // ── 4. nhận lời file host + file voice ──
  const hosts = media.filter((m) => (m.role === 'host' || m.role === 'voice') && m.hasAudio)
  if (svc.transcribe) {
    for (let i = 0; i < hosts.length; i++) {
      check()
      const m = hosts[i]
      say(0.3 + (i / Math.max(1, hosts.length)) * 0.4, `Nghe lời ${m.role === 'voice' ? 'voice' : 'host'} ${i + 1}/${hosts.length}: ${m.name}`)
      try {
        m.transcript = await svc.transcribe(m.path, m.durationSec ?? 0)
      } catch (e) {
        if (svc.signal?.aborted) throw e
        svc.warn?.(`Không nhận được lời ${m.name}: ${(e as Error).message.split('\n')[0]}`)
        m.transcript = []
      }
    }
  }

  // ── 5. chia shot + nhật ký hình ──
  const vids = media.filter((m) => m.kind === 'video' && m.role !== 'music' && m.role !== 'sfx' && m.role !== 'voice')
  let errors = 0
  done = 0
  await mapLimit(vids, 4, async (m) => {
    check()
    const raw = svc.analyze ? rawShots(await svc.analyze(m.path).catch(() => ({ step: 0.5, duration: m.durationSec ?? 0, scores: [], cuts: [] })), m.durationSec) : rawShots({ step: 0.5, duration: m.durationSec ?? 0, scores: [], cuts: [] }, m.durationSec)
    const host = m.role === 'host'
    const fb = faceBandOf(m.faceBox)
    let shots: Shot[]
    if (svc.shotLog) {
      const r = await logVideoShots(svc.shotLog, { id: m.id, path: m.path, name: m.name, portrait: (m.height ?? 0) > (m.width ?? 1), host, faceBand: fb }, raw)
      if (r.error) errors++
      shots = r.shots
    } else shots = heuristicShots(m.id, raw, { host, people: host || (m.eyeRole === 'person' || m.eyeRole === 'talking'), faceBand: fb, type: eyeShotType(m.eyeRole) })
    m.shots = shots
    for (const s of shots) for (const c of s.codes) if (!m.codes.includes(c)) m.codes.push(c)
    m.description = describe(m)
    done++
    say(0.7 + (done / Math.max(1, vids.length)) * 0.25, `Xem hình ${done}/${vids.length}: ${m.name}`)
  })
  // ảnh tĩnh
  const imgs = media.filter((m) => m.kind === 'image')
  if (imgs.length) {
    const r = svc.shotLog ? await logImages(svc.shotLog, imgs.map((m) => ({ id: m.id, path: m.path, name: m.name }))) : { logs: new Map(), error: undefined }
    if (r.error) errors++
    for (const m of imgs) {
      const log = r.logs.get(m.id)
      const eyePeople = m.eyeRole === 'person' || m.eyeRole === 'talking'
      const shot = imageShot(m.id, log, m.eyeRole === 'graphic' ? 'graphic' : eyePeople ? 'other' : 'product-closeup')
      if (!log && eyePeople) shot.people = true
      m.shots = [shot]
      for (const c of shot.codes) if (!m.codes.includes(c)) m.codes.push(c)
      if (log?.summary) m.description = log.summary
      // ảnh người (theo nhật ký AI) → không dùng làm ảnh tĩnh
      if (m.role === 'product' && shot.people && log && !log.clean) {
        m.role = 'unknown'
        m.roleWhy = 'ảnh có người — không dùng làm ảnh tĩnh'
      }
    }
  }
  if (errors) svc.warn?.(`Nhật ký hình AI lỗi ở ${errors} lần gọi — dùng phân tích cơ bản cho phần đó.`)
  say(1, 'Đã hiểu toàn bộ source')
  return { v: 1, media, ignored, hash: indexHash(media) }
}

/** Tóm tắt vai trò (thẻ "AI hiểu được") */
export function roleCounts(idx: MediaIndex): Record<MediaRole, number> {
  const c: Record<MediaRole, number> = { host: 0, voice: 0, broll: 0, product: 0, music: 0, sfx: 0, reference: 0, logo: 0, unknown: 0 }
  for (const m of idx.media) c[m.role]++
  return c
}
