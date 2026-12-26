/**
 * TẠO VOICE AI THEO TỪNG CÂU — dùng chung cho trang "Kịch bản & Voice" và bước Voice AI của bộ não.
 *  - Mỗi câu một file trong thư mục voice AI (vd 03_Voice/AI), ghi vào `voice-ai.json`.
 *  - Câu đã có (cùng chữ) → dùng lại, không gọi TTS (đỡ tiền & thời gian). `force` = tạo lại.
 *  - Đo đoạn có tiếng (bỏ im lặng đầu/cuối) để ghép sát câu trước/sau.
 *  - 0.6: cảm xúc từng câu (khoá cache = chữ + cách đọc; câu không chỉ định cảm xúc giữ khoá cũ), tạo 3 câu cùng lúc
 *    (giữ đúng thứ tự), file âm thanh + manifest ghi kiểu tạm → đổi tên (hai lượt tạo cùng lúc không giẫm nhau).
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { renameRetry } from '../../fs-retry'
import { basename, dirname, join, resolve } from 'node:path'
import { spreadWords, VOICE_AI_MANIFEST, VoiceAiManifestSchema, voiceCacheKey, voiceKey, type VoiceAiItem, type VoiceAiManifest } from '@shared/brain/voice-ai'
import type { TtsProvider } from '@shared/schema/settings'
import type { VoiceEmotion } from '@shared/tts-voices'
import type { TtsClient, TtsOptions } from '../../ai/providers/types'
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

/** Ghi manifest kiểu tạm → đổi tên (tên tạm riêng mỗi lần ghi — hai lượt ghi cùng lúc không đè file tạm của nhau) */
export async function writeVoiceManifest(dir: string, m: VoiceAiManifest): Promise<void> {
  await mkdir(dir, { recursive: true })
  const tmp = join(dir, `.${VOICE_AI_MANIFEST}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`)
  try {
    await writeFile(tmp, JSON.stringify(m, null, 2), 'utf8')
    await renameRetry(tmp, join(dir, VOICE_AI_MANIFEST))
  } catch (e) {
    await rm(tmp, { force: true })
    throw e
  }
}

/** Khoá theo thư mục (trong tiến trình): mỗi lần sửa manifest đọc–sửa–ghi trọn vẹn, không xen nhau */
const dirLocks = new Map<string, Promise<void>>()
async function withDirLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const k = resolve(dir)
  const prev = dirLocks.get(k) ?? Promise.resolve()
  let release!: () => void
  const chain = prev.then(() => new Promise<void>((r) => (release = r)))
  dirLocks.set(k, chain)
  await prev
  try {
    return await fn()
  } finally {
    release()
    if (dirLocks.get(k) === chain) dirLocks.delete(k)
  }
}

/** Ghi một câu vừa tạo vào manifest MỚI NHẤT trên đĩa (lượt tạo khác có thể vừa ghi): thay bản cũ cùng chữ + cùng cách đọc */
async function commitVoiceItem(dir: string, item: VoiceAiItem, meta: { engine: string; voice: string; cfg?: TtsProvider; keepOld?: boolean }): Promise<VoiceAiManifest> {
  return withDirLock(dir, async () => {
    const m = await readVoiceManifest(dir)
    const slot = voiceCacheKey(item)
    // xoá file cũ do app tạo của cùng câu + cùng cách đọc
    if (!meta.keepOld) for (const old of m.items) if (voiceCacheKey(old) === slot && old.file !== item.file) await rm(join(dir, old.file), { force: true })
    m.items = [...m.items.filter((it) => voiceCacheKey(it) !== slot), item]
    m.engine = meta.engine
    m.voice = meta.voice
    if (meta.cfg) m.tts = meta.cfg
    await writeVoiceManifest(dir, m)
    return m
  })
}

/** Độ dài + đoạn có tiếng của file (giải mã 16 kHz, khung 20 ms) */
export async function speechBounds(bins: FfmpegBins, path: string): Promise<{ durationSec: number; speech: [number, number]; /** (0.12) quãng lặng giữa lời, từ 0,16 s */ gaps?: [number, number][]; /** (0.13) cả chỗ nghỉ ngắn, từ 0,08 s: để chốt mốc chữ ở dấu phẩy */ rests?: [number, number][] }> {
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
  // ngưỡng thấp hơn đầu/cuối câu để không cắt vào phụ âm nhẹ
  const quiet = Math.max(120, peak * 0.03)
  const rests: [number, number][] = []
  let from = -1
  for (let i = first; i <= last; i++) {
    if (rms[i] < quiet) {
      if (from < 0) from = i
    } else if (from >= 0) {
      if (i - from >= 4) rests.push([r3(from * 0.02), r3(i * 0.02)])
      from = -1
    }
  }
  return { durationSec: r3(dur), speech: [r3(Math.max(0, first * 0.02 - 0.04)), r3(Math.min(dur, (last + 1) * 0.02 + 0.06))], gaps: rests.filter(([a, b]) => b - a >= 0.159), rests }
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
  /** cảm xúc giọng đọc; không có / 'auto' = không chỉ định (dùng lại bản đã có của câu, kể cả bản có cảm xúc) */
  emotion?: VoiceEmotion
  /** câu trước / sau — ElevenLabs giữ ngữ điệu liền mạch (không vào khoá cache) */
  previousText?: string
  nextText?: string
}

