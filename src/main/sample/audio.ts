/**
 * NGHE ÂM THANH clip mẫu (không AI): tách tiếng 180 giây đầu ra WAV → nhịp nhạc (BPM, beat, đoạn bùng nổ), năng lượng,
 * độ sáng âm, độ to (LUFS); lời nói (whisper nếu đã cài) → nhạc thấp hơn giọng bao nhiêu dB; % điểm cắt trúng nhịp.
 * Phần tính toán là hàm thuần (test với số liệu giả).
 */
import { join } from 'node:path'
import type { MusicFeatures } from '@shared/music-mood'
import type { TranscriptChunk } from '@shared/brain/media-index'
import { runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'
import { musicFeaturesWithLog, type LoudnessLog } from '../music-lib/features'
import { SAMPLE_MAX_SEC } from './measure'

export interface SampleAudio {
  /** WAV stereo 44,1 kHz đã tách (trong thư mục tạm của lượt học) */
  wav: string
  durationSec: number
  features: MusicFeatures
  lufs: number | null
  /** đoạn có lời (giây) — rỗng nếu không nghe được (chưa cài whisper / không có lời) */
  speech: { start: number; end: number }[]
  /** đã nghe lời bằng whisper chưa (false = không biết có lời hay không) */
  heard: boolean
  underVoiceDb: number | null
  /** 0..1 thời lượng có lời */
  speechRatio: number
}

/** % điểm cắt nằm sát một beat (± tol giây) — chỉ tính khi nhịp đủ tin cậy */
export function cutsOnBeat(cuts: number[], beats: number[], tol = 0.08): number {
  if (!cuts.length || beats.length < 4) return 0
  const b = [...beats].sort((x, y) => x - y)
  let hit = 0
  for (const c of cuts) {
    let lo = 0
    let hi = b.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (b[mid] < c) lo = mid + 1
      else hi = mid
    }
    const d = Math.min(Math.abs(b[lo] - c), lo > 0 ? Math.abs(b[lo - 1] - c) : Infinity)
    if (d <= tol) hit++
  }
  return Math.round((hit / cuts.length) * 100) / 100
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : 0
}

/**
 * Nhạc thấp hơn giọng bao nhiêu dB: so độ to tức thời (100 ms) lúc có lời với lúc không lời mà vẫn có nhạc (> −45 LUFS).
 * Cần ≥ 2 giây mỗi loại; null nếu không đủ dữ liệu.
 */
export function underVoiceDb(frames: LoudnessLog['frames'], speech: { start: number; end: number }[]): number | null {
  if (!frames.length || !speech.length) return null
  const inSpeech = (t: number): boolean => speech.some((s) => t >= s.start + 0.1 && t <= s.end - 0.1)
  const nearSpeech = (t: number): boolean => speech.some((s) => t >= s.start - 0.4 && t <= s.end + 0.4)
  const v: number[] = []
  const m: number[] = []
  for (const f of frames) {
    if (f.m <= -70) continue
    if (inSpeech(f.t)) v.push(f.m)
    else if (!nearSpeech(f.t) && f.m > -45) m.push(f.m)
  }
  if (v.length < 20 || m.length < 20) return null
  return Math.round(Math.min(30, Math.max(0, median(v) - median(m))) * 10) / 10
}

/** Đoạn có lời từ kết quả whisper (bỏ đoạn bịa / ngoài lề) */
export function speechFromTranscript(chunks: TranscriptChunk[]): { start: number; end: number }[] {
  return chunks.filter((c) => !c.flags.includes('hallucination') && c.text.trim()).map((c) => ({ start: c.in, end: c.out }))
}

export async function analyzeSampleAudio(
  bins: FfmpegBins,
  path: string,
  tmpDir: string,
  /** nghe lời (whisper, có cache theo file gốc) — null = chưa cài */
  transcribe: ((file: string) => Promise<TranscriptChunk[] | null>) | null,
  signal?: AbortSignal,
): Promise<SampleAudio | null> {
  const wav = join(tmpDir, `audio-${Math.random().toString(36).slice(2, 8)}.wav`)
  try {
    await runFfmpegCapture(bins, ['-loglevel', 'error', '-t', String(SAMPLE_MAX_SEC), '-i', path, '-vn', '-sn', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', wav], signal)
  } catch (e) {
    if (signal?.aborted) throw e
    return null // clip không có tiếng
  }
  const { features, loudness } = await musicFeaturesWithLog(bins, wav)
  if (features.durationSec < 0.5) return null
  const chunks = transcribe ? await transcribe(path).catch(() => null) : null
  const speech = chunks ? speechFromTranscript(chunks) : []
  const spoken = speech.reduce((a, s) => a + Math.max(0, s.end - s.start), 0)
  return {
    wav,
    durationSec: features.durationSec,
    features,
    lufs: loudness.integrated,
    speech,
    heard: Boolean(chunks),
    underVoiceDb: underVoiceDb(loudness.frames, speech),
    speechRatio: Math.round(Math.min(1, spoken / Math.max(0.1, features.durationSec)) * 100) / 100,
  }
}
