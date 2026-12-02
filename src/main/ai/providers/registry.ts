import type { AppSettings, SecretName } from '@shared/schema/settings'
import type { FootageSource } from '@shared/schema/style'
import type { FfmpegBins } from '../../media/ffmpeg'
import { comfyFootage, commandFootage, openAiImageFootage, pexelsFootage, pixabayFootage, placeholderFootage, replicateVideoFootage } from './footage'
import { anthropicLlm, openAiCompatibleLlm } from './llm'
import { elevenLabsTts, fptTts, openAiCompatibleAsr, openAiCompatibleTts, systemTts, whisperCppAsr } from './speech'
import { anthropicVision, openAiCompatibleVision } from './vision'
import type { FootageClient, ProviderSet } from './types'

export type SecretGetter = (name: SecretName) => string | null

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
  const fptKey = secret('fpt')
  const elKey = secret('elevenlabs')
  const tts =
    p.tts.type === 'system'
      ? await systemTts(p.tts, bins).catch(() => null)
      : p.tts.type === 'openai-compatible'
        ? openAiCompatibleTts(p.tts, secret('tts'))
        : p.tts.type === 'fpt' && fptKey
          ? fptTts(p.tts, fptKey, bins)
          : p.tts.type === 'elevenlabs' && elKey
            ? elevenLabsTts(p.tts, elKey)
            : null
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
  const ordered: FootageClient[] = []
  for (const src of sourcePriority) {
    if (src === 'local' || src === 'placeholder') continue
    for (const f of available) if (f.source === src && !ordered.includes(f)) ordered.push(f)
  }
  for (const f of available) if (!ordered.includes(f)) ordered.push(f)
  ordered.push(placeholderFootage(bins))
  return { llm, asr, tts, vision, footage: ordered }
}
