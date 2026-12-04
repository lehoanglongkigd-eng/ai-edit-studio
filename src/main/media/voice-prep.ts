/**
 * CHUẨN BỊ VOICE — nhận cả file âm thanh lẫn VIDEO người dùng tự quay (có tiếng nói):
 *  1. tự nhận diện video/âm thanh, có giọng nói hay không (tỉ lệ có tiếng),
 *  2. tách tiếng khỏi video,
 *  3. (tuỳ chọn) tách giọng khỏi nhạc nền bằng lệnh ngoài (Demucs / audio-separator…),
 *  4. làm sạch: lọc ồn (RNNoise qua FFmpeg arnndn nếu có model, không thì afftdn), cắt tần thấp,
 *  5. rút gọn khoảng lặng dài (silenceremove — giữ lại một quãng nghỉ tự nhiên),
 *  6. cân âm lượng chuẩn (loudnorm −16 LUFS).
 * Kết quả cache theo (file + kích thước + thời gian sửa + tuỳ chọn).
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { renameRetry } from '../fs-retry'
import { basename, dirname, extname, join } from 'node:path'
import type { VoiceSourceInfo } from '@shared/ipc'
import type { FfmpegBins } from './ffmpeg'
import { decodePcmMono, runFfmpeg } from './ffmpeg'
import { probeMedia } from './probe'


export interface VoicePrepOptions {
  /** lọc ồn + cắt tần thấp */
  denoise: boolean
  /** rút gọn khoảng lặng dài hơn maxPauseSec */
  compactPauses: boolean
  /** khoảng lặng dài hơn mức này sẽ bị rút lại (giây) */
  maxPauseSec: number
  /** cân âm lượng chuẩn */
  normalize: boolean
  /** đường dẫn model RNNoise (.rnnn) — có thì lọc ồn bằng mạng nơ-ron, không thì afftdn */
  rnnoiseModel?: string | null
  /** tách giọng khỏi nhạc nền bằng lệnh ngoài: {in} {out} {outDir} */
  isolate?: { command: string; args: string[]; timeoutSec: number } | null
}

export type { VoiceSourceInfo }

export const DEFAULT_VOICE_PREP: VoicePrepOptions = { denoise: true, compactPauses: true, maxPauseSec: 0.7, normalize: true }

export interface PreparedVoice {
  /** file voice đã xử lý (m4a) */
  path: string
  source: string
  durationSec: number
  /** số giây khoảng lặng đã rút bớt */
  removedSec: number
  steps: string[]
}

export interface LevelStats {
  /** mức nền (ồn) dBFS — phân vị 10% */
  floorDb: number
  /** mức tiếng nói dBFS — phân vị 90% */
  speechDb: number
  /** ngưỡng tách lặng/có tiếng thích ứng theo từng file */
  thresholdDb: number
  /** tỉ lệ thời gian có tiếng */
  ratio: number
}

