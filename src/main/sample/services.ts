/**
 * Dịch vụ «Edit theo mẫu» phía app (cần thư mục người dùng, kho nhạc, SFX có sẵn) — tách riêng để phần tính toán
 * (apply.ts, assets.ts) test được không cần Electron.
 */
import { join } from 'node:path'
import type { EditingStyle } from '@shared/schema/style'
import type { FfmpegBins } from '../media/ffmpeg'
import { analyzeMusic } from '../music-lib/features'
import { musicDir } from '../music'
import { sfxMineDir } from '../sfx'
import { paths } from '../store'
import { musicLibrary } from '../templates/service'
import type { SampleMusicPick } from './apply'
import { resolveSampleMusic, type SampleAssetDeps } from './assets'

export const samplesDir = (): string => join(paths.userData, 'samples')
/** phông Google Fonts đã tải (cạnh phông thương hiệu trong thư viện) */
export const googleFontsDir = (): string => join(paths.userData, 'library', 'fonts', 'google')

/** Nhạc theo lựa chọn của mẫu + đoạn bùng nổ / nhịp của bài (để canh) — null = để pipeline tự chọn */
export async function prepareSampleMusic(style: EditingStyle, bins: FfmpegBins, signal?: AbortSignal): Promise<SampleMusicPick | null> {
  if (!style.sample?.music?.present || style.sample.music.choice === 'none') return null
  const r = await resolveSampleMusic(style, { bins, samplesDir: samplesDir(), library: async () => (await musicLibrary()).tracks, signal })
  if (!r) return null
  const f = await analyzeMusic(bins, r.path).catch(() => null)
  return { ...r, ...(f?.peak ? { dropSec: f.peak.start } : {}), ...(f?.bpm ? { bpm: f.bpm } : {}) }
}

export function sampleAssetDeps(bins: FfmpegBins, signal?: AbortSignal, progress?: SampleAssetDeps['progress']): SampleAssetDeps {
  return { bins, musicDir: musicDir(), sfxDir: sfxMineDir(), analyze: (f) => analyzeMusic(bins, f), signal, progress }
}
