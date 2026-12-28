import type { PublicSettings } from './schema/settings'

/** (0.11) model vẽ ảnh AI đang dùng được; null = chưa bật hoặc chưa có khoá */
export function aiImageSource(settings: PublicSettings | null): string | null {
  const img = settings?.providers.footage.image
  return img?.type === 'openai-compatible' && (settings?.secrets.image || !/api\.openai\.com/.test(img.baseUrl)) ? img.model : null
}

/** (0.17) máy này nghe được lời nói trong clip chưa (đã cài phần nghe), cắt livestream cần thứ này */
export function canHear(settings: PublicSettings | null): boolean {
  const ear = settings?.providers.asr
  return ear?.type === 'whisper-cpp' && Boolean(ear.binaryPath && ear.modelPath)
}

/** Nguồn tạo cảnh AI đang bật (Seedance, ảnh OpenAI…) — để báo «cảnh thiếu tạo bằng …» trước khi dựng */
export function aiFootageSources(settings: PublicSettings | null): string[] {
  const image = aiImageSource(settings)
  const fs = settings?.providers.footage
  return [
    ...(fs?.seedance?.enabled && settings?.secrets.seedance ? [`Seedance (tối đa ${fs.seedance.maxPerRun} cảnh / lần dựng)`] : []),
    ...(image ? [`ảnh ${image}`] : []),
  ]
}