/** Thống kê mức âm theo cửa sổ 50 ms → ngưỡng lặng THÍCH ỨNG (không phụ thuộc độ ồn của từng bản thu) */
export function levelStats(pcm: Int16Array, rate: number, winSec = 0.05): LevelStats {
  const win = Math.max(1, Math.round(rate * winSec))
  const db: number[] = []
  for (let i = 0; i + win <= pcm.length; i += win) {
    let sum = 0
    for (let j = i; j < i + win; j++) sum += pcm[j] * pcm[j]
    db.push(Math.max(-90, 20 * Math.log10(Math.sqrt(sum / win) / 32768 + 1e-9)))
  }
  if (!db.length) return { floorDb: -90, speechDb: -90, thresholdDb: -60, ratio: 0 }
  const sorted = [...db].sort((a, b) => a - b)
  const q = (p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
  const floorDb = q(0.1)
  const speechDb = q(0.9)
  const span = speechDb - floorDb
  // tiếng nói phải nổi hơn nền ≥ 8 dB mới coi là có giọng
  if (span < 8) return { floorDb, speechDb, thresholdDb: speechDb + 1, ratio: 0 }
  const thresholdDb = Math.min(speechDb - 10, Math.max(floorDb + 6, floorDb + span * 0.3))
  const ratio = db.filter((d) => d > thresholdDb).length / db.length
  return { floorDb, speechDb, thresholdDb, ratio }
}

/** Nhận diện nhanh một nguồn voice (video hay âm thanh, có giọng nói không) */
export async function inspectVoiceSource(bins: FfmpegBins, path: string): Promise<VoiceSourceInfo> {
  const r = await probeMedia(bins, path)
  const durationSec = (r.meta.duration ?? 0) / 1e6
  if (!r.meta.hasAudio || durationSec <= 0) return { path, isVideo: r.kind === 'video', hasAudio: false, durationSec, speechRatio: 0 }
  const st = levelStats(await decodePcmMono(bins, path, 8000), 8000)
  return { path, isVideo: r.kind === 'video', hasAudio: true, durationSec, speechRatio: Math.round(st.ratio * 100) / 100 }
}

/** Bước 1: lọc ồn + cân âm lượng (chưa cắt lặng) */
export function cleanFilterChain(o: VoicePrepOptions, modelFile: string | null): string {
  const f: string[] = []
  if (o.denoise) {
    f.push('highpass=f=75')
    // RNNoise chạy ở 48 kHz; model gọi theo tên file vì ffmpeg chạy với cwd = thư mục model
    f.push(modelFile ? `arnndn=m=${modelFile}:mix=0.85` : 'afftdn=nf=-28:tn=1')
  }
  if (o.normalize) f.push('loudnorm=I=-16:TP=-1.5:LRA=11')
  f.push('aresample=48000')
  return f.join(',')
}

/** Bước 2: rút gọn khoảng lặng dài với ngưỡng thích ứng (dB) */
export function pauseFilter(o: VoicePrepOptions, thresholdDb: number): string {
  const keep = Math.max(0.15, Math.min(o.maxPauseSec * 0.5, 0.45))
  const th = `${thresholdDb.toFixed(1)}dB`
  return (
    `silenceremove=start_periods=1:start_threshold=${th}:start_silence=0.1:` +
    `stop_periods=-1:stop_duration=${o.maxPauseSec.toFixed(2)}:stop_threshold=${th}:stop_silence=${keep.toFixed(2)}`
  )
}

function cacheKey(src: string, size: number, mtime: number, o: VoicePrepOptions): string {
  const opt = JSON.stringify({ ...o, isolate: o.isolate ? [o.isolate.command, ...o.isolate.args] : null, v: 3 })
  return createHash('sha1').update(`${src}|${size}|${mtime}|${opt}`).digest('hex').slice(0, 12)
}

/** Tách giọng khỏi nhạc nền bằng công cụ ngoài (nếu cấu hình) → đường dẫn file giọng, hoặc file gốc */
async function isolateVocals(
  bins: FfmpegBins,
  input: string,
  outDir: string,
  name: string,
  o: VoicePrepOptions,
  steps: string[],
  tmp: string[],
  signal?: AbortSignal,
): Promise<string> {
  if (!o.isolate?.command) return input
  const wav = join(outDir, `${name}.tmp-in.wav`)
  const sepDir = join(outDir, `${name}.tmp-sep`)
  const sepOut = join(sepDir, 'vocals.wav')
  tmp.push(wav, sepDir)
  await mkdir(outDir, { recursive: true })
  await runFfmpeg(bins, ['-i', input, '-vn', '-ac', '2', '-ar', '44100', wav], { signal })
  await mkdir(sepDir, { recursive: true })
  const args = o.isolate.args.map((a) => a.replaceAll('{in}', wav).replaceAll('{out}', sepOut).replaceAll('{outDir}', sepDir))
  try {
    await runCommand(o.isolate.command, args, o.isolate.timeoutSec, signal)
    const vocals = existsSync(sepOut) ? sepOut : await findVocals(sepDir)
    if (vocals) {
      steps.push('tách giọng khỏi nhạc nền')
      return vocals
    }
    steps.push('⚠ lệnh tách giọng không tạo file giọng (vocals) — bỏ qua')
  } catch (e) {
    steps.push(`⚠ ${(e as Error).message.slice(0, 160)}`)
  }
  return input
}

/** Tìm file giọng mà công cụ tách tạo ra (Demucs: htdemucs/<tên>/vocals.wav; audio-separator: <tên>_(Vocals)_<model>.wav) */
async function findVocals(dir: string, depth = 0): Promise<string | null> {
  if (depth > 3) return null
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const files = entries.filter((e) => e.isFile() && /\.(wav|flac|mp3)$/i.test(e.name))
  const hit = files.find((e) => /vocal/i.test(e.name) && !/no[_ -]?vocal|instrument/i.test(e.name))
  if (hit) return join(dir, hit.name)
  for (const e of entries) if (e.isDirectory()) {
    const r = await findVocals(join(dir, e.name), depth + 1)
    if (r) return r
  }
  return null
}

function runCommand(cmd: string, args: string[], timeoutSec: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    // không qua shell → biến {in}/{out} không thể chèn lệnh
    const child = spawn(cmd, args, { windowsHide: true })
    let tail = ''
    child.stderr?.on('data', (d: Buffer) => (tail = (tail + d.toString()).slice(-2000)))
    child.stdout?.resume()
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutSec * 1000)
    const onAbort = (): void => void child.kill('SIGKILL')
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', reject)
    child.on('close', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (code === 0) resolve()
      else reject(new Error(`Lệnh tách giọng lỗi (mã ${code}): ${tail.trim().split('\n').pop() ?? ''}`))
    })
  })
}

