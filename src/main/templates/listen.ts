/**
 * (0.17) NGHE BẢN GHI DÀI để cắt livestream. Nghe kỹ như `transcribeHost` mất gấp đôi thời lượng clip, livestream cả tiếng thì quá lâu, nên
 * chia hai bước:
 *  1. `listenFast`: nghe lướt từ đầu tới cuối để biết phút nào nói gì. Mỗi mẩu gần trọn 30 giây (Whisper tính 30 giây một lần, mẩu ngắn cũng
 *     tốn như nhau), cắt ở chỗ im nhất cho khỏi đứt chữ, nghe được khúc nào nhớ khúc đó.
 *  2. `listenClose`: chỉ nghe kỹ lại những đoạn đã chọn, lấy mốc từng chữ để cắt đúng mép câu và chạy phụ đề.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { join } from 'node:path'
import type { TranscriptChunk } from '@shared/brain/media-index'
import type { AsrWord } from '../ai/align'
import { whisperCppBatch, type BatchTranscript } from '../ai/providers/speech'
import { guardChunk, hallucinatedText, textSimilarity } from '../brain/index/asr-guard'
import { pcmWav, type WhisperCfg } from '../brain/index/asr-v2'
import { decodePcmMono, type FfmpegBins } from '../media/ffmpeg'
import { snapToWords, usableChunk, type SpeechClip } from './editor'
import { quoteEdges } from './points/moments'

const RATE = 16000
/** một khung đo độ to = 50 ms */
const FRAME = 0.05
/** một khúc nghe rồi nhớ lại */
const PART = 240
/** nghe lướt một giây clip mất chừng này giây (đo trên máy 8 nhân, chưa dùng card đồ hoạ) */
export const FAST_RATE = 0.33

export interface ListenOptions {
  bins: FfmpegBins
  whisper: WhisperCfg
  path: string
  tmpDir: string
  signal?: AbortSignal
  /** nhớ từng khúc đã nghe: dừng giữa chừng rồi dựng lại thì nghe tiếp */
  keep?<T>(key: string, make: () => Promise<T>): Promise<T>
  /** thay bộ giải mã / bộ nghe (cho test) */
  engine?: { decode: typeof decodePcmMono; hear: typeof whisperCppBatch }
}

/** một đoạn lời: giây trong file và lời trong đó */
export interface Said {
  in: number
  out: number
  text: string
}

const threads = (): number => Math.max(4, Math.min(12, Math.round(cpus().length / 2)))
const r2 = (v: number): number => Math.round(v * 100) / 100

/** độ to (dB) từng khung 50 ms */
export function levels(pcm: Int16Array, rate = RATE): Float32Array {
  const n = Math.round(rate * FRAME)
  const out = new Float32Array(Math.floor(pcm.length / n))
  for (let i = 0; i < out.length; i++) {
    let sum = 0
    for (let k = i * n; k < (i + 1) * n; k++) sum += pcm[k] * pcm[k]
    out[i] = Math.max(-90, 10 * Math.log10(sum / n / (32768 * 32768) + 1e-12))
  }
  return out
}

const rank = (db: ArrayLike<number>, q: number): number => {
  const s = Float32Array.from(db).sort()
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : -90
}
/** giọng nói to hơn nền bao nhiêu dB. Dưới 16 là trong clip đã có nhạc hay tiếng ồn át gần bằng giọng */
export const overBed = (db: ArrayLike<number>): number => Math.round(rank(db, 0.85) - rank(db, 0.08))