/** số câu gọi TTS cùng lúc */
export const VOICE_CONCURRENCY = 3

const emotionOf = (ln: VoiceLineIn): VoiceEmotion | undefined => (ln.emotion && ln.emotion !== 'auto' ? ln.emotion : undefined)

/** Tuỳ chọn đọc gửi TTS (undefined khi không có gì — engine cũ không đổi) */
export function ttsOptionsOf(ln: VoiceLineIn): TtsOptions | undefined {
  const emotion = emotionOf(ln)
  const o: TtsOptions = {
    ...(emotion ? { emotion } : {}),
    ...(ln.previousText?.trim() ? { previousText: ln.previousText } : {}),
    ...(ln.nextText?.trim() ? { nextText: ln.nextText } : {}),
  }
  return Object.keys(o).length ? o : undefined
}

/**
 * Cách đọc của câu cho khoá cache: '' khi không chỉ định cảm xúc (khoá cũ — dự án cũ dùng lại, không tạo lại);
 * có cảm xúc → `TtsClient.style()` (model + cảm xúc + thông số giọng) hoặc tên cảm xúc nếu engine không có style().
 */
export function voiceStyle(tts: Pick<TtsClient, 'style'> | null | undefined, ln: VoiceLineIn): string {
  const emotion = emotionOf(ln)
  if (!emotion) return ''
  return tts?.style?.(ln.text, ttsOptionsOf(ln)) || emotion
}

/**
 * Bản đã tạo dùng lại được: cùng chữ (+ cùng giọng nếu sameVoiceOnly) và
 *  - không chỉ định cảm xúc → ưu tiên bản không cảm xúc, không có thì bản mới nhất;
 *  - có cảm xúc → đúng cách đọc (chỉ dùng lại, không có TTS → khớp tên cảm xúc).
 */
function findReusable(items: VoiceAiItem[], key: string, style: string, o: GenerateVoicesOpts, engine: string, voice: string): VoiceAiItem | undefined {
  const same = items.filter((it) => it.key === key && (!o.sameVoiceOnly || (it.engine === engine && it.voice === voice)))
  if (!style) return same.find((it) => !it.style) ?? same[same.length - 1]
  if (o.tts) return same.find((it) => it.style === style)
  const emo = style.split('|')[0]
  return same.find((it) => (it.style ?? '').split('|')[0] === emo)
}

