/**
 * Truy cập API desktop (window.studio). Khi chạy giao diện trên trình duyệt (npm run dev:web)
 * sẽ dùng bản GIẢ LẬP với dự án mẫu để phát triển/duyệt UI nhanh.
 */
import { mockTemplateApis } from './lib/mock-jobs'
import { mockWhisperApis } from './lib/mock-whisper'
import { mockSampleApis } from './lib/mock-sample'
import { mockHealth } from './lib/mock-health'
import { mediaUrl, type AutoEditResult, type OpenedProject, type ProgressEvent, type RecoveryItem, type StudioApi, type UpdateStatus } from '@shared/ipc'
import { resolveAssetPath } from '@shared/paths'
import type { Asset } from '@shared/schema/project'
import { DEFAULT_SETTINGS, type PublicSettings } from '@shared/schema/settings'
import type { EditingStyle } from '@shared/schema/style'
import type { LibraryKind } from '@shared/library'
import { MUSIC_SOURCES } from '@shared/music'
import { VBEE_VOICES } from '@shared/tts-voices'
import { SFX_SOURCES } from '@shared/sfx'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { buildDemoProject } from './demo'
import { DEMO_ROOT, demoQuickScript, demoReport, demoScan } from './demoBrain'

export const isDesktop = typeof window !== 'undefined' && Boolean(window.studio)

