/**
 * BƯỚC VOICE AI CỦA BỘ NÃO (sau khi khớp lần quay, trước khi dựng):
 *  câu chưa có tiếng nào (không lần quay host, không file voice) → dùng lại voice AI đã tạo ở trang
 *  Kịch bản & Voice (khớp theo chữ) hoặc tạo mới bằng TTS. Mỗi file thành một media `voice` + ứng viên
 *  điểm tuyệt đối → bộ não offline, agent Claude, trình dựng, nút đổi lần quay xử lý như file voice thu sẵn.
 *  Câu HOST mà phải để AI đọc thay → ghi lại để báo cáo "nên quay bổ sung".
 */
import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { MediaEntry, MediaIndex, TakeCandidate, TakeIndex } from '@shared/brain/media-index'
import { deliveryOf, type SpecLine } from '@shared/brain/script-spec'
import { spreadWords, VOICE_AI_SUBDIR, type VoiceAiItem } from '@shared/brain/voice-ai'
import type { TtsProvider } from '@shared/schema/settings'
import type { TtsClient } from '../../ai/providers/types'
import type { FfmpegBins } from '../../media/ffmpeg'
import { indexHash } from '../index/build-index'
import { folderNameRole } from '../index/roles'
import { deliveryPenalty } from '../index/take-index'
import { generateVoices, readVoiceManifest } from './generate'

const r2 = (v: number): number => Math.round(v * 100) / 100

/** Thư mục voice AI của dự án: <thư mục voice của dự án>/AI (chưa có thư mục voice → 03_Voice/AI) */
export function voiceAiDir(projectRoot: string): string {
  let voiceDir = '03_Voice'
  try {
    const dirs = readdirSync(projectRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
    voiceDir = dirs.find((n) => folderNameRole(n) === 'voice') ?? voiceDir
  } catch {
    /* thư mục chưa có */
  }
  return join(projectRoot, voiceDir, VOICE_AI_SUBDIR)
}

/** Các file voice AI đã ghi trong manifest (để bước quét không nghe lại bằng ASR — đã biết chữ & mốc) */
export async function voiceAiFiles(dir: string): Promise<Set<string>> {
  const m = await readVoiceManifest(dir)
  return new Set(m.items.map((it) => resolve(join(dir, it.file))))
}

/** File voice AI → media `voice` (transcript = đúng chữ đã đọc + mốc từng chữ) */
export function ttsMediaEntry(dir: string, it: VoiceAiItem): MediaEntry {
  const path = resolve(join(dir, it.file))
  const [s0, s1] = it.speech ?? [0, it.durationSec]
  const words = it.words?.length ? it.words : spreadWords(it.text, s0, s1)
  return {
    id: `ai${createHash('sha1').update(path).digest('hex').slice(0, 8)}`,
    path,
    name: it.file,
    kind: 'audio',
    role: 'voice',
    roleWhy: `voice AI app tạo (${it.voice || it.engine})`,
    durationSec: it.durationSec,
    hasAudio: true,
    codes: [],
    description: it.text.slice(0, 200),
    transcript: [{ in: s0, out: s1, text: it.text, words, flags: [] }],
    tts: { engine: it.engine, voice: it.voice },
  }
}

/** Ứng viên duy nhất của câu từ file voice AI (điểm 1, trừ phạt nếu câu là câu host) */
export function ttsCandidate(line: SpecLine, m: MediaEntry): TakeCandidate {
  const ch = m.transcript![0]
  const dp = deliveryPenalty(line, 'voice')
  return {
    takeId: `${m.id}@${ch.in.toFixed(2)}`,
    mediaId: m.id,
    kind: 'voice',
    in: r2(Math.max(0, ch.in - 0.04)),
    out: r2(Math.min(m.durationSec ?? ch.out + 0.1, ch.out + 0.1)),
    lineIds: [line.id],
    heard: line.text,
    coverage: 1,
    fluency: 1,
    complete: true,
    attempt: 1,
    attempts: 1,
    score: r2(1 - dp.penalty),
    flags: ['tts', ...(dp.flag ? [dp.flag] : []), ...(deliveryOf(line) === 'host' ? ['ai-for-host'] : [])],
  }
}

export interface VoiceStageInput {
  lines: SpecLine[]
  sceneOf(lineId: string): string | undefined
  index: MediaIndex
  takes: TakeIndex
  dir: string
  /** null / chế độ im lặng → chỉ dùng lại voice đã tạo, không tạo mới */
  tts: TtsClient | null
  /** cấu hình của giọng `tts` (ghi vào manifest) */
  cfg?: TtsProvider
  bins: FfmpegBins
  signal?: AbortSignal
  say?(progress: number, message: string): void
}

export interface VoiceStageResult {
  missing: number
  reused: number
  created: number
  /** câu HOST do AI đọc thay */
  aiForHost: string[]
  /** câu vẫn chưa có tiếng */
  still: string[]
  errors: string[]
}

/** Lấp tiếng cho câu chưa có nguồn: sửa `index` (thêm media voice AI) và `takes` tại chỗ */
export async function voiceAiStage(a: VoiceStageInput): Promise<VoiceStageResult> {
  const missing = a.lines.filter((l) => !(a.takes.lines[l.id]?.length) && l.text.trim())
  const res: VoiceStageResult = { missing: missing.length, reused: 0, created: 0, aiForHost: [], still: [], errors: [] }
  if (!missing.length) return res
  const r = await generateVoices(
    missing.map((l) => ({ text: l.text, lineId: l.id, scene: a.sceneOf(l.id) })),
    {
      dir: a.dir,
      tts: a.tts,
      cfg: a.cfg,
      bins: a.bins,
      signal: a.signal,
      onItem: (i, n, item, err) => a.say?.((i + 1) / n, err ? `Voice AI lỗi câu ${missing[i].id}: ${err}` : item ? `Voice AI ${i + 1}/${n}: ${missing[i].id}` : `Câu ${missing[i].id} chưa có tiếng`),
    },
  )
  res.reused = r.reused
  res.created = r.created
  res.errors = r.errors
  missing.forEach((l, i) => {
    const item = r.items[i]
    if (!item) {
      res.still.push(l.id)
      return
    }
    const m = ttsMediaEntry(a.dir, item)
    if (!a.index.media.some((x) => x.id === m.id)) a.index.media.push(m)
    a.takes.lines[l.id] = [ttsCandidate(l, m)]
    if (deliveryOf(l) === 'host') res.aiForHost.push(l.id)
  })
  a.index.hash = indexHash(a.index.media)
  return res
}
