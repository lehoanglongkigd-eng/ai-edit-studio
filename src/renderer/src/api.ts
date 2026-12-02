/**
 * Truy cập API desktop (window.studio). Khi chạy giao diện trên trình duyệt (npm run dev:web)
 * sẽ dùng bản GIẢ LẬP với dự án mẫu để phát triển/duyệt UI nhanh.
 */
import { mediaUrl, type AutoEditResult, type OpenedProject, type ProgressEvent, type RecoveryItem, type StudioApi, type UpdateStatus } from '@shared/ipc'
import { resolveAssetPath } from '@shared/paths'
import type { Asset } from '@shared/schema/project'
import { DEFAULT_SETTINGS, type PublicSettings } from '@shared/schema/settings'
import type { EditingStyle } from '@shared/schema/style'
import type { LibraryKind } from '@shared/library'
import { MUSIC_SOURCES } from '@shared/music'
import { SFX_SOURCES } from '@shared/sfx'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { buildDemoProject } from './demo'

export const isDesktop = typeof window !== 'undefined' && Boolean(window.studio)

function mockApi(): StudioApi {
  const progressSubs = new Set<(e: ProgressEvent) => void>()
  let styles: EditingStyle[] = [...BUILTIN_STYLES]
  const lib: Partial<Record<LibraryKind, unknown[]>> = {}
  const settings: PublicSettings = {
    ...structuredClone(DEFAULT_SETTINGS),
    secrets: { anthropic: false, llm: false, asr: false, tts: false, pexels: false, image: false, vision: false, fpt: false, elevenlabs: false, pixabay: false, replicate: false, audd: false },
  }
  const desktopOnly = (): never => {
    throw new Error('Chức năng này chỉ có trong ứng dụng desktop (npm run dev).')
  }
  // Xem thử giao diện cập nhật: ?demo&update=downloaded | downloading | available | latest
  const upParam = new URLSearchParams(location.search).get('update') as UpdateStatus['state'] | null
  const upStatus: UpdateStatus = upParam
    ? { state: upParam, current: '0.3.0', version: '0.3.1', percent: 42, autoInstall: upParam !== 'available', notes: '• Thêm tự cập nhật ứng dụng\n• Sửa lỗi nhỏ', checkedAt: new Date().toISOString() }
    : { state: 'disabled', current: 'web-preview', autoInstall: false, message: 'Bản xem thử trên trình duyệt không tự cập nhật.' }
  return {
    app: {
      info: async () => ({
        version: 'web-preview',
        platform: 'browser',
        arch: '',
        ffmpeg: { ok: false, path: '', version: '' },
        ffprobe: { ok: false, path: '', version: '' },
        userData: '',
        projectsDir: '',
        dev: true,
      }),
      onOpenProject: () => () => undefined,
      ready: () => undefined,
      setDirty: () => undefined,
      onSaveAndClose: () => () => undefined,
      closeNow: () => undefined,
    },
    dialog: { openFiles: async () => [], openFolder: async () => null, saveFile: async () => null },
    media: {
      probe: async () => [],
      scan: async () => [],
      thumbnail: async () => null,
      waveform: async () => null,
      analyzeReference: async () => desktopOnly(),
      extractFrame: async () => desktopOnly(),
      relink: async () => [],
      missing: async () => [],
      beats: async () => ({ bpm: 120, beats: Array.from({ length: 120 }, (_, i) => 0.25 + i * 0.5), confidence: 0.5 }),
      eye: async (items) => items.map(() => null),
      findTalking: async () => ({ talking: [], edited: [], videos: 0, native: false }),
      onEyeProgress: () => () => undefined,
      proxies: async () => ({}),
      onProxyReady: () => () => undefined,
      proxyStats: async () => ({ count: 0, bytes: 0 }),
      proxyClear: async () => 0,
      audioFx: async (p) => p,
      inspectVoice: async (paths) => paths.map((p) => ({ path: p, isVideo: /\.(mp4|mov|mkv|webm)$/i.test(p), hasAudio: true, durationSec: 151, speechRatio: 0.62 })),
      pathForFile: () => '',
    },
    project: {
      save: async (p) => {
        localStorage.setItem('aies-demo-project', JSON.stringify(p))
        return 'demo/project.json'
      },
      open: async () => ({ project: buildDemoProject(), file: null as unknown as string, warnings: [], missing: [] }),
      recent: async () => [],
      resolveAssetPath: async (f, p) => resolveAssetPath(f, p),
      autosave: async (p, f) => {
        try {
          localStorage.setItem(`aies-recover-${p.id}`, JSON.stringify({ file: f, savedAt: new Date().toISOString(), project: p }))
        } catch {
          // bộ nhớ trình duyệt có thể bị chặn
        }
      },
      recoveries: async () => {
        const out: RecoveryItem[] = []
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i)
            if (!k?.startsWith('aies-recover-')) continue
            const d = JSON.parse(localStorage.getItem(k) ?? '{}') as { file: string | null; savedAt: string; project: { id: string; name: string } }
            out.push({ id: d.project.id, name: d.project.name, file: d.file, savedAt: d.savedAt })
          }
        } catch {
          // bỏ qua
        }
        return out
      },
      restore: async (id) => {
        try {
          const d = JSON.parse(localStorage.getItem(`aies-recover-${id}`) ?? 'null') as { file: string | null; project: OpenedProject['project'] } | null
          return d ? { project: d.project, file: d.file as string, warnings: [], missing: [] } : null
        } catch {
          return null
        }
      },
      aiOriginal: async () => null,
      discardRecovery: async (id) => {
        try {
          localStorage.removeItem(`aies-recover-${id}`)
        } catch {
          // bỏ qua
        }
      },
    },
    update: {
      status: async () => upStatus,
      check: async () => ({ ...upStatus, interactive: true }),
      install: async () => desktopOnly(),
      openDownload: async () => undefined,
      onStatus: () => () => undefined,
    },
    styles: {
      list: async () => styles,
      save: async (s) => {
        styles = [...styles.filter((x) => x.id !== s.id), { ...s, builtIn: false }]
        return s
      },
      remove: async (id) => {
        styles = styles.filter((x) => x.id !== id)
      },
      importFile: async () => null,
      exportFile: async () => null,
      versions: async () => [],
      restore: async () => desktopOnly(),
      exportBrain: async () => null,
    },
    settings: { get: async () => settings, update: async () => settings },
    ai: {
      autoEdit: async (req): Promise<AutoEditResult> => {
        const runId = req.runId ?? 'run_demo'
        const stages = ['ingest', 'script', 'voice', 'plan', 'footage', 'assemble'] as const
        for (const [i, stage] of stages.entries()) {
          await new Promise((r) => setTimeout(r, 250))
          progressSubs.forEach((cb) => cb({ runId, stage, progress: 1, message: `Mô phỏng bước ${i + 1}/6`, level: 'info' }))
        }
        const project = buildDemoProject(req.aspectRatio)
        project.name = req.projectName
        return { runId, project, file: '', warnings: ['Đang chạy bản xem thử trên trình duyệt — dữ liệu mẫu.'] }
      },
      cancel: async () => undefined,
      regenerateVoice: async () => desktopOnly(),
      generateFootage: async () => desktopOnly(),
      describeMedia: async () => desktopOnly(),
      redoScene: async () => desktopOnly(),
      scriptVariants: async () => [],
      testClaude: async () => ({ ok: false, message: 'Chỉ có trên bản desktop.' }),
      copyStyle: async () => desktopOnly(),
      detectWhisper: async () => null,
      onProgress: (cb) => {
        progressSubs.add(cb)
        return () => progressSubs.delete(cb)
      },
    },
    music: {
      openLibrary: async () => desktopOnly(),
      openExternal: async (id) => {
        const src = [...MUSIC_SOURCES, ...SFX_SOURCES].find((s) => s.id === id)
        if (src) window.open(src.url, '_blank', 'noopener')
      },
      checkRights: async () => desktopOnly(),
      onDownloaded: () => () => undefined,
    },
    sfx: {
      ensure: async () => desktopOnly(),
      listMine: async () => [],
      importFiles: async () => desktopOnly(),
      remove: async () => undefined,
    },
    library: {
      list: async (k) => lib[k] ?? [],
      save: async (k, item) => {
        lib[k] = [...(lib[k] ?? []).filter((x) => (x as { id: string }).id !== item.id), item]
      },
      remove: async (k, id) => {
        lib[k] = (lib[k] ?? []).filter((x) => (x as { id: string }).id !== id)
      },
      stickerFile: async (_key, png) => `data:image/png;base64,${png}`,
      customStickers: async () => [],
      importStickers: async () => [],
      removeSticker: async () => undefined,
      importFile: async () => [],
      importBrand: async () => null,
      exportBrand: async () => null,
      brandFromPdf: async () => desktopOnly(),
    },
    render: {
      exportVideo: async () => desktopOnly(),
      hwInfo: async () => ({ encoder: null, encoderLabel: null, decode: null, tried: [] }),
      cancel: async () => undefined,
      onProgress: () => () => undefined,
      reveal: async () => undefined,
    },
  }
}

export const api: StudioApi = window.studio ?? mockApi()

/** URL hiển thị cho asset (studio-media:// trong desktop; data:/http: giữ nguyên) */
export function assetSrc(asset: Asset, projectFile: string | null): string {
  if (/^(data:|https?:|blob:)/.test(asset.path)) return asset.path
  return mediaUrl(resolveAssetPath(projectFile, asset.path))
}

export function absPath(asset: Asset, projectFile: string | null): string {
  return resolveAssetPath(projectFile, asset.path)
}

/** Bỏ tiền tố "Error invoking remote method…" của Electron */
export function cleanError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
