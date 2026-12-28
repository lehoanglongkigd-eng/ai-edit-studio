/**
 * Giao diện nhà cung cấp AI — mỗi năng lực (LLM, ASR, TTS, Footage) là một adapter độc lập.
 * Thêm nhà cung cấp mới (FPT.AI, ElevenLabs, Runway, ComfyUI…) = viết 1 adapter theo interface này.
 */
import type { z } from 'zod'
import type { AspectRatio } from '@shared/schema/project'
import type { JobNeed } from '@shared/templates/job'
import type { VoiceEmotion } from '@shared/tts-voices'
import type { FootageSource } from '@shared/schema/style'
import type { AsrWord } from '../align'

export interface LlmClient {
  id: string
  /** Gọi LLM và nhận về JSON đã kiểm tra theo schema */
  json<T>(opts: { system: string; prompt: string; schema: z.ZodType<T>; maxTokens?: number; signal?: AbortSignal }): Promise<T>
}

export interface AsrClient {
  id: string
  transcribe(audioPath: string, opts: { language?: string; signal?: AbortSignal }): Promise<{ text: string; words: AsrWord[] }>
}

export interface TtsResult {
  path: string
  /** mốc từng từ (giây) nếu nhà cung cấp trả về (vd ElevenLabs) */
  words?: AsrWord[]
}

/** Tuỳ chọn đọc từng câu — engine không hỗ trợ thì bỏ qua */
export interface TtsOptions {
  /** cảm xúc giọng đọc ('auto' / không có = đọc bình thường) */
  emotion?: VoiceEmotion
  /** câu trước / sau (ElevenLabs: giữ ngữ điệu liền mạch giữa các câu) */
  previousText?: string
  nextText?: string
  /** mã ngôn ngữ ISO 639-1 (vd 'vi'); không có → tự đoán theo chữ */
  languageCode?: string
}

/** (0.10) chuẩn bị giọng cho cả mẻ câu trước khi đọc (giọng CapCut: chờ người dùng tạo giọng trong CapCut) */
export interface TtsPrepare {
  /** tên video, để người dùng nhận ra */
  name: string
  signal?: AbortSignal
  say?(message: string): void
  /** (0.16) đang cần người dùng làm gì; null = hết cần */
  need?(n: JobNeed | null): void
  /** (0.16) người dùng vừa bảo app bấm lại (đọc một lần là hết) */
  again?(): boolean
}

export interface TtsClient {
  id: string
  voice: string
  /** Tổng hợp giọng nói → file âm thanh (+ mốc từ nếu có) */
  synthesize(text: string, outBase: string, signal?: AbortSignal, opts?: TtsOptions): Promise<TtsResult>
  /**
   * (tuỳ chọn) Chuỗi mô tả CÁCH ĐỌC thật sự của câu (model + cảm xúc + thông số giọng) — vào khoá cache voice AI,
   * đổi cách đọc thì tạo lại. Bắt đầu bằng tên cảm xúc ("news|…"). Không có → khoá theo tên cảm xúc.
   */
  style?(text: string, opts?: TtsOptions): string
  prepare?(texts: string[], o: TtsPrepare): Promise<void>
  /** không dùng lại bản đã đọc (giọng do người dùng chọn ngoài app, có thể vừa đổi) */
  fresh?: boolean
  /** (0.12) điều người dùng nên biết sau khi tạo xong (vd. giọng tốn điểm) */
  notes?: string[]
}

export interface VisionResult {
  /** mô tả nội dung (tiếng Việt) */
  description: string
  /** từ khoá (Việt + Anh) */
  tags: string[]
}

export interface VisionClient {
  id: string
  /** ảnh JPEG base64 (1 ảnh hoặc vài khung của video) */
  describe(imagesBase64: string[], hint: string, signal?: AbortSignal): Promise<VisionResult>
}

export interface FootageRequest {
  /** Mô tả (tiếng Việt hoặc Anh) */
  prompt: string
  /** Prompt tiếng Anh (từ LLM) — tốt hơn cho kho stock & AI tạo ảnh */
  promptEn?: string
  keywords: string[]
  kind: 'image' | 'video' | 'any'
  width: number
  height: number
  aspect: AspectRatio
  durationSec: number
  outDir: string
  /** Biến thể — để nhiều shot cùng chủ đề không bị trùng hình */
  variant: number
  stylePrompt: string
  /**
   * (tuỳ chọn) ảnh khung đầu cho video AI (Seedance image-to-video). `hasPeople`: ảnh có người → không gửi
   * (Seedance 2.x từ chối ảnh tham chiếu có mặt người thật) — tạo chỉ từ mô tả.
   */
  refImage?: { path: string; hasPeople?: boolean }
}

export interface GeneratedFootage {
  path: string
  kind: 'image' | 'video'
  provider: string
  prompt: string
  sourceUrl?: string
  license?: string
  /** chi phí lần tạo này (Seedance BytePlus: token; Seevio: credit; quy ra USD khi có đơn giá). Dùng lại file cũ → không có */
  usage?: { tokens?: number; credits?: number; usd?: number }
}

export interface FootageClient {
  id: string
  source: FootageSource
  supports(kind: FootageRequest['kind']): boolean
  generate(req: FootageRequest, signal?: AbortSignal): Promise<GeneratedFootage | null>
}

export interface ProviderSet {
  vision?: VisionClient | null
  llm: LlmClient | null
  asr: AsrClient | null
  tts: TtsClient | null
  /** Theo thứ tự ưu tiên; luôn có 'placeholder' cuối cùng */
  footage: FootageClient[]
}

export async function fetchJson<T>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 120_000)
  const outer = init.signal
  outer?.addEventListener('abort', () => ctrl.abort(), { once: true })
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal })
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${(await res.text()).slice(0, 300)}`)
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchBytes(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Buffer> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 300_000)
  init.signal?.addEventListener('abort', () => ctrl.abort(), { once: true })
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal })
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${(await res.text()).slice(0, 300)}`)
    return Buffer.from(await res.arrayBuffer())
  } finally {
    clearTimeout(timer)
  }
}

export const trimSlash = (u: string): string => u.replace(/\/+$/, '')
