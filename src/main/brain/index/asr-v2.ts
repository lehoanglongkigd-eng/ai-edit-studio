/**
 * NHẬN LỜI V2 cho file quay host — chống "bịa":
 *  1. Tìm các đoạn có tiếng (ngưỡng thích ứng nền ồn) → gom thành đoạn ngắn ≤ 12 giây, KHÔNG gửi khoảng lặng.
 *     (Whisper gặp lặng dài sẽ bịa câu khuôn mẫu rồi bỏ luôn lời thật phía sau trong cùng cửa sổ.)
 *  2. Lượt A: giải mã thường mọi đoạn trong MỘT lần chạy whisper.cpp.
 *  3. Bộ lọc bịa từng đoạn; đoạn hỏng → lượt B trên âm thanh lọc dải giọng nói.
 *  4. Lượt căn mốc (DTW) cho các đoạn đã đạt — chỉ nhận khi lời giống lượt A ≥ 70%.
 *  5. Slate/đếm nhịp đầu đoạn → tách riêng, gắn cờ 'slate'.
 * Mốc trả về theo GIÂY của file nguồn.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { TranscriptChunk } from '@shared/brain/media-index'
import type { AsrWord } from '../../ai/align'
import type { AsrClient } from '../../ai/providers/types'
import { whisperCppBatch, type BatchTranscript } from '../../ai/providers/speech'
import { decodePcmMono, runFfmpeg, type FfmpegBins } from '../../media/ffmpeg'
import { speechSegments, type SpeechSegment } from '../../media/voice-prep'
import { guardChunk, textSimilarity } from './asr-guard'
import { detectSlate } from './slate'

export interface WhisperCfg {
  binaryPath: string
  modelPath: string
  language: string
}

export interface HostAsrOptions {
  bins: FfmpegBins
  /** whisper.cpp local (tốt nhất: chạy lô, có xác suất token, có DTW) */
  whisper: WhisperCfg | null
  /** ASR khác (API) — dùng khi không có whisper.cpp */
  asr: AsrClient | null
  /** âm thanh đã làm sạch (hoặc chính file nguồn) */
  audioPath: string
  /** file nguồn gốc (để lọc dải lại khi cần) */
  sourcePath: string
  tmpDir: string
  signal?: AbortSignal
  /** in log tiến độ */
  log?: (msg: string) => void
}

const RATE = 16000
const PAD = 0.15
const MAX_CHUNK = 12
const BAND = 'highpass=f=120,lowpass=f=6000,afftdn=nf=-25,dynaudnorm=f=150:g=15'

export function groupSegments(segs: SpeechSegment[], totalSec: number, maxLen = MAX_CHUNK, maxGap = 0.7): SpeechSegment[] {
  const out: SpeechSegment[] = []
  for (const s of segs) {
    const last = out[out.length - 1]
    if (last && s.start - last.end <= maxGap && s.end - last.start <= maxLen) last.end = s.end
    else out.push({ ...s })
  }
  // đoạn vẫn quá dài (nói liền không nghỉ) → chia đều
  const res: SpeechSegment[] = []
  for (const c of out) {
    const len = c.end - c.start
    const n = Math.ceil(len / maxLen)
    for (let k = 0; k < n; k++) res.push({ start: c.start + (len * k) / n, end: c.start + (len * (k + 1)) / n })
  }
  return res.map((c) => ({ start: Math.max(0, c.start - PAD), end: Math.min(totalSec, c.end + PAD) })).filter((c) => c.end - c.start >= 0.25)
}

/** file wav mono 16 bit */
export function pcmWav(pcm: Int16Array, rate: number): Buffer {
  const hdr = Buffer.alloc(44)
  hdr.write('RIFF', 0)
  hdr.writeUInt32LE(36 + pcm.byteLength, 4)
  hdr.write('WAVEfmt ', 8)
  hdr.writeUInt32LE(16, 16)
  hdr.writeUInt16LE(1, 20)
  hdr.writeUInt16LE(1, 22)
  hdr.writeUInt32LE(rate, 24)
  hdr.writeUInt32LE(rate * 2, 28)
  hdr.writeUInt16LE(2, 32)
  hdr.writeUInt16LE(16, 34)
  hdr.write('data', 36)
  hdr.writeUInt32LE(pcm.byteLength, 40)
  return Buffer.concat([hdr, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)])
}

async function cutChunks(pcm: Int16Array, chunks: SpeechSegment[], dir: string, tag: string): Promise<string[]> {
  const paths: string[] = []
  for (let i = 0; i < chunks.length; i++) {
    const a = Math.max(0, Math.floor(chunks[i].start * RATE))
    const b = Math.min(pcm.length, Math.ceil(chunks[i].end * RATE))
    const p = join(dir, `${tag}-${String(i).padStart(3, '0')}.wav`)
    await writeFile(p, pcmWav(pcm.subarray(a, Math.max(a + 1, b)), RATE))
    paths.push(p)
  }
  return paths
}

async function decode(o: HostAsrOptions, wavs: string[], dtw = false): Promise<BatchTranscript[]> {
  if (o.whisper) return whisperCppBatch(o.whisper, wavs, { signal: o.signal, dtw })
  if (!o.asr) return wavs.map(() => ({ text: '', words: [], meanP: null }))
  const out: BatchTranscript[] = []
  for (const w of wavs) {
    const r = await o.asr.transcribe(w, { language: 'vi', signal: o.signal })
    out.push({ text: r.text, words: r.words, meanP: null })
  }
  return out
}