/** Chạy fn cho từng phần tử, tối đa `limit` cùng lúc; lỗi / huỷ → dừng nhận việc mới, chờ việc đang chạy xong rồi ném lỗi */
async function runPool<T>(list: T[], limit: number, fn: (x: T) => Promise<void>, signal?: AbortSignal): Promise<void> {
  let next = 0
  let stop = false
  const worker = async (): Promise<void> => {
    while (!stop && next < list.length) {
      if (signal?.aborted) {
        stop = true
        throw new Error('Đã huỷ')
      }
      const x = list[next++]
      try {
        await fn(x)
      } catch (e) {
        stop = true
        throw e
      }
    }
  }
  const res = await Promise.allSettled(Array.from({ length: Math.min(limit, list.length) }, worker))
  const bad = res.find((r): r is PromiseRejectedResult => r.status === 'rejected')
  if (bad) throw bad.reason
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
  /** (0.10) không xoá file giọng cũ của cùng câu — video đã dựng / dự án CapCut còn trỏ tới */
  keepOld?: boolean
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

/**
 * Tạo (hoặc dùng lại) voice cho từng câu — tối đa VOICE_CONCURRENCY câu cùng lúc, kết quả + onItem giữ đúng thứ tự câu.
 * Mỗi câu xong ghi ngay vào manifest (huỷ giữa chừng vẫn giữ phần đã xong).
 */
export async function generateVoices(lines: VoiceLineIn[], o: GenerateVoicesOpts): Promise<GenerateVoicesResult> {
  let manifest = await readVoiceManifest(o.dir)
  const n = lines.length
  const items: (VoiceAiItem | null)[] = new Array<VoiceAiItem | null>(n).fill(null)
  const errOf: (string | undefined)[] = new Array<string | undefined>(n)
  const done: boolean[] = new Array<boolean>(n).fill(false)
  let created = 0
  let reused = 0
  const engine = o.tts ? engineOf(o.tts) : ''
  const voice = o.tts?.voice ?? ''

  // báo onItem theo đúng thứ tự câu (câu sau xong trước thì chờ câu trước)
  let emitted = 0
  const flush = (): void => {
    while (emitted < n && done[emitted]) {
      o.onItem?.(emitted, n, items[emitted], errOf[emitted])
      emitted++
    }
  }

  // 1) dùng lại / bỏ qua / cần tạo (câu trùng chữ + cách đọc trong cùng lượt → tạo một lần, câu sau dùng lại)
  const jobs: { i: number; key: string; style: string }[] = []
  const firstBySlot = new Map<string, number>()
  const dups = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    if (o.signal?.aborted) throw new Error('Đã huỷ')
    const ln = lines[i]
    const key = voiceKey(ln.text)
    if (!key) {
      done[i] = true
      continue
    }
    const style = voiceStyle(o.tts, ln)
    const have = findReusable(manifest.items, key, style, o, engine, voice)
    if (have && !o.force) {
      items[i] = have
      reused++
      done[i] = true
      continue
    }
    if (!o.tts) {
      done[i] = true
      continue
    }
    const slot = voiceCacheKey({ key, style })
    const first = firstBySlot.get(slot)
    if (first !== undefined) {
      dups.set(first, [...(dups.get(first) ?? []), i])
      continue
    }
    firstBySlot.set(slot, i)
    jobs.push({ i, key, style })
  }
  flush()

  // 2) gọi TTS, tối đa VOICE_CONCURRENCY câu cùng lúc
  const tts = o.tts
  if (tts && jobs.length) {
    // tạo thư mục một lần; các câu chờ cùng một promise → gọi TTS đúng thứ tự câu (lỗi thì báo theo từng câu như trước)
    const dirReady = mkdir(o.dir, { recursive: true })
    dirReady.catch(() => undefined)
    await runPool(
      jobs,
      VOICE_CONCURRENCY,
      async ({ i, key, style }) => {
        const ln = lines[i]
        const emotion = emotionOf(ln)
        const h = createHash('sha1').update(`${key}|${style}|${engine}|${voice}|${Date.now()}|${i}|${Math.random()}`).digest('hex').slice(0, 8)
        const name = `${slug(ln.lineId ?? ln.scene ?? 'cau') || 'cau'}-${h}`
        // TTS ghi vào file tạm (.tmp-…, bộ quét bỏ qua file ẩn) → đo xong mới đổi tên thành file thật
        const tmpBase = join(o.dir, `.tmp-${name}`)
        let renamed: string | null = null
        try {
          await dirReady
          const r = await tts.synthesize(ln.text, tmpBase, o.signal, ttsOptionsOf(ln))
          const b = await speechBounds(o.bins, r.path)
          const tmpName = basename(r.path)
          let final = r.path
          if (resolve(dirname(r.path)) === resolve(o.dir) && tmpName.startsWith('.tmp-')) {
            final = join(o.dir, tmpName.slice('.tmp-'.length))
            await renameRetry(r.path, final)
            renamed = final
          }
          const words = r.words?.length ? r.words.map((w) => ({ t: w.text, s: r3(w.start), e: r3(w.end) })) : spreadWords(ln.text, b.speech[0], b.speech[1])
          const item: VoiceAiItem = {
            key,
            text: ln.text,
            file: basename(final),
            durationSec: b.durationSec,
            speech: b.speech,
            words,
            engine,
            voice,
            ...(emotion ? { emotion } : {}),
            ...(style ? { style } : {}),
            ...(ln.lineId ? { lineId: ln.lineId } : {}),
            ...(ln.scene ? { scene: ln.scene } : {}),
            createdAt: new Date().toISOString(),
          }
          manifest = await commitVoiceItem(o.dir, item, { engine, voice, cfg: o.cfg, keepOld: o.keepOld })
          items[i] = item
          created++
        } catch (e) {
          await cleanupTmp(o.dir, `.tmp-${name}`)
          if (renamed) await rm(renamed, { force: true })
          if (o.signal?.aborted) throw e
          errOf[i] = (e as Error).message.split('\n')[0].slice(0, 200)
        }
        done[i] = true
        for (const d of dups.get(i) ?? []) {
          items[d] = items[i]
          errOf[d] = errOf[i]
          if (items[i]) reused++
          done[d] = true
        }
        flush()
      },
      o.signal,
    )
  }
  const errors = lines.flatMap((ln, i) => (errOf[i] ? [`«${ln.text.slice(0, 40)}»: ${errOf[i]}`] : []))
  return { items, errors, created, reused, manifest }
}

/** Xoá file tạm của một câu (TTS lỗi / huỷ giữa chừng) */
async function cleanupTmp(dir: string, prefix: string): Promise<void> {
  try {
    for (const f of await readdir(dir)) if (f.startsWith(prefix)) await rm(join(dir, f), { force: true })
  } catch {
    /* thư mục chưa có */
  }
}
