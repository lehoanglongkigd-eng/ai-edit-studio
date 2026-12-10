import type { PublicSettings } from '@shared/schema/settings'

/** Nguồn tạo cảnh AI đang bật (Seedance, ảnh OpenAI…) — để báo «cảnh thiếu tạo bằng …» trước khi dựng */
export function aiFootageSources(settings: PublicSettings | null): string[] {
  const fs = settings?.providers.footage
  return [
    ...(fs?.seedance?.enabled && settings?.secrets.seedance ? [`Seedance (tối đa ${fs.seedance.maxPerRun} cảnh / lần dựng)`] : []),
    ...(fs?.image.type === 'openai-compatible' && (settings?.secrets.image || !/api\.openai\.com/.test(fs.image.baseUrl)) ? [`ảnh ${fs.image.model}`] : []),
  ]
}