/**
 * Tách & làm sạch voice từ một file (âm thanh hoặc video) → file .m4a trong outDir.
 * Trả về null nếu file không có tiếng.
 */
export async function prepareVoice(
  bins: FfmpegBins,
  input: string,
  outDir: string,
  o: VoicePrepOptions,
  signal?: AbortSignal,
): Promise<PreparedVoice | null> {
  const st = await stat(input)
  const info = await probeMedia(bins, input)
  if (!info.meta.hasAudio) return null
  const name = basename(input, extname(input)).replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 60) || 'voice'
  const out = join(outDir, `${name}.voice-${cacheKey(input, st.size, st.mtimeMs, o)}.m4a`)
  const before = (info.meta.duration ?? 0) / 1e6
  const steps: string[] = []
  if (info.kind === 'video') steps.push('tách tiếng khỏi video')
  if (existsSync(out)) {
    const pr = await probeMedia(bins, out)
    const d = (pr.meta.duration ?? 0) / 1e6
    return { path: out, source: input, durationSec: d, removedSec: Math.max(0, before - d), steps: [...steps, '(dùng lại bản đã xử lý)'] }
  }
  await mkdir(outDir, { recursive: true })
  const tmp: string[] = []
  // 1) tách giọng khỏi nhạc nền bằng công cụ ngoài (nếu cấu hình)
  const src = await isolateVocals(bins, input, outDir, name, o, steps, tmp, signal)
  // 2) lọc ồn + cân âm lượng → wav tạm; 3) đo nền ồn → rút khoảng lặng với ngưỡng thích ứng → m4a
  const model = o.denoise && o.rnnoiseModel && existsSync(o.rnnoiseModel) ? o.rnnoiseModel : null
  if (o.denoise) steps.push(model ? 'lọc ồn bằng AI (RNNoise)' : 'lọc ồn')
  if (o.normalize) steps.push('cân âm lượng chuẩn')
  const clean = join(outDir, `${name}.tmp-clean.wav`)
  const part = `${out}.part.m4a`
  tmp.push(clean, part)
  try {
    await runFfmpeg(bins, ['-i', src, '-vn', '-ac', '1', '-af', cleanFilterChain(o, model ? basename(model) : null), '-c:a', 'pcm_s16le', clean], {
      signal,
      cwd: model ? dirname(model) : undefined,
    })
    const enc = ['-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', part]
    if (o.compactPauses) {
      const lv = levelStats(await decodePcmMono(bins, clean, 8000), 8000)
      if (lv.ratio > 0) {
        await runFfmpeg(bins, ['-i', clean, '-af', pauseFilter(o, lv.thresholdDb), ...enc], { signal })
        steps.push(`rút khoảng lặng > ${o.maxPauseSec}s`)
      } else {
        await runFfmpeg(bins, ['-i', clean, ...enc], { signal })
        steps.push('⚠ không nhận ra giọng nói rõ — giữ nguyên khoảng lặng')
      }
    } else {
      await runFfmpeg(bins, ['-i', clean, ...enc], { signal })
    }
    await renameRetry(part, out)
  } finally {
    for (const t of tmp) await rm(t, { recursive: true, force: true })
  }
  const pr = await probeMedia(bins, out)
  const after = (pr.meta.duration ?? 0) / 1e6
  return { path: out, source: input, durationSec: after, removedSec: Math.max(0, before - after), steps }
}

