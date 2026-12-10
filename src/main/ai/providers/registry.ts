import type { AppSettings, SecretName, TtsProvider } from '@shared/schema/settings'
import type { FootageSource } from '@shared/schema/style'
import type { TtsKeys } from '@shared/tts-voices'
import type { FfmpegBins } from '../../media/ffmpeg'
import { comfyFootage, commandFootage, openAiImageFootage, pexelsFootage, pixabayFootage, placeholderFootage, replicateVideoFootage } from './footage'
import { anthropicLlm, openAiCompatibleLlm } from './llm'
import { seedanceFootage } from './seedance'
import { seevioFootage } from './seevio'
import { seedanceVia } from '@shared/seedance'
import { elevenLabsTts, fptTts, openAiCompatibleAsr, openAiCompatibleTts, systemTts, whisperCppAsr } from './speech'
import { anthropicVision, openAiCompatibleVision } from './vision'
import { cleanVbeeAuth, vbeeTts, viettelTts } from './vn-tts'
import { asrAligner } from '../tts-align'
import type { AsrClient, FootageClient, ProviderSet, TtsClient } from './types'

export type SecretGetter = (name: SecretName) => string | null

/** whisper.cpp đã cài trong Cài đặt AI (để nghe lại giọng AI lấy mốc từng chữ); chưa cài → null */
export function localWhisper(settings: AppSettings, bins: FfmpegBins): AsrClient | null {
  const a = settings.providers.asr
  return a.type === 'whisper-cpp' && a.binaryPath && a.modelPath ? whisperCppAsr(a, bins) : null
}

/** engine giọng nào đã có key (Vbee cần cả token lẫn App ID) */
export function ttsKeys(secret: SecretGetter): TtsKeys {
  return { fpt: !!secret('fpt'), elevenlabs: !!secret('elevenlabs'), tts: !!secret('tts'), vbee: !!(secret('vbee') && secret('vbeeApp')), viettel: !!secret('viettel') }
}

/**
 * Một giọng TTS theo cấu hình (Cài đặt AI hoặc chọn tại chỗ ở trang Kịch bản & Voice / hộp Dựng). Thiếu key → null.
 * `asr` (whisper trên máy): giọng không trả mốc từng chữ (Vbee, Viettel) được nghe lại để lấy mốc thật cho phụ đề / tít karaoke.
 */
export async function buildTts(cfg: TtsProvider, secret: SecretGetter, bins: FfmpegBins, opts: { asr?: AsrClient | null } = {}): Promise<TtsClient | null> {
  const align = opts.asr ? asrAligner(opts.asr) : undefined
  const fptKey = secret('fpt')
  const elKey = secret('elevenlabs')
  if (cfg.type === 'vbee') {
    const token = secret('vbee')
    const appId = secret('vbeeApp')
    if (!token || !appId || !cfg.voice.trim()) return null
    // bỏ dấu nháy / «Bearer » / ký tự vô hình dính khi dán; dán nhầm ô thì đổi lại
    const auth = cleanVbeeAuth(token, appId)
    if (auth.swapped) console.log('[vbee] token và App ID bị dán ngược ô → tự đổi lại')
    return vbeeTts({ voice: cfg.voice.trim(), speed: cfg.speed, ...(cfg.pace ? { pace: cfg.pace } : {}), ...(cfg.emphasis ? { emphasis: cfg.emphasis } : {}) }, { token: auth.token, appId: auth.appId }, bins, align ? { align } : {})
  }
  if (cfg.type === 'viettel') {
    const token = secret('viettel')
    return token && cfg.voice.trim() ? viettelTts({ voice: cfg.voice.trim(), speed: cfg.speed }, token.trim(), bins, align ? { align } : {}) : null
  }
  return cfg.type === 'system'
    ? await systemTts(cfg, bins).catch(() => null)
    : cfg.type === 'openai-compatible'
      ? openAiCompatibleTts(cfg, secret('tts'))
      : cfg.type === 'fpt' && fptKey
        ? fptTts(cfg, fptKey, bins)
        : cfg.type === 'elevenlabs' && elKey
          ? elevenLabsTts(cfg, elKey)
          : null
}

/** Dựng bộ nhà cung cấp từ cấu hình người dùng. Thiếu cấu hình → null (Director tự dùng cách dự phòng). */
export async function buildProviders(settings: AppSettings, secret: SecretGetter, bins: FfmpegBins, sourcePriority: FootageSource[]): Promise<ProviderSet> {
  const p = settings.providers
  const llm =
    p.llm.type === 'anthropic'
      ? anthropicLlm(p.llm, secret('anthropic'))
      : p.llm.type === 'openai-compatible'
        ? openAiCompatibleLlm(p.llm, secret('llm'))
        : null
  const asr =
    p.asr.type === 'whisper-cpp'
      ? whisperCppAsr(p.asr, bins)
      : p.asr.type === 'openai-compatible'
        ? openAiCompatibleAsr(p.asr, secret('asr'))
        : null
  const tts = await buildTts(p.tts, secret, bins, { asr: p.asr.type === 'whisper-cpp' ? asr : null })
  const v = p.vision
  const vision =
    v?.type === 'anthropic'
      ? anthropicVision(v, secret('anthropic'))
      : v?.type === 'openai-compatible'
        ? openAiCompatibleVision(v, secret('vision'))
        : null
  const available: FootageClient[] = []
  const pexelsKey = secret('pexels')
  if (p.footage.pexels.enabled && pexelsKey) available.push(pexelsFootage(pexelsKey))
  const pixKey = secret('pixabay')
  if (p.footage.pixabay?.enabled && pixKey) available.push(pixabayFootage(pixKey))
  if (p.footage.comfyui?.enabled && p.footage.comfyui.workflowPath) available.push(comfyFootage(p.footage.comfyui))
  if (p.footage.image.type === 'openai-compatible') available.push(openAiImageFootage(p.footage.image, secret('image')))
  if (p.footage.command.enabled && p.footage.command.command) available.push(commandFootage(p.footage.command))
  const rep = p.footage.replicate
  if (rep?.enabled && rep.model && secret('replicate')) available.push(replicateVideoFootage(rep, secret('replicate')))
  // Seedance (BytePlus) đứng trước Replicate trong cùng nhóm video AI
  const sd = p.footage.seedance
  const sdKey = secret('seedance')
  if (sd?.enabled && sd.model && sdKey)
    available.unshift(seedanceVia(sd, sdKey) === 'seevio' ? seevioFootage(sd, sdKey, { log: (m) => console.log(m) }) : seedanceFootage(sd, sdKey, { log: (m) => console.log(m) }))
  const ordered: FootageClient[] = []
  for (const src of sourcePriority) {
    if (src === 'local' || src === 'placeholder') continue
    for (const f of available) if (f.source === src && !ordered.includes(f)) ordered.push(f)
  }
  for (const f of available) if (!ordered.includes(f)) ordered.push(f)
  ordered.push(placeholderFootage(bins))
  return { llm, asr, tts, vision, footage: ordered }
}