function mockApi(): StudioApi {
  const progressSubs = new Set<(e: ProgressEvent) => void>()
  let styles: EditingStyle[] = [...BUILTIN_STYLES]
  const lib: Partial<Record<LibraryKind, unknown[]>> = {}
  const settings: PublicSettings = {
    ...structuredClone(DEFAULT_SETTINGS),
    secrets: { anthropic: false, llm: false, asr: false, tts: false, pexels: false, image: false, vision: false, fpt: false, elevenlabs: false, pixabay: false, replicate: false, audd: false, vbee: false, vbeeApp: false, viettel: false, seedance: false },
  }
  const demoBrain = new URLSearchParams(location.search).has('brain')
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
        outDir: '',
        dev: true,
      }),
      onOpenProject: () => () => undefined,
      ready: () => undefined,
      setDirty: () => undefined,
      onSaveAndClose: () => () => undefined,
      closeNow: () => undefined,
      onGoHome: () => () => undefined,
      askSave: async (action) => (window.confirm(`Dự án có thay đổi chưa lưu. Bỏ qua thay đổi và ${action}?`) ? 'discard' : 'cancel'),
      openLogs: async () => undefined,
      logError: (text) => console.error(text),
      cacheUsage: async () => ({ bytes: 1_420_000_000, clearable: 312_000_000, files: 2140 }),
      clearCache: async () => 312_000_000,
    },
    // ?demo&brain: chọn thư mục → dự án mẫu (xem thử thẻ "AI hiểu được")
    dialog: { openFiles: async () => [], openFolder: async () => (demoBrain ? DEMO_ROOT : null), saveFile: async () => null },
    media: {
      probe: async () => [],
      scan: async () => [],
      thumbnail: async () => null,
      peek: async () => null,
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
      // bản web: vài dự án gần đây giả để xem giao diện trang chủ (bấm vào → mở dự án mẫu)
      recent: async () => [
        { name: 'Teaser livestream 27-11', file: '/Users/demo/Documents/AI Edit Studio/Teaser livestream 27-11/project.json', updatedAt: new Date(Date.now() - 3_600_000).toISOString() },
        { name: 'Thời sự', file: '/Users/demo/Documents/AI Edit Studio/Thời sự-202612091146/Thời sự_v1/project.json', updatedAt: new Date(Date.now() - 86_400_000).toISOString() },
        { name: 'Review nồi chiên', file: '/Users/demo/Documents/AI Edit Studio/Review nồi chiên/project.json', updatedAt: '2026-11-20T09:30:00.000Z' },
      ],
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
    // như IPC thật: mỗi lần trả một bản sao (React thấy thay đổi khi bản giả lập sửa cài đặt)
    settings: { get: async () => structuredClone(settings), update: async () => structuredClone(settings) },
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
      health: async () => mockHealth(),
      copyStyle: async () => desktopOnly(),
      detectWhisper: async () => null,
      ...mockWhisperApis(settings),
      ...mockSampleApis(() => styles),
      onProgress: (cb) => {
        progressSubs.add(cb)
        return () => progressSubs.delete(cb)
      },
      projectScan: async (folder) => (demoBrain ? (await new Promise((r) => setTimeout(r, 600)), demoScan(folder)) : desktopOnly()),
      quickScript: async (text, _root, _voiceFiles, rate) => demoQuickScript(text, rate),
      createStandardProject: async () => desktopOnly(),
      saveScriptTemplate: async () => desktopOnly(),
      brainReport: async () => (demoBrain ? demoReport() : null),
      brainRevise: async () => desktopOnly(),
      brainSwapTake: async () => desktopOnly(),
      gradeAuto: async () => ({ clips: {} }),
      gradeMatch: async () => desktopOnly(),
    },
    script: {
      write: async () => desktopOnly(),
      revise: async () => desktopOnly(),
      open: async () => desktopOnly(),
      saveXlsx: async () => desktopOnly(),
      check: async (doc) => {
        // ước lượng thô cho bản xem thử: ~4,2 âm tiết/giây
        const sec = (t?: string): number => Math.round(((t ?? '').split(/\s+/).filter(Boolean).length / 4.2) * 10) / 10
        const scenes = doc.scenes.map((s) => ({ sec: sec(s.host) + sec(s.vo), hostSec: sec(s.host), voSec: sec(s.vo) }))
        const n = (t?: string): number => (t ?? '').split('\n').filter((x) => x.trim()).length
        return { lint: [], scenes, totalSec: Math.round(scenes.reduce((a, b) => a + b.sec, 0) * 10) / 10, lines: { host: doc.scenes.reduce((a, s) => a + n(s.host), 0), vo: doc.scenes.reduce((a, s) => a + n(s.vo), 0) } }
      },
    },
    voice: {
      options: async () => ({ system: [{ name: 'Linh', lang: 'vi_VN' }], keys: { fpt: false, elevenlabs: false, tts: false, vbee: false, viettel: false }, settings: settings.providers.tts }),
      preview: async () => desktopOnly(),
      manifest: async (folder) => ({ dir: `${folder}/03_Voice/AI`, tts: null, items: [] }),
      generate: async () => desktopOnly(),
      elevenList: async () => ({ voices: [], error: 'Chỉ có trong ứng dụng desktop.' }),
      elevenAdd: async () => desktopOnly(),
      vbeeList: async () => ({ voices: VBEE_VOICES, fromAccount: false, error: 'Bản xem thử: danh sách giọng mẫu.' }),
      demo: async () => desktopOnly(),
      // bản xem thử: đặc điểm giả theo mã (để thử sắp xếp / nhãn trên giao diện)
      demoTraits: async (url) => {
        const h = [...url].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7)
        const female = /female/.test(url)
        return { f0: female ? 200 + (h % 90) : 110 + (h % 40), spread: 2 + ((h >> 3) % 50) / 10, brightness: 0.3 + ((h >> 5) % 30) / 100, voiced: 0.6 }
      },
      fileTraits: async () => desktopOnly(),
    },
    ...mockTemplateApis(),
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
      // bản web: không tải phông thật
      googleFonts: async () => [],
      downloadGoogleFont: async (family: string) => family,
    },
    render: {
      exportVideo: async () => desktopOnly(),
      thumbnail: async () => desktopOnly(),
      hwInfo: async () => ({ encoder: null, encoderLabel: null, decode: null, tried: [] }),
      cancel: async () => undefined,
      onProgress: () => () => undefined,
      capcut: async () => desktopOnly(),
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