// ───────── A-ROLL: dùng luôn HÌNH người nói, cắt lặng đồng bộ hình + tiếng ─────────

export interface SpeechSegment {
  /** giây, theo thời gian file nguồn */
  start: number
  end: number
}

/**
 * Tìm các đoạn có tiếng nói để GIỮ (thuật toán kiểu auto-editor):
 * cửa sổ 20 ms, ngưỡng thích ứng theo nền ồn → bỏ tiếng "tách" ngắn (minClip) → nới lề trước/sau (margin)
 * → giữ các quãng nghỉ ngắn tự nhiên (< maxPauseSec), chỉ cắt khoảng lặng dài.
 */
export function speechSegments(
  pcm: Int16Array,
  rate: number,
  o: { maxPauseSec: number; marginBefore?: number; marginAfter?: number; minClipSec?: number },
): SpeechSegment[] {
  const winSec = 0.02
  const win = Math.max(1, Math.round(rate * winSec))
  const n = Math.floor(pcm.length / win)
  if (!n) return []
  const lv = levelStats(pcm, rate)
  if (lv.ratio <= 0) return []
  const act = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    for (let j = i * win; j < (i + 1) * win; j++) sum += pcm[j] * pcm[j]
    act[i] = 20 * Math.log10(Math.sqrt(sum / win) / 32768 + 1e-9) > lv.thresholdDb ? 1 : 0
  }
  const runs = (): [number, number, number][] => {
    const r: [number, number, number][] = []
    let s = 0
    for (let i = 1; i <= n; i++) if (i === n || act[i] !== act[s]) {
      r.push([s, i, act[s]])
      s = i
    }
    return r
  }
  const w = (sec: number): number => Math.max(0, Math.round(sec / winSec))
  // 1) bỏ tiếng động ngắn (cạch, gõ bàn…)
  const minClip = w(o.minClipSec ?? 0.12)
  for (const [a, b, v] of runs()) if (v && b - a < minClip) act.fill(0, a, b)
  // 2) nới lề: giữ hơi thở trước câu, đuôi âm sau câu
  const before = w(o.marginBefore ?? 0.12)
  const after = w(o.marginAfter ?? 0.2)
  const src = act.slice()
  for (const [a, b, v] of (() => {
    const r: [number, number, number][] = []
    let s = 0
    for (let i = 1; i <= n; i++) if (i === n || src[i] !== src[s]) {
      r.push([s, i, src[s]])
      s = i
    }
    return r
  })()) if (v) act.fill(1, Math.max(0, a - before), Math.min(n, b + after))
  // 3) giữ quãng nghỉ ngắn ở giữa (chỉ cắt lặng dài hơn maxPauseSec)
  const maxGap = w(o.maxPauseSec)
  for (const [a, b, v] of runs()) if (!v && a > 0 && b < n && b - a <= maxGap) act.fill(1, a, b)
  return runs()
    .filter(([, , v]) => v)
    .map(([a, b]) => ({ start: Math.round(a * winSec * 1000) / 1000, end: Math.round(b * winSec * 1000) / 1000 }))
}