/** chia bản ghi thành mẩu ≤ 28 giây (đơn vị khung 50 ms): bỏ chỗ im lâu, chỗ nói liền thì cắt ở khung im nhất (hàm thuần) */
export function quietPieces(db: ArrayLike<number>, maxSec = 28): { from: number; to: number }[] {
  const n = db.length
  const [max, min, pause] = [maxSec, maxSec * 0.55, 3].map((x) => Math.round(x / FRAME))
  const hush = Math.max(-58, rank(db, 0.9) - 34)
  const out: { from: number; to: number }[] = []
  let at = 0
  let lead = 4
  while (at < n) {
    while (at < n && db[at] < hush) at++
    if (at >= n) break
    const from = Math.max(out[out.length - 1]?.to ?? 0, at - lead)
    let end = at
    let run = 0
    while (end < n && end - from < max && run < pause) run = db[end++] < hush ? run + 1 : 0
    if (run >= pause || end >= n) {
      out.push({ from, to: run >= pause ? end - run + 4 : n })
      at = end
      lead = 4
      continue
    }
    let cut = end
    let low = Infinity
    for (let i = from + min; i < end - 2; i++) {
      const v = db[i - 2] + db[i - 1] + db[i] + db[i + 1] + db[i + 2]
      if (v <= low) [low, cut] = [v, i]
    }
    out.push({ from, to: cut })
    at = cut
    lead = 0
  }
  return out.filter((p) => (p.to - p.from) * FRAME >= 0.4)
}

/** chia đều chữ theo độ dài trong khoảng thời gian của câu: nghe lướt thì mốc từng chữ của Whisper hay dồn cục */
function spread(text: string, from: number, to: number): TranscriptChunk['words'] {
  const list = text.split(/\s+/).filter(Boolean)
  const all = list.reduce((a, w) => a + w.length + 1, 0)
  let acc = 0
  return list.map((t) => {
    const s = from + ((to - from) * acc) / all
    acc += t.length + 1
    return { t, s: r2(s), e: r2(from + ((to - from) * acc) / all) }
  })
}

/** «1 triệu 3,99»: Whisper chấm phẩy vào giữa con số đọc liền */
export const plainPrice = (w: string, before = ''): string => (/^(triệu|tỷ|tỉ|trăm)$/i.test(before) && /^\d,\d\d$/.test(w) ? w.replace(',', '') : w)

const heardText = (words: AsrWord[]): string =>
  words
    .map((w) => w.text.trim())
    .filter((w) => w && !/^[[(].*[\])]$/.test(w))
    .map((w, i, all) => plainPrice(w, all[i - 1]))
    .join(' ')

/** câu trả lời của Whisper cho một mẩu → từng câu, giây tính trong file. Câu bịa (mời đăng ký kênh…) và câu lặp hoài thì bỏ */
function fastLines(r: BatchTranscript, at: number, sec: number): TranscriptChunk[] {
  const out: TranscriptChunk[] = []
  for (const x of r.lines ?? [{ words: r.words, meanP: r.meanP }]) {
    const text = heardText(x.words)
    if (!text || hallucinatedText(text)) continue
    if (out.length > 1 && out.slice(-2).every((y) => y.text === text)) continue
    const from = Math.max(0, x.words[0].start)
    const to = Math.min(sec, Math.max(from + 0.3, x.words[x.words.length - 1].end))
    out.push({ in: r2(at + from), out: r2(at + to), text, words: spread(text, at + from, at + to), ...(x.meanP === null ? {} : { meanP: Math.round(x.meanP * 1000) / 1000 }), flags: x.meanP !== null && x.meanP < 0.45 ? ['lowconf'] : [] })
  }
  return out
}

