/**
 * TẠO VOICE AI THEO TỪNG CÂU — dùng chung cho trang "Kịch bản & Voice" và bước Voice AI của bộ não.
 *  - Mỗi câu một file trong thư mục voice AI (vd 03_Voice/AI), ghi vào `voice-ai.json`.
 *  - Câu đã có (cùng chữ) → dùng lại, không gọi TTS (đỡ tiền & thời gian). `force` = tạo lại.
 *  - Đo đoạn có tiếng (bỏ im lặng đầu/cuối) để ghép sát câu trước/sau.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { spreadWords, VOICE_AI_MANIFEST, VoiceAiManifestSchema, voiceKey, type VoiceAiItem, type VoiceAiManifest } from '@shared/brain/voice-ai'
import type { TtsProvider } from '@shared/schema/settings'
import type { TtsClient } from '../../ai/providers/types'
import { decodePcmMono, type FfmpegBins } from '../../media/ffmpeg'

const r3 = (v: number): number => Math.round(v * 1000) / 1000

/** Engine ngắn gọn từ id của TtsClient: "system-tts:darwin" → "system-tts" */
export const engineOf = (tts: Pick<TtsClient, 'id'>): string => tts.id.split(':')[0]

export async function readVoiceManifest(dir: string): Promise<VoiceAiManifest> {
  try {
    const raw = JSON.parse(await readFile(join(dir, VOICE_AI_MANIFEST), 'utf8')) as unknown
    const m = VoiceAiManifestSchema.safeParse(raw)
    if (m.success) return { ...m.data, items: m.data.items.filter((it) => existsSync(join(dir, it.file))) }
  } catch {
    /* chưa có / hỏng → làm lại */
  }
  return { v: 1, items: [] }
}

export async function writeVoiceManifest(dir: string, m: VoiceAiManifest): Promise<void> {
  await mkdir(dir, { recursive: true })
  const tmp = join(dir, `${VOICE_AI_MANIFEST}.tmp`)
  await writeFile(tmp, JSON.stringify(m, null, 2), 'utf8')
  await rename(tmp, join(dir, VOICE_AI_MANIFEST))
}

/** Độ dài + đoạn có tiếng của file (giải mã 16 kHz, khung 20 ms) */
export async function speechBounds(bins: FfmpegBins, path: string): Promise<{ durationSec: number; speech: [number, number] }> {
  const SR = 16000
  const pcm = await decodePcmMono(bins, path, SR)
  const dur = pcm.length / SR
  const F = SR / 50
  const rms: number[] = []
  let peak = 0
  for (let i = 0; i + F <= pcm.length; i += F) {
    let s = 0
    for (let k = i; k < i + F; k++) s += pcm[k] * pcm[k]
    const v = Math.sqrt(s / F)
    rms.push(v)
    if (v > peak) peak = v
  }
  const th = Math.max(250, peak * 0.06)
  const first = rms.findIndex((v) => v >= th)
  let last = -1
  for (let i = rms.length - 1; i >= 0; i--)
    if (rms[i] >= th) {
      last = i
      break
    }
  if (first < 0 || last < first) return { durationSec: r3(dur), speech: [0, r3(dur)] }
  return { durationSec: r3(dur), speech: [r3(Math.max(0, first * 0.02 - 0.04)), r3(Math.min(dur, (last + 1) * 0.02 + 0.06))] }
}

const slug = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 24)

export interface VoiceLineIn {
  text: string
  lineId?: string
  /** nhãn cảnh (đặt tên file cho dễ nhìn) */
  scene?: string
}

export interface GenerateVoicesOpts {
  dir: string
  /** null = chỉ dùng lại câu đã tạo, không tạo mới */
  tts: TtsClient | null
  /** cấu hình của giọng `tts` (ghi vào manifest để lần sau chọn sẵn) */
  cfg?: TtsProvider
  bins: FfmpegBins
  /** tạo lại cả câu đã có (đổi giọng / nghe chưa hay) */
  force?: boolean
  /** chỉ dùng lại câu đã có CÙNG giọng (mặc định: dùng lại bất kể giọng) */
  sameVoiceOnly?: boolean
  signal?: AbortSignal
  /** sau mỗi câu: item (null = lỗi / chưa có) */
  onItem?(i: number, total: number, item: VoiceAiItem | null, error?: string): void
}

export interface GenerateVoicesResult {
  items: (VoiceAiItem | null)[]
  errors: string[]
  created: number
  reused: number
  manifest: VoiceAiManifest
}

/** Tạo (hoặc dùng lại) voice cho từng câu; ghi manifest sau mỗi câu (huỷ giữa chừng vẫn giữ phần đã xong) */
export async function generateVoices(lines: VoiceLineIn[], o: GenerateVoicesOpts): Promise<GenerateVoicesResult> {
  const manifest = await readVoiceManifest(o.dir)
  const items: (VoiceAiItem | null)[] = []
  const errors: string[] = []
  let created = 0
  let reused = 0
  const engine = o.tts ? engineOf(o.tts) : ''
  const voice = o.tts?.voice ?? ''
  for (let i = 0; i < lines.length; i++) {
    if (o.signal?.aborted) throw new Error('Đã huỷ')
    const ln = lines[i]
    const key = voiceKey(ln.text)
    if (!key) {
      items.push(null)
      o.onItem?.(i, lines.length, null)
      continue
    }
    const have = manifest.items.find((it) => it.key === key && (!o.sameVoiceOnly || (it.engine === engine && it.voice === voice)))
    if (have && !o.force) {
      items.push(have)
      reused++
      o.onItem?.(i, lines.length, have)
      continue
    }
    if (!o.tts) {
      items.push(null)
      o.onItem?.(i, lines.length, null)
      continue
    }
    try {
      await mkdir(o.dir, { recursive: true })
      const h = createHash('sha1').update(`${key}|${engine}|${voice}|${Date.now()}`).digest('hex').slice(0, 8)
      const base = join(o.dir, `${slug(ln.lineId ?? ln.scene ?? 'cau') || 'cau'}-${h}`)
      const r = await o.tts.synthesize(ln.text, base, o.signal)
      const b = await speechBounds(o.bins, r.path)
      const words = r.words?.length ? r.words.map((w) => ({ t: w.text, s: r3(w.start), e: r3(w.end) })) : spreadWords(ln.text, b.speech[0], b.speech[1])
      const item: VoiceAiItem = {
        key,
        text: ln.text,
        file: basename(r.path),
        durationSec: b.durationSec,
        speech: b.speech,
        words,
        engine,
        voice,
        ...(ln.lineId ? { lineId: ln.lineId } : {}),
        ...(ln.scene ? { scene: ln.scene } : {}),
        createdAt: new Date().toISOString(),
      }
      // thay bản cũ của cùng câu (xoá file cũ do app tạo)
      for (const old of manifest.items.filter((it) => it.key === key)) if (old.file !== item.file) await rm(join(o.dir, old.file), { force: true })
      manifest.items = [...manifest.items.filter((it) => it.key !== key), item]
      manifest.engine = engine
      manifest.voice = voice
      if (o.cfg) manifest.tts = o.cfg
      await writeVoiceManifest(o.dir, manifest)
      items.push(item)
      created++
      o.onItem?.(i, lines.length, item)
    } catch (e) {
      if (o.signal?.aborted) throw e
      const msg = (e as Error).message.split('\n')[0].slice(0, 200)
      errors.push(`«${ln.text.slice(0, 40)}»: ${msg}`)
      items.push(null)
      o.onItem?.(i, lines.length, null, msg)
    }
  }
  return { items, errors, created, reused, manifest }
}