export interface ARollResult {
  /** video nguồn + tiếng đã làm sạch (hình giữ nguyên, không nén lại nếu được) */
  video: string
  /** tiếng đã làm sạch (m4a) — cho nhận dạng giọng nói */
  audio: string
  source: string
  /** các đoạn giữ lại (giây, thời gian nguồn) */
  segments: SpeechSegment[]
  sourceSec: number
  keptSec: number
  steps: string[]
}

/**
 * Chuẩn bị A-roll từ video tự quay: làm sạch tiếng (lọc ồn, cân âm lượng) → ghép lại với HÌNH GỐC
 * (copy luồng hình, không nén lại) → tìm các đoạn có tiếng nói để cắt lặng đồng bộ trên timeline.
 * Trả null nếu không phải video hoặc không nhận ra giọng nói.
 */
export async function prepareARoll(
  bins: FfmpegBins,
  input: string,
  outDir: string,
  o: VoicePrepOptions,
  signal?: AbortSignal,
  /** false: chỉ làm sạch tiếng + tìm đoạn nói (chưa ghép video) — để chọn take trước, chỉ ghép clip được dùng */
  mux = true,
): Promise<ARollResult | null> {
  const st = await stat(input)
  const info = await probeMedia(bins, input)
  if (info.kind !== 'video' || !info.meta.hasAudio) return null
  const name = basename(input, extname(input)).replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 60) || 'aroll'
  const key = cacheKey(input, st.size, st.mtimeMs, { ...o, isolate: o.isolate ?? null, compactPauses: o.compactPauses })
  const base = join(outDir, `${name}.aroll-${key}`)
  const out = { video: `${base}.mp4`, audio: `${base}.m4a`, meta: `${base}.json` }
  const sourceSec = (info.meta.duration ?? 0) / 1e6
  await mkdir(outDir, { recursive: true })
  let segments: SpeechSegment[]
  let steps: string[]
  if (existsSync(out.audio) && existsSync(out.meta)) {
    const m = JSON.parse(await readFile(out.meta, 'utf8')) as { segments: SpeechSegment[]; steps: string[] }
    segments = m.segments
    steps = [...m.steps, '(dùng lại bản đã xử lý)']
  } else {
    steps = ['dùng hình người nói (A-roll)']
    const clean = `${base}.tmp-clean.wav`
    const tmp = [clean, `${out.audio}.part.m4a`]
    try {
      const model = o.denoise && o.rnnoiseModel && existsSync(o.rnnoiseModel) ? o.rnnoiseModel : null
      if (o.denoise) steps.push(model ? 'lọc ồn bằng AI (RNNoise)' : 'lọc ồn')
      if (o.normalize) steps.push('cân âm lượng chuẩn')
      const src = await isolateVocals(bins, input, outDir, name, o, steps, tmp, signal)
      await runFfmpeg(bins, ['-i', src, '-vn', '-ac', '1', '-af', cleanFilterChain(o, model ? basename(model) : null), '-c:a', 'pcm_s16le', clean], {
        signal,
        cwd: model ? dirname(model) : undefined,
      })
      segments = [{ start: 0, end: Math.round(sourceSec * 1000) / 1000 }]
      if (o.compactPauses) {
        const pcm = await decodePcmMono(bins, clean, 16000)
        const segs = speechSegments(pcm, 16000, { maxPauseSec: o.maxPauseSec })
        if (!segs.length) return null
        segments = segs.map((x) => ({ start: x.start, end: Math.min(x.end, sourceSec) })).filter((x) => x.end - x.start > 0.05)
        const cut = sourceSec - segments.reduce((a, x) => a + x.end - x.start, 0)
        steps.push(`cắt ${segments.length > 1 ? segments.length - 1 : 0} khoảng lặng (bớt ${cut.toFixed(1)}s) đồng bộ hình + tiếng`)
      }
      await runFfmpeg(bins, ['-i', clean, '-c:a', 'aac', '-b:a', '192k', `${out.audio}.part.m4a`], { signal })
      await renameRetry(`${out.audio}.part.m4a`, out.audio)
      await writeFile(out.meta, JSON.stringify({ segments, steps }))
    } finally {
      for (const t of tmp) await rm(t, { recursive: true, force: true })
    }
  }
  // hình gốc (copy, không nén lại) + tiếng sạch (copy); định dạng hình lạ → nén lại H.264
  if (mux && !existsSync(out.video)) {
    const part = `${out.video}.part.mp4`
    const run = (vcodec: string[]): Promise<void> =>
      runFfmpeg(bins, ['-i', input, '-i', out.audio, '-map', '0:v:0', '-map', '1:a:0', ...vcodec, '-c:a', 'copy', '-movflags', '+faststart', '-shortest', part], { signal })
    try {
      try {
        await run(['-c:v', 'copy'])
      } catch {
        await run(['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p'])
        steps.push('chuyển định dạng hình sang H.264')
      }
      await renameRetry(part, out.video)
    } finally {
      await rm(part, { force: true })
    }
  }
  const kept = segments.reduce((a, x) => a + x.end - x.start, 0)
  return { video: mux ? out.video : '', audio: out.audio, source: input, segments, sourceSec, keptSec: kept, steps }
}