/** cắt mẩu ra file, nghe cả loạt trong một lần nạp Whisper */
async function hear(o: ListenOptions, pieces: { pcm: Int16Array; from: number; to: number }[], dtw: boolean): Promise<BatchTranscript[]> {
  if (!pieces.length) return []
  const dir = join(o.tmpDir, `nghe-${randomBytes(4).toString('hex')}`)
  await mkdir(dir, { recursive: true })
  try {
    const wavs = await Promise.all(
      pieces.map(async (p, i) => {
        const f = join(dir, `${String(i).padStart(3, '0')}.wav`)
        await writeFile(f, pcmWav(p.pcm.subarray(Math.round(p.from * FRAME * RATE), Math.round(p.to * FRAME * RATE)), RATE))
        return f
      }),
    )
    return await (o.engine?.hear ?? whisperCppBatch)(o.whisper, wavs, { ...(o.signal ? { signal: o.signal } : {}), threads: threads(), ...(dtw ? { dtw } : {}) })
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

const stopped = (o: ListenOptions): void => {
  if (o.signal?.aborted) throw new Error('Đã huỷ')
}

/** nghe lướt cả file. `say(tới giây nào, còn chừng mấy giây nữa)` */
export async function listenFast(o: ListenOptions, durationSec: number, say?: (heardSec: number, leftSec: number) => void): Promise<TranscriptChunk[]> {
  const decode = o.engine?.decode ?? decodePcmMono
  const out: TranscriptChunk[] = []
  const work = { sec: 0, spent: 0 }
  for (let at = 0; at < durationSec - 0.5; ) {
    stopped(o)
    const from = at
    const t0 = Date.now()
    let fresh = false
    const make = async (): Promise<{ next: number; chunks: TranscriptChunk[] }> => {
      fresh = true
      const pcm = await decode(o.bins, o.path, RATE, { from, sec: PART, ...(o.signal ? { signal: o.signal } : {}) })
      const db = levels(pcm)
      const list = quietPieces(db)
      let next = from + Math.max(pcm.length / RATE, 1)
      // mẩu cuối còn nói dở thì để khúc sau nghe trọn
      if (from + PART < durationSec - 0.5 && list.length > 1 && list[list.length - 1].to >= db.length) next = from + list.pop()!.from * FRAME
      const res = await hear(o, list.map((p) => ({ ...p, pcm })), false)
      return { next: r2(next), chunks: res.flatMap((r, i) => fastLines(r, from + list[i].from * FRAME, (list[i].to - list[i].from) * FRAME)) }
    }
    const part = await (o.keep ? o.keep(`${PART}|${from}`, make) : make())
    out.push(...part.chunks)
    at = Math.max(from + 1, part.next)
    if (fresh) {
      work.sec += at - from
      work.spent += (Date.now() - t0) / 1000
    }
    say?.(Math.min(durationSec, at), Math.max(0, durationSec - at) * (work.sec ? work.spent / work.sec : FAST_RATE))
  }
  return out
}

/** các đoạn đã chọn, nới hai đầu rồi gộp chỗ sát nhau */
export function closeRegions(spans: { in: number; out: number }[], pad = 1.5): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  for (const s of [...spans].sort((a, b) => a.in - b.in)) {
    const [from, to] = [Math.max(0, s.in - pad), s.out + pad]
    const last = out[out.length - 1]
    if (last && from - last.to < 2) last.to = Math.max(last.to, to)
    else out.push({ from, to })
  }
  return out
}

/** lời nghe lướt, bỏ phần nằm trong các đoạn đã nghe kỹ */
function outside(heard: TranscriptChunk[], regions: { from: number; to: number }[]): TranscriptChunk[] {
  const inside = (w: { s: number; e: number }): boolean => regions.some((r) => (w.s + w.e) / 2 >= r.from && (w.s + w.e) / 2 <= r.to)
  return heard.flatMap((c) => {
    const words = c.words.filter((w) => !inside(w))
    if (words.length === c.words.length) return [c]
    return words.length ? [{ ...c, in: words[0].s, out: words[words.length - 1].e, text: words.map((w) => w.t).join(' '), words }] : []
  })
}

export interface CloseListen {
  /** lời cả file: đoạn đã chọn có mốc từng chữ, phần còn lại như lúc nghe lướt */
  transcript: TranscriptChunk[]
  /** các đoạn đã chọn, mốc căn lại vào mép chữ và chỗ im */
  spans: Said[]
  /** giọng to hơn nền bao nhiêu dB (null = không đo được) */
  over: number | null
}

/** nghe kỹ lại các đoạn đã chọn của một file. Lần nghe kỹ ra khác hẳn (nhiễu, nhạc to) thì giữ lời nghe lướt của khúc đó */
export async function listenClose(o: ListenOptions, clip: SpeechClip, spans: Said[]): Promise<CloseListen> {
  if (!spans.length) return { transcript: clip.transcript, spans, over: null }
  const decode = o.engine?.decode ?? decodePcmMono
  const regions = closeRegions(spans).map((r) => ({ ...r, to: Math.min(clip.durationSec || Infinity, r.to) }))
  const parts: { from: number; pcm: Int16Array; db: Float32Array }[] = []
  for (const r of regions) {
    stopped(o)
    const pcm = await decode(o.bins, o.path, RATE, { from: r.from, sec: r.to - r.from, ...(o.signal ? { signal: o.signal } : {}) })
    parts.push({ from: r.from, pcm, db: levels(pcm) })
  }
  const pieces = parts.flatMap((p, k) => quietPieces(p.db).map((x) => ({ ...x, pcm: p.pcm, k })))
  const res = await hear(o, pieces, true)
  const fresh = regions.map((): TranscriptChunk[] => [])
  res.forEach((r, i) => {
    const { k, from, to } = pieces[i]
    const at = parts[k].from + from * FRAME
    for (const x of r.lines ?? [{ words: r.words, meanP: r.meanP }]) {
      const said = x.words.filter((w) => heardText([w]))
      if (!said.length) continue
      const g = guardChunk(said, x.meanP, (to - from) * FRAME)
      if (!g.words.length) continue
      const words = g.words.map((w, n) => ({ t: plainPrice(w.text.trim(), g.words[n - 1]?.text.trim()), s: r2(at + w.start), e: r2(at + w.end) }))
      fresh[k].push({ in: Math.max(regions[k].from, r2(words[0].s - 0.08)), out: words[words.length - 1].e, text: words.map((w) => w.t).join(' '), words, flags: [] })
    }
  })
  const textIn = (list: TranscriptChunk[], r: { from: number; to: number }): string => list.flatMap((c) => c.words.filter((w) => w.s >= r.from && w.e <= r.to).map((w) => w.t)).join(' ')
  const good = regions.filter((r, k) => textSimilarity(textIn(clip.transcript, r), textIn(fresh[k], r)) >= 0.5)
  const transcript = [...outside(clip.transcript, good), ...regions.flatMap((r, k) => (good.includes(r) ? fresh[k] : []))].sort((a, b) => a.in - b.in)

  /** khung im nhất trong khoảng [a, b] giây của file */
  const hush = (a: number, b: number, back: number): number => {
    const p = parts.find((x) => a >= x.from - 0.01 && b <= x.from + x.db.length * FRAME + 0.2)
    if (!p || b <= a) return back
    let best = back
    let low = Infinity
    for (let i = Math.max(1, Math.round((a - p.from) / FRAME)); i <= Math.min(p.db.length - 2, Math.round((b - p.from) / FRAME)); i++) {
      const v = p.db[i - 1] + 2 * p.db[i] + p.db[i + 1]
      if (v < low) [low, best] = [v, p.from + (i + 0.5) * FRAME]
    }
    return r2(best)
  }
  const next = { ...clip, transcript }
  const all = transcript.filter(usableChunk).flatMap((c) => c.words)
  const done = spans.map((s): Said => {
    // nghe lướt lệch chừng nửa giây, nên chữ khớp mà ở xa thì không phải nó
    const al = quoteEdges(all, s.in, s.out, s.text, { reach: 1.4, pull: 0.8 })
    const sn = al ? snapToWords(next, al.a, al.b, 0) : snapToWords(next, s.in, s.out)
    if (!sn) return s
    // cắt ở chỗ im giữa hai chữ, không ngay sát mép chữ: mốc chữ của Whisper lệch vài khung là nghe hụt đuôi
    const before = all.filter((w) => w.e <= sn.in + 0.12).pop()
    const after = all.find((w) => w.s >= sn.out - 0.12)
    const from = hush(Math.max(before ? before.e - 0.05 : 0, sn.in - 0.25), sn.in + 0.05, sn.in)
    const to = hush(sn.out - 0.02, Math.min(after ? after.s + 0.05 : Infinity, sn.out + 0.35), sn.out)
    return { in: Math.max(0, Math.min(from, sn.in + 0.05)), out: Math.max(to, sn.out - 0.02), text: sn.text }
  })
  const db = parts.flatMap((p) => [...p.db])
  return { transcript, spans: done, over: db.length > 40 ? overBed(db) : null }
}
