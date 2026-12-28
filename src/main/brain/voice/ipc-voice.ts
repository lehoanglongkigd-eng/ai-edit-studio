/**
 * KÊNH IPC GIỌNG AI (0.5): danh sách giọng dùng được, nghe thử, đọc manifest voice AI của dự án,
 * tạo voice từng câu vào <dự án>/03_Voice/AI (trang Kịch bản & Voice). Tiến độ gửi qua ai:progress.
 */
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { ipcMain } from 'electron'
import { IPC, type ProgressEvent, type VoiceGenerateRequest, type VoiceGenerateResult, type VoiceManifestInfo, type VoiceOptions } from '@shared/ipc'
import type { TtsProvider } from '@shared/schema/settings'
import type { VoiceEmotion } from '@shared/tts-voices'
import { buildTts, localWhisper, ttsKeys } from '../../ai/providers/registry'
import { listSystemVoices } from '../../ai/providers/speech'
import type { TtsClient } from '../../ai/providers/types'
import { capcutLibrary } from '../../capcut/host'
import type { FfmpegBins } from '../../media/ffmpeg'
import { allowPath } from '../../protocol'
import { loadSettings, paths, secretSnapshot } from '../../store'
import { generateVoices, readVoiceManifest } from './generate'
import { voiceAiDir } from './tts-stage'

/** Vì sao chưa dùng được giọng này (để báo người dùng làm gì tiếp) */
export function ttsMissingReason(cfg: TtsProvider): string {
  switch (cfg.type) {
    case 'none':
      return 'Chưa chọn giọng AI — chọn giọng ở ô «Giọng AI» hoặc Cài đặt → Giọng đọc.'
    case 'fpt':
      return 'Giọng FPT.AI cần API key — dán ở Cài đặt → Giọng đọc.'
    case 'vbee':
      return cfg.voice.trim() ? 'Giọng Vbee cần token + App ID — dán ở Cài đặt → Giọng đọc.' : 'Chưa chọn giọng Vbee.'
    case 'viettel':
      return cfg.voice.trim() ? 'Giọng Viettel AI cần token — dán ở Cài đặt → Giọng đọc.' : 'Chưa chọn giọng Viettel AI.'
    case 'elevenlabs':
      return cfg.voiceId ? 'Giọng ElevenLabs cần API key — dán ở Cài đặt → Giọng đọc.' : 'Chưa nhập Voice ID ElevenLabs.'
    case 'openai-compatible':
      return 'Chưa kết nối được dịch vụ giọng đọc — kiểm tra địa chỉ / API key ở Cài đặt → Giọng đọc.'
    case 'system':
      return 'Máy này không có giọng đọc tiếng Việt — chọn giọng Vbee hoặc giọng CapCut.'
    case 'capcut':
      return 'Giọng CapCut chỉ dùng khi dựng bằng Mẫu nhanh.'
  }
}

/** `align`: nghe lại giọng vừa tạo bằng whisper để lấy mốc từng chữ (tạo voice thật; nghe thử thì không cần) */
async function resolveTts(cfg: TtsProvider | null, b: FfmpegBins, align = false): Promise<{ cfg: TtsProvider; tts: TtsClient }> {
  const settings = await loadSettings()
  const use = cfg ?? settings.providers.tts
  const tts = await buildTts(use, await secretSnapshot(), b, { asr: align ? localWhisper(settings, b) : null }).catch(() => null)
  if (!tts) throw new Error(ttsMissingReason(use))
  return { cfg: use, tts }
}

export function registerVoiceIpc(h: { bins(): Promise<FfmpegBins>; runs: Map<string, AbortController> }): void {
  ipcMain.handle(IPC.voiceOptions, async (): Promise<VoiceOptions> => {
    const settings = await loadSettings()
    const secret = await secretSnapshot()
    const system = await listSystemVoices().catch(() => [])
    return {
      system,
      keys: ttsKeys(secret),
      settings: settings.providers.tts,
      capcut: (await capcutLibrary()).voices,
    }
  })

  ipcMain.handle(IPC.voicePreview, async (_e, cfg: TtsProvider | null, text: string, emotion?: VoiceEmotion): Promise<string> => {
    const b = await h.bins()
    const { cfg: use, tts } = await resolveTts(cfg, b)
    const say = text.trim().slice(0, 400) || 'Xin chào, đây là giọng đọc thử của CUKCUK.'
    const dir = join(paths.cache, 'tts-preview')
    await mkdir(dir, { recursive: true })
    allowPath(dir)
    const base = join(dir, createHash('sha1').update(`${JSON.stringify(use)}|${emotion ?? ''}|${say}|${Date.now()}`).digest('hex').slice(0, 12))
    return (await tts.synthesize(say, base, undefined, emotion && emotion !== 'auto' ? { emotion } : undefined)).path
  })

  ipcMain.handle(IPC.voiceManifest, async (_e, projectFolder: string): Promise<VoiceManifestInfo> => {
    const dir = voiceAiDir(resolve(projectFolder))
    allowPath(dir)
    const m = await readVoiceManifest(dir)
    return { dir, tts: m.tts ?? null, items: m.items }
  })

  ipcMain.handle(IPC.voiceGenerate, async (e, r: VoiceGenerateRequest): Promise<VoiceGenerateResult> => {
    const ctrl = new AbortController()
    h.runs.set(r.runId, ctrl)
    const send = (progress: number, message: string, level: ProgressEvent['level'] = 'info'): void => {
      if (!e.sender.isDestroyed()) e.sender.send(IPC.aiProgress, { runId: r.runId, stage: 'voice', progress, message, level } satisfies ProgressEvent)
    }
    try {
      const b = await h.bins()
      const { cfg, tts } = await resolveTts(r.tts, b, true)
      const dir = voiceAiDir(resolve(r.projectFolder))
      allowPath(dir)
      send(0, `Giọng ${tts.voice} · ${r.lines.length} câu`)
      const res = await generateVoices(r.lines, {
        dir,
        tts,
        cfg,
        bins: b,
        force: r.force,
        sameVoiceOnly: true,
        signal: ctrl.signal,
        onItem: (i, n, item, err) => send((i + 1) / n, err ? `Câu ${i + 1}: ${err}` : item ? `Xong câu ${i + 1}/${n}` : `Bỏ qua câu ${i + 1}`, err ? 'warn' : 'info'),
      })
      return { dir, items: res.items, errors: res.errors, created: res.created, reused: res.reused }
    } finally {
      h.runs.delete(r.runId)
    }
  })
}