/**
 * Âm thanh CHỈ gồm các đoạn có tiếng nói (cách nhau `gap` giây lặng) để nhận dạng giọng nói —
 * Whisper hay "bịa" lời trên đoạn lặng/ồn dài và kéo giãn mốc từ qua chỗ lặng. Trả hàm đổi mốc về thời gian nguồn.
 */
export async function speechOnlyWav(
  bins: FfmpegBins,
  input: string,
  segments: SpeechSegment[],
  outPath: string,
  gap = 0.3,
): Promise<{ path: string; toSource: (t: number, isEnd?: boolean) => number }> {
  const rate = 16000
  const pcm = await decodePcmMono(bins, input, rate)
  const gapN = Math.round(gap * rate)
  const parts: { src: number; at: number; len: number }[] = []
  let total = 0
  for (const sg of segments) {
    const a = Math.max(0, Math.floor(sg.start * rate))
    const b = Math.min(pcm.length, Math.ceil(sg.end * rate))
    if (b <= a) continue
    if (parts.length) total += gapN
    parts.push({ src: a, at: total, len: b - a })
    total += b - a
  }
  const data = new Int16Array(total)
  for (const p of parts) data.set(pcm.subarray(p.src, p.src + p.len), p.at)
  const hdr = Buffer.alloc(44)
  hdr.write('RIFF', 0)
  hdr.writeUInt32LE(36 + data.byteLength, 4)
  hdr.write('WAVEfmt ', 8)
  hdr.writeUInt32LE(16, 16)
  hdr.writeUInt16LE(1, 20)
  hdr.writeUInt16LE(1, 22)
  hdr.writeUInt32LE(rate, 24)
  hdr.writeUInt32LE(rate * 2, 28)
  hdr.writeUInt16LE(2, 32)
  hdr.writeUInt16LE(16, 34)
  hdr.write('data', 36)
  hdr.writeUInt32LE(data.byteLength, 40)
  await mkdir(dirname(outPath), { recursive: true })
  await writeFile(outPath, Buffer.concat([hdr, Buffer.from(data.buffer, data.byteOffset, data.byteLength)]))
  const toSource = (t: number, isEnd = false): number => {
    const n = t * rate
    // mốc rơi vào khoảng lặng chèn thêm → đầu đoạn kế (mốc kết thúc → cuối đoạn trước)
    let best: (typeof parts)[number] | undefined
    for (const p of parts) {
      if (n < p.at) return isEnd && best ? (best.src + best.len) / rate : p.src / rate
      best = p
      if (n <= p.at + p.len) break
    }
    if (!best) return t
    return (best.src + Math.min(best.len, Math.max(0, n - best.at))) / rate
  }
  return { path: outPath, toSource }
}