const shift = (ws: AsrWord[], by: number, maxEnd: number): AsrWord[] =>
  ws.map((w) => ({ text: w.text, start: Math.round((w.start + by) * 1000) / 1000, end: Math.round(Math.min(maxEnd, Math.max(w.start + 0.05, w.end) + by) * 1000) / 1000 }))

/** Nhận lời một file host → các đoạn lời có cờ (giây theo file nguồn) */
export async function transcribeHost(o: HostAsrOptions): Promise<TranscriptChunk[]> {
  const dir = join(o.tmpDir, `asr2-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
  await mkdir(dir, { recursive: true })
  try {
    const pcm = await decodePcmMono(o.bins, o.audioPath, RATE)
    const total = pcm.length / RATE
    const segs = speechSegments(pcm, RATE, { maxPauseSec: 0.45, marginBefore: 0.12, marginAfter: 0.22, minClipSec: 0.15 })
    const chunks = groupSegments(segs, total)
    if (!chunks.length) return []
    // ── lượt A ──
    const wavA = await cutChunks(pcm, chunks, dir, 'a')
    const resA = await decode(o, wavA)
    const results: { words: AsrWord[]; meanP: number | null; flags: TranscriptChunk['flags']; wav: string }[] = chunks.map((c, i) => {
      const g = guardChunk(resA[i].words, resA[i].meanP, c.end - c.start)
      return { words: g.words, meanP: resA[i].meanP, flags: g.flags, wav: wavA[i] }
    })
    // ── lượt B: đoạn hỏng/rỗng → âm thanh lọc dải giọng nói ──
    const bad = results.map((r, i) => (r.flags.includes('hallucination') || r.flags.includes('lowconf') || r.words.length === 0 ? i : -1)).filter((i) => i >= 0)
    if (bad.length) {
      const bandPath = join(dir, 'band.wav')
      try {
        await runFfmpeg(o.bins, ['-i', o.sourcePath, '-vn', '-af', BAND, '-ar', String(RATE), '-ac', '1', bandPath], { signal: o.signal })
        const pcmB = await decodePcmMono(o.bins, bandPath, RATE)
        const wavB = await cutChunks(pcmB, bad.map((i) => chunks[i]), dir, 'b')
        const resB = await decode(o, wavB)
        bad.forEach((ci, k) => {
          const g = guardChunk(resB[k].words, resB[k].meanP, chunks[ci].end - chunks[ci].start)
          const cur = results[ci]
          const better = g.real > cur.words.length || (g.real === cur.words.length && !g.flags.length && cur.flags.length)
          if (better) results[ci] = { words: g.words, meanP: resB[k].meanP, flags: g.flags, wav: wavB[k] }
        })
      } catch (e) {
        if (o.signal?.aborted) throw e
        o.log?.(`Không lọc dải được âm thanh: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    // ── lượt căn mốc (DTW) — chỉ whisper.cpp ──
    if (o.whisper) {
      const ok = results.map((r, i) => (r.words.length >= 2 && !r.flags.includes('hallucination') ? i : -1)).filter((i) => i >= 0)
      if (ok.length) {
        try {
          const resD = await whisperCppBatch(o.whisper, ok.map((i) => results[i].wav), { signal: o.signal, dtw: true })
          ok.forEach((ci, k) => {
            const cur = results[ci]
            const curText = cur.words.map((w) => w.text).join(' ')
            if (resD[k].words.length && textSimilarity(curText, resD[k].text) >= 0.7) {
              const g = guardChunk(resD[k].words, resD[k].meanP, chunks[ci].end - chunks[ci].start)
              if (g.real >= cur.words.length * 0.9) cur.words = g.words
            }
          })
        } catch (e) {
          if (o.signal?.aborted) throw e
        }
      }
    }
    // ── ghép kết quả, tách slate ──
    const out: TranscriptChunk[] = []
    results.forEach((r, i) => {
      const c = chunks[i]
      const ws = shift(r.words, c.start, c.end)
      const sl = detectSlate(ws)
      const toWords = (list: AsrWord[]): TranscriptChunk['words'] => list.map((w) => ({ t: w.text, s: w.start, e: w.end }))
      if (sl.skip > 0) {
        const head = ws.slice(0, sl.skip)
        out.push({ in: c.start, out: head[head.length - 1].end, text: head.map((w) => w.text).join(' '), words: toWords(head), flags: ['slate'], ...(sl.slate ? { slate: sl.slate } : {}) })
      }
      const body = ws.slice(sl.skip)
      if (!body.length && !r.flags.length) return
      out.push({
        in: body.length ? Math.max(c.start, body[0].start - 0.08) : c.start,
        out: c.end,
        text: body.map((w) => w.text).join(' '),
        words: toWords(body),
        ...(r.meanP != null ? { meanP: Math.round(r.meanP * 1000) / 1000 } : {}),
        flags: body.length ? r.flags : [...new Set([...r.flags, 'hallucination' as const])],
      })
    })
    return out
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
