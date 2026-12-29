/** Đăng ký toàn bộ kênh IPC (renderer → main) */
import { cached, cachedByKey } from './cache'
import { cacheUsage, clearCache } from './cache-admin'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, net, shell, type IpcMainInvokeEvent } from 'electron'
import { newId } from '@shared/ids'
import { localStamp } from '@shared/time'
import {
  type CapcutRequest,
  IPC,
  type AppInfo,
  type AutoEditRequest,
  type AutoEditResult,
  type DialogFilter,
  type EyeProgress,
  type ProxyEvent,
  type ProxyItem,
  type EyeRequestItem,
  type ExportRequest,
  type ThumbnailRequest,
  type ThumbnailResult,
  type FootageRequest,
  type OpenedProject,
  type ProgressEvent,
  type RecoveryItem,
  type BeatInfo,
  type MediaDescription,
  type RedoSceneRequest,
  type ReferenceAnalysis,
  type CopyStyleResult,
  type RelinkResult,
  type SampleProgress,
  type SampleAssetProgress,
  type SampleAssetRequest,
  type GoogleFontFace,
  type SampleLinkProgress,
  type SampleLinkRequest,
  type SampleLinkResult,
  type SampleRequest,
  type SampleResult,
  type ScriptVariantInfo,
  type TalkingScan,
  type VoiceRegenRequest,
  type VoiceSourceInfo,
  type AiHealthRequest,
} from '@shared/ipc'
import type { AiHealth } from '@shared/ai-health'
import { resolveAssetPath } from '@shared/paths'
import { EYE_VERSION } from '@shared/eye'
import { ProjectSchema, validateProjectIntegrity, type AssetEye, type AudioFxType, type Project } from '@shared/schema/project'
import { AppSettingsSchema, type SecretName, type SettingsUpdate } from '@shared/schema/settings'
import { EditingStyleSchema, type EditingStyle } from '@shared/schema/style'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { statsFromCutTimes } from '@shared/styles/learn'
import { generateFootageAsset, redoScene, runDirector, synthesizeVoice, type DirectorDeps } from './ai/director'
import { buildProviders } from './ai/providers/registry'
import { readScriptFile, readScriptVariants } from './ai/script'
import { detectWhisperCpp, findWhisperBinary, findWhisperModel, setWhisperHome } from './ai/providers/whisper-detect'
import { createWhisperInstaller, freeBytes, probeWhisper, VC_REDIST_URL } from './ai/whisper-install'
import { testClaude } from './ai/claude-check'
import { checkAiHealth } from './ai/health'
import { listVbeeVoices } from './ai/providers/vbee-voices'
import { listElevenVoices } from './ai/providers/eleven-voices'
import { APP_NAME, OLD_NAME } from '@shared/app'
import { copyStyleFromVideo } from './ai/copystyle'
import { analyzeSamples } from './sample'
import { applySample, applySampleLayout, musicInPoint } from './sample/apply'
import { buildCostText, cappedAiFootage, topicScript, writeTopicPlan } from './sample/build-topic'
import { UsageMeter, withMeter } from './brain/claude/client'
import { lookUpright, uprightNote, uprightProject, type UprightCheck, type UprightLook } from './media/upright'
import { DEFAULT_CLAUDE_MODEL } from './ai/providers/llm'
import { fetchSampleAssets } from './sample/assets'
import { downloadGoogleFont, listGoogleFonts } from './sample/fonts-google'
import { googleFontsDir, prepareSampleMusic, sampleAssetDeps, samplesDir } from './sample/services'
import { fetchLinkClip, installYtdlp, ytdlpAsset, ytdlpInstalled, type YtdlpDeps } from './sample/ytdlp'
import { fetchCapcutClip, galleryList, type GalleryDeps } from './sample/gallery'
import { CAPCUT_LINK, type GalleryAsk } from '@shared/gallery'
import { transcribeHost } from './brain/index/asr-v2'
import { resolveFfmpeg, type FfmpegBins } from './media/ffmpeg'
import { runFfmpegCapture } from './media/ffmpeg'
import { analyzeMotion, analyzeVideo, detectBeats, visionFrames, type MotionAnalysis, type VideoAnalysis } from './media/analyze'
import { learnFromProject } from './templates/learn'
import { lookAt, type EyeServices } from './media/eye'
import { computeWaveform, detectSceneCuts, kindFromExt, mapLimit, probeMedia, scanMediaFolder } from './media/probe'
import { heavy, peekFile, thumbFile } from './media/thumb-file'
import { inspectVoiceSource, prepareARoll, prepareVoice } from './media/voice-prep'
import { resourcePath, visionBin } from './resources'
import { allowPath } from './protocol'
import { learnFromVideo, sendToCapcut } from './capcut/host'
import type { CapcutLearnVideoRequest, CapcutLearnVideoResult } from '@shared/capcut-style'
import { exportProject } from './render/exporter'
import { detectHw } from './render/hw'
import { renderSlots, renderTmpDir } from './render/service'
import { makePlatformThumbnail, thumbImageCfg } from './render/thumbnail'
import { thumbPath } from '@shared/thumbnail'
import { ProxyQueue } from './media/proxy'
import { bakeAudioFx } from './media/audiofx'
import { listLibrary, registerLibraryIpc } from './library'
import { registerMusicIpc } from './music'
import { ensureSfx, registerSfxIpc } from './sfx'
import { runMontage } from './ai/montage'
import { brainAutoEdit, registerBrainIpc, shouldUseBrain, type BrainIpcHelpers } from './brain/ipc-brain'
import type { BrandKit } from '@shared/library'
import {
  addRecent,
  brainFile,
  listRecent,
  listStyles,
  listStyleVersions,
  loadSettings,
  parseBrainFile,
  paths,
  publicSettings,
  removeStyle,
  restoreStyleVersion,
  saveStyle,
  getSecret,
  secretSnapshot,
  updateSettings,
} from './store'

async function bins(): Promise<FfmpegBins> {
  const s = await loadSettings()
  return resolveFfmpeg({ ffmpegPath: s.ffmpegPath, ffprobePath: s.ffprobePath })
}

const win = (e: IpcMainInvokeEvent): BrowserWindow | undefined => BrowserWindow.fromWebContents(e.sender) ?? undefined
const safeName = (s: string): string => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Du-an'
const runs = new Map<string, AbortController>()
let proxyQueue: ProxyQueue | null = null

/** app tắt: huỷ mọi việc đang chạy (dựng AI, kịch bản, giọng, xuất…) để tiến trình con ffmpeg / whisper dừng theo */
export function abortRuns(): void {
  for (const c of runs.values()) c.abort()
  runs.clear()
  proxyQueue?.stop()
  // đang tải model → dừng; file .part còn lại, lần sau bấm cài thì tải tiếp
  whisperSetup.cancel()
}

/** nơi app tự cài whisper.cpp: Windows %LOCALAPPDATA%\NSV Edit\whisper (tên cũ của app, Cài đặt đang trỏ vào đó; không để model 874 MB trong Roaming), máy khác userData/whisper */
function whisperRoot(): string {
  const local = process.platform === 'win32' ? process.env.LOCALAPPDATA : ''
  return local ? join(local, OLD_NAME, 'whisper') : join(app.getPath('userData'), 'whisper')
}

/** 0.7.2 — nút «Tự cài nhận lời nói»: tải whisper.cpp (Windows) + model, xong bật luôn trong Cài đặt AI */
const whisperSetup = createWhisperInstaller({
  deps: () => ({
    root: whisperRoot(),
    platform: process.platform,
    arch: process.arch,
    // net.fetch đi theo proxy của hệ thống (mạng công ty)
    fetch: (url, init) => net.fetch(url, { ...init, cache: 'no-store' }),
    probe: probeWhisper,
    findBinary: () => findWhisperBinary(),
    findModel: () => findWhisperModel(),
    freeBytes,
  }),
  emit: (e) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(IPC.whisperEvent, e)
  },
  onInstalled: async (r) => {
    const cur = await loadSettings()
    const language = cur.providers.asr.type === 'whisper-cpp' ? cur.providers.asr.language || 'vi' : 'vi'
    await updateSettings({ settings: { ...cur, providers: { ...cur.providers, asr: { type: 'whisper-cpp', binaryPath: r.binaryPath, modelPath: r.modelPath, language } } } })
    console.log(`[whisper-install] đã bật nhận lời nói: ${r.binaryPath} · ${r.modelPath}`)
  },
})

function allowProjectAssets(p: Project, file: string | null): void {
  if (file) allowPath(dirname(file))
  for (const a of p.assets) allowPath(dirname(resolveAssetPath(file, a.path)))
}

const missingAssets = (p: Project, file: string | null): string[] =>
  p.assets.filter((a) => !/^(data:|https?:)/.test(a.path) && !existsSync(resolveAssetPath(file, a.path))).map((a) => a.id)


/** Dịch vụ phân tích dùng chung cho Director/Dựng lại phân cảnh (có cache) */
/** Model RNNoise (lọc ồn giọng nói bằng mạng nơ-ron, chạy qua FFmpeg arnndn) — đóng gói trong resources/rnnoise */
const rnnoiseModel = (): string | null => {
  const p = resourcePath('rnnoise', 'voice.rnnn')
  return existsSync(p) ? p : null
}


/** (0.9) kiểm tra clip quay nghiêng (chỉ dò mặt, có cache theo file) — máy không có Mắt Thần → không kiểm */
const uprightLook: UprightLook = (path, kind, durationSec) => {
  const bin = visionBin()
  if (!bin) return Promise.resolve(null)
  return cached<UprightCheck>('upright', path, 'v1', () => lookUpright(bin, path, kind, durationSec))
}

/** Mắt Thần có cache: hình (Vision) + tiếng nói + điểm cắt (dùng chung cache phân tích đoạn đẹp) */
function eyeLooker(b: FfmpegBins): (path: string, kind: 'video' | 'image', durationSec?: number) => Promise<AssetEye> {
  const svc: EyeServices = {
    nativeBin: visionBin(),
    speech: (p) => cached<VoiceSourceInfo>('voiceinfo', p, 'v1', () => inspectVoiceSource(b, p)),
    cuts: (p) => cached<VideoAnalysis>('analysis', p, 'v1', () => analyzeVideo(b, p)).then((r) => r.cuts),
  }
  return (path, kind, durationSec) => cached<AssetEye>('eye', path, `v${EYE_VERSION}|${svc.nativeBin ? 'vision' : 'audio'}`, () => lookAt(svc, path, kind, durationSec))
}

function mediaServices(
  b: FfmpegBins,
  providers: Awaited<ReturnType<typeof buildProviders>>,
  settings?: Awaited<ReturnType<typeof loadSettings>>,
): Pick<DirectorDeps, 'describe' | 'analyze' | 'beats' | 'prepareVoice' | 'prepareARoll' | 'eye'> {
  const vision = providers.vision
  const look = eyeLooker(b)
  const iso = settings?.voice?.isolate
  const isolate = iso?.enabled && iso.command.trim() ? { command: iso.command.trim(), args: iso.args, timeoutSec: iso.timeoutSec } : null
  return {
    prepareARoll: (path, outDir, o) =>
      prepareARoll(b, path, outDir, {
        denoise: o.clean,
        normalize: o.clean,
        compactPauses: o.compactPauses,
        maxPauseSec: o.maxPauseSec,
        rnnoiseModel: rnnoiseModel(),
        isolate,
      }, undefined, o.mux ?? true),
    prepareVoice: (path, outDir, o) =>
      prepareVoice(b, path, outDir, {
        denoise: o.clean,
        normalize: o.clean,
        compactPauses: o.compactPauses,
        maxPauseSec: o.maxPauseSec,
        rnnoiseModel: rnnoiseModel(),
        isolate,
      }),
    describe: vision
      ? (a) =>
          cached('vision', a.path, vision.id, async () => {
            const frames = await visionFrames(b, a.path, a.kind === 'video' ? 'video' : 'image', a.meta.duration, join(paths.cache, 'tmp'))
            return vision.describe(frames, a.kind === 'video' ? `3 khung hình trích từ một video dài ${Math.round((a.meta.duration ?? 0) / 1e6)} giây` : 'một bức ảnh')
          })
      : undefined,
    analyze: (p) => cached<VideoAnalysis>('analysis', p, 'v1', () => analyzeVideo(b, p)),
    beats: (p) => cached<BeatInfo>('beats', p, 'v1', () => detectBeats(b, p)),
    eye: (a) => (a.kind === 'video' || a.kind === 'image' ? look(a.path, a.kind, a.meta.duration ? a.meta.duration / 1e6 : undefined) : Promise.resolve(null)),
  }
}

const recoveryDir = (): string => join(paths.userData, 'autosave')
const recoveryFile = (id: string): string => join(recoveryDir(), `${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`)
interface RecoveryData {
  file: string | null
  savedAt: string
  project: Project
}

const brainHelpers: BrainIpcHelpers = { bins, cached, eyeLooker, allowProjectAssets, runs, upright: uprightLook }

// 0.8 — «Edit theo mẫu»: học từ clip mẫu / câu lệnh (tiến độ + huỷ; kết quả chưa lưu — renderer xem lại rồi lưu)
async function runSample(req: SampleRequest, ctrl: AbortController, progress: (p: Omit<SampleProgress, 'runId'>) => void): Promise<SampleResult> {
  const [settings, styles, b] = await Promise.all([loadSettings(), listStyles(), bins()])
  const base = styles.find((s) => s.id === req.baseStyleId) ?? styles[0]
  if (!base) throw new Error('Chưa có kiểu edit gốc')
  for (const f of req.files) allowPath(dirname(f.path))
  const llm = settings.providers.llm
  const model = llm.type === 'anthropic' ? llm.model : settings.providers.vision?.type === 'anthropic' ? settings.providers.vision.model : undefined
  const a = settings.providers.asr
  const whisper = a.type === 'whisper-cpp' && a.binaryPath && a.modelPath ? { binaryPath: a.binaryPath, modelPath: a.modelPath, language: a.language || 'vi' } : null
  const tmpDir = join(paths.cache, 'tmp')
  return analyzeSamples(req, {
    bins: b,
    base,
    apiKey: await getSecret('anthropic'),
    model,
    tmpRoot: tmpDir,
    transcribe: whisper ? (p) => cached('asr2', p, `v1|${whisper.modelPath}`, () => transcribeHost({ bins: b, whisper, asr: null, audioPath: p, sourcePath: p, tmpDir, signal: ctrl.signal })) : null,
    cacheClaude: (key, make) => cachedByKey('sample-claude', key, make),
    signal: ctrl.signal,
    progress,
  })
}
// link TikTok / YouTube → clip mẫu (yt-dlp cài một lần khi người dùng đồng ý)
const ytdlpDeps = (): YtdlpDeps => ({ root: join(paths.userData, 'tools'), platform: process.platform, arch: process.arch, fetch: (url, init) => net.fetch(url, init) })
const linksDir = (): string => join(samplesDir(), 'links')
const webDeps: GalleryDeps = { fetch: (url, init) => net.fetch(url, init) }
async function fetchLink(url: string, progress: (p: Omit<SampleLinkProgress, 'runId'>) => void, signal: AbortSignal): Promise<SampleLinkResult> {
  // dọn clip tạm cũ hơn 1 ngày
  const dir = linksDir()
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    const p = join(dir, f)
    const st = await stat(p).catch(() => null)
    if (st && Date.now() - st.mtimeMs > 86_400_000) await rm(p, { force: true }).catch(() => undefined)
  }
  // (0.18) mẫu trên trang CapCut tải thẳng clip xem thử, không cần yt-dlp
  const r = CAPCUT_LINK.test(url.trim()) ? await fetchCapcutClip(url, { deps: webDeps, outDir: dir, progress, signal }) : await fetchLinkClip(url, { deps: ytdlpDeps(), outDir: dir, ffmpeg: (await bins()).ffmpeg, progress, signal })
  allowPath(dir)
  return r
}
/** (0.16) «Học từ link» bấm trên điện thoại: tải clip, xem, lưu thành «mẫu của tôi». Công cụ tải video thì phải cài trước ở PC, không tự cài */
export const phoneLearn = {
  ready: async (): Promise<boolean> => ytdlpInstalled(ytdlpDeps()),
  run: async (link: string, say: (progress: number, message: string) => void): Promise<{ id: string; name: string }> => {
    const ctrl = new AbortController()
    const clip = await fetchLink(link, (p) => say(p.progress * 0.3, p.message), ctrl.signal)
    try {
      const res = await runSample({ runId: newId('learn'), files: [{ path: clip.path, own: false, link: clip.url, title: clip.title }] }, ctrl, (p) => say(0.3 + p.progress * 0.7, p.message))
      const s = await learnFromVideo(res, { runId: '', path: clip.path, title: clip.title, link: clip.url, name: '' }, await bins())
      return { id: s.id, name: s.name }
    } finally {
      await rm(clip.path, { force: true }).catch(() => undefined)
    }
  },
}

export function registerIpc(): void {
  setWhisperHome(whisperRoot())
  registerLibraryIpc()
  registerBrainIpc(brainHelpers)
  registerMusicIpc(bins)
  registerSfxIpc(bins)
  ipcMain.handle(IPC.appInfo, async (): Promise<AppInfo> => {
    const s = await loadSettings()
    let ff: FfmpegBins | null = null
    try {
      ff = await bins()
    } catch {
      ff = null
    }
    return {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      rosetta: process.platform === 'darwin' && app.runningUnderARM64Translation,
      ffmpeg: { ok: Boolean(ff), path: ff?.ffmpeg ?? '', version: ff?.version ?? '' },
      ffprobe: { ok: Boolean(ff), path: ff?.ffprobe ?? '', version: ff?.probeVersion ?? '' },
      userData: paths.userData,
      projectsDir: paths.projectsDir(s),
      outDir: paths.outDir(s),
      dev: !app.isPackaged,
    }
  })

  // ---------- Hộp thoại ----------
  // nhớ thư mục vừa chọn → lần mở sau bắt đầu luôn ở đó (không phải lục lại từ "Tải về")
  let lastDir: string | undefined
  ipcMain.handle(IPC.openFiles, async (e, opts: { title?: string; filters?: DialogFilter[]; multi?: boolean }) => {
    const r = await dialog.showOpenDialog(win(e)!, {
      title: opts.title,
      filters: opts.filters,
      defaultPath: lastDir,
      properties: ['openFile', ...(opts.multi ? (['multiSelections'] as const) : [])],
    })
    r.filePaths.forEach((p) => allowPath(dirname(p)))
    if (r.filePaths[0]) lastDir = dirname(r.filePaths[0])
    return r.filePaths
  })
  ipcMain.handle(IPC.openFolder, async (e, opts?: { title?: string }) => {
    const r = await dialog.showOpenDialog(win(e)!, { title: opts?.title, defaultPath: lastDir, properties: ['openDirectory', 'createDirectory'] })
    const p = r.filePaths[0] ?? null
    if (p) {
      allowPath(p)
      lastDir = p
    }
    return p
  })
  ipcMain.handle(IPC.saveFile, async (e, opts: { title?: string; defaultPath?: string; filters?: DialogFilter[] }) => {
    const r = await dialog.showSaveDialog(win(e)!, { title: opts.title, defaultPath: opts.defaultPath, filters: opts.filters })
    if (r.filePath) allowPath(dirname(r.filePath))
    return r.filePath ?? null
  })

  // ---------- Media ----------
  ipcMain.handle(IPC.probe, async (_e, list: string[]) => {
    const b = await bins()
    const out = await mapLimit(list, 4, async (p) => {
      try {
        return await probeMedia(b, p)
      } catch {
        return null
      }
    })
    list.forEach((p) => allowPath(dirname(p)))
    return out.filter((x) => x !== null)
  })
  ipcMain.handle(IPC.scan, async (_e, folder: string) => {
    allowPath(folder)
    return scanMediaFolder(folder)
  })
  ipcMain.handle(IPC.thumbnail, (_e, src: string, atSec?: number, width?: number) => thumbFile(bins, src, atSec, width))
  ipcMain.handle(IPC.peek, (_e, src: string, sec?: number) => peekFile(bins, String(src), Number(sec) || 0))
  ipcMain.handle(IPC.waveform, async (_e, src: string) => {
    try {
      const st = await stat(src)
      const key = createHash('sha1').update(`${src}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 20)
      const dir = join(paths.cache, 'waves')
      const out = join(dir, `${key}.json`)
      if (existsSync(out)) return JSON.parse(await readFile(out, 'utf8')) as number[]
      const peaks = await heavy(async () => computeWaveform(await bins(), src))
      await mkdir(dir, { recursive: true })
      await writeFile(out, JSON.stringify(peaks))
      return peaks
    } catch {
      return null
    }
  })
  ipcMain.handle(IPC.extractFrame, async (_e, src: string, atSec: number, projectFile: string | null) => {
    const dir = projectFile ? join(dirname(projectFile), 'generated') : join(paths.cache, 'frames')
    await mkdir(dir, { recursive: true })
    const out = join(dir, `freeze_${basename(src).replace(/\.[^.]+$/, '')}_${Math.round(atSec * 1000)}_${Date.now().toString(36)}.png`)
    const b = await bins()
    await runFfmpegCapture(b, ['-loglevel', 'error', '-ss', String(Math.max(0, atSec)), '-i', src, '-frames:v', '1', out])
    allowPath(dir)
    return probeMedia(b, out)
  })
  ipcMain.handle(IPC.missing, (_e, list: string[]) => list.filter((p) => !existsSync(p)))
  ipcMain.handle(IPC.beats, async (_e, p: string) => cached<BeatInfo>('beats', p, 'v1', async () => detectBeats(await bins(), p)))
  ipcMain.handle(IPC.inspectVoice, async (_e, list: string[]): Promise<VoiceSourceInfo[]> => {
    const b = await bins()
    return mapLimit(list, 3, (p) =>
      inspectVoiceSource(b, p).catch(() => ({ path: p, isVideo: false, hasAudio: false, durationSec: 0, speechRatio: 0 })),
    )
  })
  ipcMain.handle(IPC.mediaEye, async (e, items: EyeRequestItem[]): Promise<(AssetEye | null)[]> => {
    const look = eyeLooker(await bins())
    let done = 0
    return mapLimit(items, 2, async (it) => {
      const r = await look(it.path, it.kind, it.durationSec).catch(() => null)
      done++
      if (!e.sender.isDestroyed()) e.sender.send(IPC.eyeProgress, { done, total: items.length, label: basename(it.path) } satisfies EyeProgress)
      return r
    })
  })
  ipcMain.handle(IPC.findTalking, async (e, folders: string[], files: string[]): Promise<TalkingScan> => {
    const b = await bins()
    const look = eyeLooker(b)
    const scanned = (await Promise.all(folders.map((f) => scanMediaFolder(f).catch(() => [] as string[])))).flat()
    const vids = [...new Set([...files, ...scanned].map((p) => resolve(p)))].filter((p) => kindFromExt(p) === 'video')
    let done = 0
    const seen = await mapLimit(vids, 2, async (p) => {
      try {
        const pr = await probeMedia(b, p)
        const durationSec = (pr.meta.duration ?? 0) / 1e6
        return { path: p, durationSec, eye: await look(p, 'video', durationSec) }
      } catch {
        return null
      } finally {
        done++
        if (!e.sender.isDestroyed()) e.sender.send(IPC.eyeProgress, { done, total: vids.length, label: basename(p) } satisfies EyeProgress)
      }
    })
    const ok = seen.filter((x): x is NonNullable<typeof x> => x !== null)
    return {
      talking: ok.filter((x) => x.eye.role === 'talking').sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true })),
      edited: ok.filter((x) => x.eye.role === 'edited').map((x) => x.path),
      videos: vids.length,
      native: visionBin() !== null,
    }
  })
  ipcMain.handle(IPC.aiOriginal, async (_e, file: string) => {
    const f = join(dirname(file), 'project.ai-original.json')
    if (!existsSync(f)) return null
    const parsed = ProjectSchema.safeParse(JSON.parse(await readFile(f, 'utf8')))
    return parsed.success ? parsed.data : null
  })
  ipcMain.handle(IPC.relink, async (_e, folder: string, wanted: { assetId: string; name: string; sizeBytes?: number }[]): Promise<RelinkResult[]> => {
    allowPath(folder)
    const found = await scanMediaFolder(folder, 8)
    const byName = new Map<string, string[]>()
    for (const f of found) {
      const k = basename(f).toLowerCase()
      byName.set(k, [...(byName.get(k) ?? []), f])
    }
    const out: RelinkResult[] = []
    for (const w of wanted) {
      const cands = byName.get(w.name.toLowerCase()) ?? []
      if (!cands.length) continue
      let pick = cands[0]
      if (w.sizeBytes && cands.length > 1) {
        for (const c of cands) {
          const st = await stat(c).catch(() => null)
          if (st?.size === w.sizeBytes) pick = c
        }
      }
      out.push({ assetId: w.assetId, path: pick })
      allowPath(dirname(pick))
    }
    return out
  })
  ipcMain.handle(IPC.analyzeReference, async (_e, src: string): Promise<ReferenceAnalysis> => {
    const b = await bins()
    const pr = await probeMedia(b, src)
    const durationSec = (pr.meta.duration ?? 0) / 1e6
    const cuts = await detectSceneCuts(b, src)
    return { path: src, durationSec, cutTimesSec: cuts, stats: statsFromCutTimes(cuts, durationSec) }
  })

  // ---------- Dự án ----------
  ipcMain.handle(IPC.projectSave, async (e, project: Project, file?: string | null) => {
    const s = await loadSettings()
    let target = file ?? null
    if (!target) {
      const r = await dialog.showSaveDialog(win(e)!, {
        title: 'Lưu dự án',
        // (0.9.8) đã chọn nơi lưu lúc tạo → dự án nằm cạnh video: <thư mục>/<tên>/project.json
        defaultPath: join(project.settings.exportDir || paths.projectsDir(s), safeName(project.name), 'project.json'),
        filters: [{ name: `Dự án ${APP_NAME}`, extensions: ['json'] }],
      })
      if (!r.filePath) return null
      target = r.filePath
    }
    const p = ProjectSchema.parse({ ...project, updatedAt: new Date().toISOString() })
    if (file !== target) {
      // lưu sang vị trí mới → đổi đường dẫn tương đối thành tuyệt đối để không mất media
      for (const a of p.assets) a.path = resolveAssetPath(file ?? null, a.path)
    }
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, JSON.stringify(p, null, 2))
    await addRecent({ name: p.name, file: target, updatedAt: p.updatedAt })
    allowProjectAssets(p, target)
    await rm(recoveryFile(p.id), { force: true })
    // (0.9.4) dự án Mẫu nhanh: học clip người dùng bỏ / chèn / đổi mở đầu (chạy nền, không chặn lưu)
    void learnFromProject(target, p)
    return target
  })
  // ---------- Tự lưu & khôi phục ----------
  ipcMain.handle(IPC.autosave, async (_e, project: Project, file: string | null) => {
    await mkdir(recoveryDir(), { recursive: true })
    const data: RecoveryData = { file, savedAt: new Date().toISOString(), project }
    await writeFile(recoveryFile(project.id), JSON.stringify(data))
  })
  ipcMain.handle(IPC.recoveries, async (): Promise<RecoveryItem[]> => {
    if (!existsSync(recoveryDir())) return []
    const out: RecoveryItem[] = []
    for (const f of await readdir(recoveryDir())) {
      if (!f.endsWith('.json')) continue
      try {
        const d = JSON.parse(await readFile(join(recoveryDir(), f), 'utf8')) as RecoveryData
        out.push({ id: d.project.id, name: d.project.name, file: d.file, savedAt: d.savedAt })
      } catch {
        // bỏ qua file hỏng
      }
    }
    return out.sort((a, b) => b.savedAt.localeCompare(a.savedAt))
  })
  ipcMain.handle(IPC.restore, async (_e, id: string): Promise<OpenedProject | null> => {
    const f = recoveryFile(id)
    if (!existsSync(f)) return null
    const d = JSON.parse(await readFile(f, 'utf8')) as RecoveryData
    const parsed = ProjectSchema.safeParse(d.project)
    if (!parsed.success) throw new Error('Bản khôi phục bị hỏng.')
    allowProjectAssets(parsed.data, d.file)
    return { project: parsed.data, file: d.file ?? (null as unknown as string), warnings: [], missing: missingAssets(parsed.data, d.file) }
  })
  ipcMain.handle(IPC.discardRecovery, async (_e, id: string) => {
    await rm(recoveryFile(id), { force: true })
  })
  ipcMain.handle(IPC.projectOpen, async (e, file?: string): Promise<OpenedProject | null> => {
    let target = file
    if (!target) {
      const s = await loadSettings()
      const r = await dialog.showOpenDialog(win(e)!, {
        title: 'Mở dự án',
        defaultPath: paths.projectsDir(s),
        filters: [{ name: `Dự án ${APP_NAME}`, extensions: ['json'] }],
        properties: ['openFile'],
      })
      target = r.filePaths[0]
      if (!target) return null
    }
    const raw = JSON.parse(await readFile(target, 'utf8')) as unknown
    const parsed = ProjectSchema.safeParse(raw)
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`)
      throw new Error(`File dự án không hợp lệ:\n${issues.join('\n')}`)
    }
    const integrity = validateProjectIntegrity(parsed.data)
    if (integrity.errors.length) throw new Error(`Dự án bị lỗi dữ liệu:\n${integrity.errors.slice(0, 5).join('\n')}`)
    allowProjectAssets(parsed.data, target)
    await addRecent({ name: parsed.data.name, file: target, updatedAt: parsed.data.updatedAt })
    return { project: parsed.data, file: target, warnings: integrity.warnings, missing: missingAssets(parsed.data, target) }
  })
  ipcMain.handle(IPC.projectRecent, () => listRecent())
  ipcMain.handle(IPC.resolveAssetPath, (_e, file: string | null, p: string) => resolveAssetPath(file, p))

  // ---------- Kiểu edit ----------
  ipcMain.handle(IPC.stylesList, () => listStyles())
  ipcMain.handle(IPC.stylesSave, (_e, style: EditingStyle, reason?: string) => saveStyle(style, reason))
  ipcMain.handle(IPC.stylesVersions, (_e, id: string) => listStyleVersions(id))
  ipcMain.handle(IPC.stylesRestore, (_e, id: string, file: string) => restoreStyleVersion(id, file))
  ipcMain.handle(IPC.stylesExportBrain, async (e, styles: EditingStyle[]) => {
    const r = await dialog.showSaveDialog(win(e)!, {
      title: 'Xuất Bộ não Kiểu Edit',
      defaultPath: `Bo-nao-kieu-edit-${localStamp(new Date()).slice(0, 8)}.aibrain`,
      filters: [{ name: 'Bộ não Kiểu Edit', extensions: ['aibrain'] }],
    })
    if (!r.filePath) return null
    await writeFile(r.filePath, brainFile(styles, app.getVersion()))
    return r.filePath
  })
  ipcMain.handle(IPC.stylesRemove, (_e, id: string) => removeStyle(id))
  ipcMain.handle(IPC.stylesImport, async (e) => {
    const r = await dialog.showOpenDialog(win(e)!, {
      title: 'Nạp kiểu edit / bộ não / file quy tắc',
      filters: [{ name: 'Bộ não (.aibrain), kiểu edit (JSON) hoặc quy tắc (TXT/MD)', extensions: ['aibrain', 'json', 'txt', 'md'] }],
      properties: ['openFile'],
    })
    const f = r.filePaths[0]
    if (!f) return null
    const text = await readFile(f, 'utf8')
    if (f.toLowerCase().endsWith('.aibrain')) {
      // bộ não từ máy khác: ghi đè kiểu cùng id (bản cũ được cất vào lịch sử phiên bản → quay lại được)
      const saved: EditingStyle[] = []
      for (const st of parseBrainFile(text)) saved.push(await saveStyle(st, `Nạp bộ não ${basename(f)}`))
      return saved[0] ?? null
    }
    if (f.toLowerCase().endsWith('.json')) {
      const s = EditingStyleSchema.parse(JSON.parse(text))
      return saveStyle({ ...s, id: s.builtIn ? newId('style') : s.id })
    }
    // file quy tắc dạng văn bản: mỗi dòng (gạch đầu dòng) là một quy tắc cho AI
    const rules = text
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*[-*•\d.)]+\s*/, '').trim())
      .filter((l) => l.length > 3)
    const base = JSON.parse(JSON.stringify(BUILTIN_STYLES[0])) as EditingStyle
    return saveStyle({
      ...base,
      id: newId('style'),
      name: basename(f).replace(/\.[^.]+$/, ''),
      description: `Nạp từ ${basename(f)}`,
      rules,
      learning: { ...base.learning, history: [{ at: new Date().toISOString(), source: 'import', ref: f, observed: { rules: rules.length }, changes: [`Nạp ${rules.length} quy tắc`] }] },
    })
  })
  ipcMain.handle(IPC.stylesExport, async (e, style: EditingStyle) => {
    const r = await dialog.showSaveDialog(win(e)!, { title: 'Xuất kiểu edit', defaultPath: `${safeName(style.name)}.json`, filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (!r.filePath) return null
    await writeFile(r.filePath, JSON.stringify(style, null, 2))
    return r.filePath
  })

  // ---------- Cài đặt ----------
  ipcMain.handle(IPC.settingsGet, () => publicSettings())
  ipcMain.handle(IPC.settingsUpdate, (_e, u: SettingsUpdate) => updateSettings(u))

  // ---------- AI ----------
  ipcMain.handle(IPC.autoEdit, async (e, req: AutoEditRequest): Promise<AutoEditResult> => {
    const runId = req.runId ?? newId('run')
    const ctrl = new AbortController()
    runs.set(runId, ctrl)
    const send = (ev: ProgressEvent): void => {
      if (!e.sender.isDestroyed()) e.sender.send(IPC.aiProgress, ev)
    }
    try {
      const settings = await loadSettings()
      const b = await bins()
      const styles = await listStyles()
      const style = styles.find((s) => s.id === req.styleId) ?? styles[0]
      const montage = req.mode === 'montage'
      const brain = shouldUseBrain(req)
      const scriptText = montage || brain ? '' : req.scriptText?.trim() ? req.scriptText : req.scriptPath ? await readScriptFile(req.scriptPath, req.scriptVariant ?? 0) : ''
      const stamp = localStamp(new Date())
      const projectDir = req.projectDir ? resolve(req.projectDir) : join(paths.projectsDir(settings), `${safeName(req.projectName)}-${stamp}`)
      req.mediaFolders.forEach(allowPath)
      req.mediaFiles.forEach((p) => allowPath(dirname(p)))
      req.voicePaths.forEach((p) => allowPath(dirname(p)))
      if (req.montage?.musicPath) allowPath(dirname(req.montage.musicPath))
      allowPath(projectDir)
      const brandKit = req.brandId ? ((await listLibrary('brands')) as BrandKit[]).find((x) => x.id === req.brandId) ?? null : null
      // «Edit theo mẫu»: nhạc theo lựa chọn của mẫu chọn TRƯỚC (cắt theo nhịp bài đó); sau khi dựng → hiệu ứng chữ,
      // nhạc canh đoạn bùng nổ, SFX theo luật, khớp màu như mẫu
      const sampleMusic = style.sample
        ? await prepareSampleMusic(style, b, ctrl.signal).catch((err: Error) => {
            if (ctrl.signal.aborted) throw err
            send({ runId, stage: 'ingest', progress: 0, message: `Không lấy được nhạc theo mẫu: ${err.message.split('\n')[0]}`, level: 'warn' })
            return null
          })
        : null
      if (sampleMusic) {
        allowPath(dirname(sampleMusic.path))
        send({ runId, stage: 'ingest', progress: 0, message: `Nhạc theo mẫu: ${sampleMusic.note}`, level: 'info' })
      }
      const sampleAfterBuild = async (project: Project, warnings: string[]): Promise<void> => {
        if (!style.sample) return
        if (!sampleMusic && style.sample.music?.present && style.sample.music.choice !== 'none')
          warnings.push('Mẫu có nhạc nền nhưng chưa có bài để dùng: tải «Nhạc miễn phí giống mẫu» ở bước xem lại mẫu, hoặc thêm nhạc vào kho (Thư viện → Nhạc) rồi dựng lại.')
        const r = await applySample(project, style, { bins: b, signal: ctrl.signal, probe: (p) => probeMedia(b, p), sfx: (id) => ensureSfx(b, id), music: sampleMusic, runId })
        if (r.notes.length) send({ runId, stage: 'assemble', progress: 1, message: `Theo mẫu «${style.name}»: ${r.notes.join(', ')}`, level: 'info' })
        warnings.push(...r.warnings)
      }
      if (montage) {
        const key = await getSecret('anthropic')
        const llm = settings.providers.llm
        const model = llm.type === 'anthropic' ? llm.model : settings.providers.vision?.type === 'anthropic' ? settings.providers.vision.model : undefined
        // nhạc theo mẫu: vào bài sao cho đoạn bùng nổ rơi đúng giây như trong mẫu (montage cắt theo nhịp từ điểm đó)
        const musicInSec = sampleMusic ? musicInPoint(sampleMusic.dropSec, style.sample?.music?.dropSec, sampleMusic.bpm, Infinity) : 0
        const mreq = sampleMusic && !req.montage?.musicPath ? { ...req, montage: { ...req.montage, musicPath: sampleMusic.path, ...(musicInSec ? { musicInSec } : {}) } } : req
        const { project, warnings } = await runMontage(
          { req: mreq, style, projectDir, runId, brand: brandKit },
          {
            bins: b,
            signal: ctrl.signal,
            onProgress: (stage, progress, message, level = 'info') => send({ runId, stage, progress, message, level }),
            motion: (p) => cached<MotionAnalysis>('motion', p, 'v2', () => analyzeMotion(b, p)),
            beats: (p) => cached<BeatInfo>('beats', p, 'v1', () => detectBeats(b, p)),
            claude: key ? { apiKey: key, model } : null,
            sfx: (id) => ensureSfx(b, id),
          },
        )
        await sampleAfterBuild(project, warnings)
        const straight = await uprightProject(project, uprightLook, projectDir).catch(() => [] as string[])
        if (straight.length) {
          warnings.push(uprightNote(straight))
          send({ runId, stage: 'assemble', progress: 1, message: uprightNote(straight), level: 'info' })
        }
        const file = join(projectDir, 'project.json')
        await writeFile(file, JSON.stringify(project, null, 2))
        await writeFile(join(projectDir, 'project.ai-original.json'), JSON.stringify(project))
        await addRecent({ name: project.name, file, updatedAt: project.updatedAt })
        allowProjectAssets(project, file)
        return { runId, project, file, warnings }
      }
      // 0.9 — Edit theo mẫu + chủ đề: Claude viết nội dung đúng khuôn mẫu theo chủ đề → Director chọn cảnh đúng chủ đề,
      // thiếu cảnh tạo bằng AI (có trần) → chép y chang ô chữ / nhạc / SFX / màu của mẫu (brand không đè)
      if (req.sampleTopic) {
        const topic = req.sampleTopic
        const sample = style.sample
        if (!sample) throw new Error('Kiểu edit này chưa có mẫu đã học — học clip mẫu trước rồi nhập chủ đề.')
        if (!topic.topic.trim()) throw new Error('Chưa nhập chủ đề.')
        const key = await getSecret('anthropic')
        if (!key) throw new Error('Dựng theo mẫu + chủ đề cần kết nối Claude (để viết nội dung theo chủ đề) — dán API key ở Cài đặt → AI.')
        const llm = settings.providers.llm
        const model = llm.type === 'anthropic' && llm.model ? llm.model : DEFAULT_CLAUDE_MODEL
        send({ runId, stage: 'script', progress: 0, message: `Claude đang viết nội dung theo chủ đề «${topic.topic.trim()}»…`, level: 'info' })
        const names = (await Promise.all(req.mediaFolders.map((f) => scanMediaFolder(f).catch(() => [] as string[])))).flat().map((p) => basename(p))
        const meter = new UsageMeter()
        const plan = await writeTopicPlan(sample, topic, names, { apiKey: key, model, meter, signal: ctrl.signal })
        send({ runId, stage: 'script', progress: 1, message: `Nội dung theo mẫu: ${plan.scenes.length} đoạn${plan.kicker ? ` · nhãn «${plan.kicker}»` : ''} (~${meter.totals.usd.toFixed(3)} USD)`, level: 'info' })
        const topicWarn = plan.missingFacts.length ? [`Cần điền số liệu thật vào chỗ «[…]» trên timeline: ${plan.missingFacts.join('; ')}`] : []
        for (const w of topicWarn) send({ runId, stage: 'script', progress: -1, message: w, level: 'warn' })
        const providers = await buildProviders(settings, await secretSnapshot(), b, style.footage.sourcePriority)
        const maxAi = settings.providers.footage.seedance?.maxPerRun ?? 6
        const aiCost = { scenes: 0, credits: 0, usd: 0 }
        const ai = cappedAiFootage(providers.footage, maxAi, (n, got) => {
          aiCost.scenes = n
          aiCost.credits += got.usage?.credits ?? 0
          aiCost.usd += got.usage?.usd ?? 0
          send({ runId, stage: 'plan', progress: -1, message: `Đã tạo ${n}/${maxAi} cảnh AI${got.usage?.credits ? ` (${got.usage.credits} credit)` : ''}`, level: 'info' })
        })
        if (!ai.length) send({ runId, stage: 'plan', progress: -1, message: 'Chưa bật nguồn AI (Seedance / ảnh OpenAI ở Cài đặt → Ảnh và nhạc) → cảnh thiếu dùng lại hình có sẵn.', level: 'warn' })
        providers.footage = [...ai, ...providers.footage.filter((f) => f.source === 'placeholder')]
        // chế độ y chang: chữ do kịch bản theo mẫu quyết định (không tự thêm tên cảnh), cảnh thiếu luôn được tạo
        const exact: EditingStyle = { ...style, footage: { ...style.footage, autoGenerate: true }, text: { ...style.text, titles: { ...style.text.titles, showSceneTitles: false } } }
        const dirMeter = new UsageMeter()
        const { project, warnings } = await withMeter(dirMeter, () => runDirector(
          {
            req: {
              ...req,
              projectName: req.projectName.trim() || plan.title,
              useLlm: true,
              direct: false,
              generateFootage: true,
              voicePaths: [],
              voiceMode: topic.voice ? 'tts' : 'estimate',
              ...(sampleMusic ? { mediaFiles: [...req.mediaFiles, sampleMusic.path], preferMusicPath: sampleMusic.path } : {}),
            },
            scriptText: topicScript(plan),
            style: exact,
            projectDir,
            runId,
            brand: null,
          },
          {
            bins: b,
            providers,
            signal: ctrl.signal,
            onProgress: (stage, progress, message, level = 'info') => send({ runId, stage, progress, message, level }),
            ...mediaServices(b, providers, settings),
          },
        ))
        warnings.unshift(...topicWarn)
        // chi phí lần dựng vào báo cáo: Claude viết nội dung + Claude đạo diễn / xem hình + cảnh AI (credit Seevio / USD)
        const cost = { topicUsd: meter.totals.usd, directorUsd: dirMeter.totals.usd, ...aiCost }
        if (project.generation) {
          project.generation.stats = {
            ...project.generation.stats,
            topicUsd: Math.round(cost.topicUsd * 10000) / 10000,
            directorUsd: Math.round(cost.directorUsd * 10000) / 10000,
            claudeUsd: Math.round((cost.topicUsd + cost.directorUsd) * 10000) / 10000,
            aiScenesMade: aiCost.scenes,
            aiCredits: aiCost.credits,
            aiUsd: Math.round(aiCost.usd * 100) / 100,
          }
        }
        send({ runId, stage: 'assemble', progress: 1, message: buildCostText(cost), level: 'info' })
        await sampleAfterBuild(project, warnings)
        const lay = applySampleLayout(project, sample, req.aspectRatio, { kickerText: plan.kicker, runId, parts: plan.scenes.map((x) => x.part) })
        if (lay.styled)
          send({ runId, stage: 'assemble', progress: 1, message: `Chép y chang ô chữ của mẫu: ${lay.styled} chữ${lay.kickers ? `, ${lay.kickers} nhãn` : ''}${lay.pinned ? ', box giữ suốt video' : ''}`, level: 'info' })
        const straight = await uprightProject(project, uprightLook, projectDir).catch(() => [] as string[])
        if (straight.length) {
          warnings.push(uprightNote(straight))
          send({ runId, stage: 'assemble', progress: 1, message: uprightNote(straight), level: 'info' })
        }
        const file = join(projectDir, 'project.json')
        await writeFile(file, JSON.stringify(project, null, 2))
        await writeFile(join(projectDir, 'project.ai-original.json'), JSON.stringify(project))
        await addRecent({ name: project.name, file, updatedAt: project.updatedAt })
        allowProjectAssets(project, file)
        return { runId, project, file, warnings }
      }
      // 0.5: thư mục dự án / A-roll có lần quay → bộ não dựng mới (hiểu kịch bản, nghe lời, nhìn hình, tự chọn lần quay)
      if (brain) return await brainAutoEdit(brainHelpers, e, req, { style, brand: brandKit, runId, signal: ctrl.signal, settings, sampleMusic })
      const providers = await buildProviders(settings, await secretSnapshot(), b, style.footage.sourcePriority)
      const brand = brandKit
      if (req.direct && settings.providers.llm.type === 'none') throw new Error('Chế độ "Claude đạo diễn toàn bộ" cần kết nối Claude — dán API key ở thẻ Kết nối Claude.')
      const { project, warnings } = await runDirector(
        { req: { ...req, useLlm: req.useLlm || Boolean(req.direct), ...(sampleMusic ? { mediaFiles: [...req.mediaFiles, sampleMusic.path], preferMusicPath: sampleMusic.path } : {}) }, scriptText, style, projectDir, runId, brand },
        {
          bins: b,
          providers,
          signal: ctrl.signal,
          onProgress: (stage, progress, message, level = 'info') => send({ runId, stage, progress, message, level }),
          ...mediaServices(b, providers, settings),
        },
      )
      await sampleAfterBuild(project, warnings)
      const straight = await uprightProject(project, uprightLook, projectDir).catch(() => [] as string[])
      if (straight.length) {
        warnings.push(uprightNote(straight))
        send({ runId, stage: 'assemble', progress: 1, message: uprightNote(straight), level: 'info' })
      }
      const file = join(projectDir, 'project.json')
      await writeFile(file, JSON.stringify(project, null, 2))
      // bản AI gốc — để sau này so với bản người dùng sửa và học kiểu edit
      await writeFile(join(projectDir, 'project.ai-original.json'), JSON.stringify(project))
      await addRecent({ name: project.name, file, updatedAt: project.updatedAt })
      allowProjectAssets(project, file)
      return { runId, project, file, warnings }
    } finally {
      runs.delete(runId)
    }
  })
  ipcMain.handle(IPC.scriptVariants, async (_e, path: string): Promise<ScriptVariantInfo[]> =>
    (await readScriptVariants(path)).map((v) => ({ title: v.title, scenes: v.scenes, columns: v.columns })),
  )
  ipcMain.handle(IPC.asrDetect, async () => detectWhisperCpp())
  ipcMain.handle(IPC.whisperStatus, () => whisperSetup.status())
  ipcMain.handle(IPC.whisperInstall, () => whisperSetup.install())
  ipcMain.handle(IPC.whisperCancel, () => whisperSetup.cancel())
  ipcMain.handle(IPC.whisperVcRedist, () => shell.openExternal(VC_REDIST_URL))
  ipcMain.handle(IPC.appCacheUsage, () => cacheUsage(paths.cache))
  ipcMain.handle(IPC.appClearCache, () => clearCache(paths.cache))
  ipcMain.handle(IPC.testClaude, (_e, key?: string, model?: string) => testClaude(key, model))
  ipcMain.handle(IPC.aiHealth, async (_e, req?: AiHealthRequest): Promise<AiHealth> => {
    const settings = req?.settings ? AppSettingsSchema.parse(req.settings) : await loadSettings()
    const saved = await secretSnapshot()
    const draft = req?.secrets ?? {}
    const secret = (n: SecretName): string | null => {
      const v = draft[n]
      if (v === null) return null
      if (typeof v === 'string' && v.trim()) return v.trim()
      return saved(n)
    }
    return checkAiHealth({
      settings,
      secret,
      testClaude: (key, model) => testClaude(key, model),
      vbeeVoices: (auth) => listVbeeVoices(auth, { maxPages: 2 }),
      elevenVoices: (key) => listElevenVoices(key),
      detectWhisper: () => detectWhisperCpp(),
    })
  })
  ipcMain.handle(IPC.copyStyle, async (_e, src: string, baseStyleId?: string): Promise<CopyStyleResult> => {
    const [settings, styles, b] = await Promise.all([loadSettings(), listStyles(), bins()])
    const base = styles.find((s) => s.id === baseStyleId) ?? styles[0]
    if (!base) throw new Error('Chưa có kiểu edit gốc')
    const llm = settings.providers.llm
    const model = llm.type === 'anthropic' ? llm.model : settings.providers.vision?.type === 'anthropic' ? settings.providers.vision.model : undefined
    const r = await copyStyleFromVideo({ bins: b, path: src, base, apiKey: await getSecret('anthropic'), model })
    const saved = await saveStyle(r.style, `Copy style từ ${basename(src)}`)
    return { style: saved, changes: r.changes, usedClaude: r.usedClaude }
  })
  const sampleSay = (e: IpcMainInvokeEvent, runId: string) => (p: Omit<SampleProgress, 'runId'>): void => {
    if (!e.sender.isDestroyed()) e.sender.send(IPC.sampleProgress, { runId, ...p } satisfies SampleProgress)
  }
  // (0.11) «Học mẫu mới» từ link / file video → mẫu của tôi (lưu luôn, dùng lúc ra lệnh)
  ipcMain.handle(IPC.capcutLearnVideo, async (e, r: CapcutLearnVideoRequest): Promise<CapcutLearnVideoResult> => {
    const ctrl = new AbortController()
    const runId = String(r?.runId ?? '')
    runs.set(runId, ctrl)
    try {
      const req: CapcutLearnVideoRequest = { runId, path: String(r.path), ...(r.title ? { title: String(r.title) } : {}), ...(r.link ? { link: String(r.link) } : {}), name: String(r.name ?? ''), ...(r.kind ? { kind: r.kind === 'beauty' ? 'beauty' : 'knowledge' } : {}) }
      const res = await runSample({ runId, files: [{ path: req.path, own: false, ...(req.link ? { link: req.link } : {}), ...(req.title ? { title: req.title } : {}) }] }, ctrl, sampleSay(e, runId))
      return { style: await learnFromVideo(res, req, await bins()), usedClaude: res.usedClaude, costUsd: res.costUsd, warnings: res.warnings }
    } finally {
      runs.delete(runId)
    }
  })
  ipcMain.handle(IPC.sampleAnalyze, async (e, req: SampleRequest): Promise<SampleResult> => {
    const ctrl = new AbortController()
    runs.set(req.runId, ctrl)
    try {
      const result = await runSample(req, ctrl, sampleSay(e, req.runId))
      // clip «của tôi» tải từ link → chép sang chỗ giữ lâu (thư mục link tạm bị dọn sau 1 ngày) để dùng âm thanh gốc
      for (const src of result.style.sample?.sources ?? []) {
        if (src.kind !== 'link' || !src.own || !src.file || !existsSync(src.file)) continue
        const keep = join(samplesDir(), 'clips', `${src.hash ?? basename(src.file, extname(src.file))}${extname(src.file)}`)
        if (!existsSync(keep)) {
          await mkdir(dirname(keep), { recursive: true })
          await copyFile(src.file, keep)
        }
        src.file = keep
      }
      return result
    } finally {
      runs.delete(req.runId)
    }
  })
  // tải tài nguyên của mẫu (nhạc miễn phí giống mẫu, SFX) — renderer chỉ gọi sau khi người dùng tick + bấm «Tải»
  ipcMain.handle(IPC.sampleAssets, async (e, req: SampleAssetRequest): Promise<{ style: EditingStyle; warnings: string[] }> => {
    const ctrl = new AbortController()
    runs.set(req.runId, ctrl)
    try {
      const b = await bins()
      const deps = sampleAssetDeps(b, ctrl.signal, (p) => {
        if (!e.sender.isDestroyed()) e.sender.send(IPC.sampleAssetProgress, { runId: req.runId, ...p } satisfies SampleAssetProgress)
      })
      const style = EditingStyleSchema.parse(req.style)
      const r = await fetchSampleAssets(style, req.keys, deps, async (family) => {
        const m = await downloadGoogleFont(family, { dir: googleFontsDir(), signal: ctrl.signal })
        allowPath(googleFontsDir())
        return m.family
      })
      const m = r.style.sample?.music?.track?.path
      if (m) allowPath(dirname(m))
      for (const x of r.style.sample?.sfx?.rules ?? []) if (x.sfx.kind === 'openverse' && x.sfx.path) allowPath(dirname(x.sfx.path))
      if (r.warnings.length) console.warn('[sample] tải tài nguyên mẫu:', r.warnings.join(' · '))
      return r
    } finally {
      runs.delete(req.runId)
    }
  })
  ipcMain.handle(IPC.sampleCancel, (_e, runId: string) => void runs.get(runId)?.abort())
  ipcMain.handle(IPC.sampleLinkStatus, () => {
    const a = ytdlpAsset(process.platform, process.arch)
    return { installed: ytdlpInstalled(ytdlpDeps()), supported: Boolean(a), sizeMB: a ? Math.round(a.size / 1048576) : 0 }
  })
  ipcMain.handle(IPC.sampleLink, async (e, req: SampleLinkRequest): Promise<SampleLinkResult> => {
    const ctrl = new AbortController()
    runs.set(req.runId, ctrl)
    const progress = (p: Omit<SampleLinkProgress, 'runId'>): void => {
      if (!e.sender.isDestroyed()) e.sender.send(IPC.sampleLinkProgress, { runId: req.runId, ...p } satisfies SampleLinkProgress)
    }
    try {
      const deps = ytdlpDeps()
      if (!CAPCUT_LINK.test(req.url.trim()) && !ytdlpInstalled(deps)) {
        if (!req.install) throw new Error('Cần cài công cụ tải video trước.')
        await installYtdlp(deps, progress, ctrl.signal)
      }
      return await fetchLink(req.url, progress, ctrl.signal)
    } finally {
      runs.delete(req.runId)
    }
  })
  // (0.18) kho mẫu trên mạng, xem thử rồi mới bấm học
  ipcMain.handle(IPC.sampleGallery, (_e, q: GalleryAsk) => galleryList({ site: q?.site === 'youtube' ? 'youtube' : 'capcut', theme: String(q?.theme ?? ''), ...(q?.words ? { words: String(q.words).slice(0, 60) } : {}) }, webDeps))
  ipcMain.handle(IPC.sampleLinkDiscard, async (_e, list: string[]) => {
    const dir = resolve(linksDir())
    for (const p of list ?? []) {
      const full = resolve(String(p))
      if (dirname(full) === dir) await rm(full, { force: true }).catch(() => undefined)
    }
  })
  // phông Google Fonts đã tải → renderer đăng ký FontFace (xem trước + xuất dùng đúng phông)
  ipcMain.handle(IPC.libGoogleFonts, async (): Promise<GoogleFontFace[]> => {
    allowPath(googleFontsDir())
    return listGoogleFonts(googleFontsDir())
  })
  ipcMain.handle(IPC.libDownloadGoogleFont, async (_e, family: string): Promise<string> => {
    const m = await downloadGoogleFont(String(family), { dir: googleFontsDir() })
    allowPath(googleFontsDir())
    return m.family
  })
  ipcMain.handle(IPC.describeMedia, async (e, list: string[]): Promise<MediaDescription[]> => {
    const settings = await loadSettings()
    const b = await bins()
    const providers = await buildProviders(settings, await secretSnapshot(), b, [])
    const svc = mediaServices(b, providers)
    if (!svc.describe) throw new Error('Chưa bật phần xem hình trong Cài đặt → AI.')
    const out: MediaDescription[] = []
    let done = 0
    await mapLimit(list, 3, async (p) => {
      try {
        const pr = await probeMedia(b, p)
        if (pr.kind === 'audio') return
        const r = await svc.describe!({ id: p, kind: pr.kind, path: p, name: basename(p), meta: pr.meta, origin: { type: 'local' }, tags: [] })
        if (r) out.push({ path: p, ...r })
      } catch {
        // bỏ qua file lỗi
      } finally {
        done++
        if (!e.sender.isDestroyed()) e.sender.send(IPC.aiProgress, { runId: 'describe', stage: 'ingest', progress: done / list.length, message: `AI thị giác ${done}/${list.length}`, level: 'info' } satisfies ProgressEvent)
      }
    })
    return out
  })
  ipcMain.handle(IPC.redoScene, async (e, r: RedoSceneRequest) => {
    const settings = await loadSettings()
    const b = await bins()
    const styles = await listStyles()
    const style = styles.find((s) => s.id === r.styleId) ?? styles[0]
    const providers = await buildProviders(settings, await secretSnapshot(), b, style.footage.sourcePriority)
    const projectDir = r.projectFile ? dirname(r.projectFile) : join(paths.projectsDir(settings), `${safeName(r.project.name)}-redo`)
    allowPath(projectDir)
    const res = await redoScene(
      { project: r.project, projectFile: r.projectFile, sceneId: r.sceneId, style, variant: r.variant, generateFootage: r.generateFootage, projectDir },
      {
        bins: b,
        providers,
        ...mediaServices(b, providers),
        onProgress: (stage, progress, message, level = 'info') => {
          if (!e.sender.isDestroyed()) e.sender.send(IPC.aiProgress, { runId: 'redo', stage, progress, message, level } satisfies ProgressEvent)
        },
      },
    )
    for (const a of res.assets) allowPath(dirname(resolveAssetPath(r.projectFile, a.path)))
    return res
  })
  ipcMain.handle(IPC.aiCancel, (_e, runId: string) => {
    runs.get(runId)?.abort()
  })
  ipcMain.handle(IPC.regenerateVoice, async (_e, r: VoiceRegenRequest) => {
    const settings = await loadSettings()
    const b = await bins()
    const providers = await buildProviders(settings, await secretSnapshot(), b, [])
    allowPath(r.projectDir)
    return synthesizeVoice(providers, b, r.text, r.projectDir, r.sceneId)
  })
  ipcMain.handle(IPC.generateFootage, async (_e, r: FootageRequest) => {
    const settings = await loadSettings()
    const b = await bins()
    const styles = await listStyles()
    const providers = await buildProviders(settings, await secretSnapshot(), b, styles[0]?.footage.sourcePriority ?? [])
    allowPath(r.projectDir)
    return generateFootageAsset(providers, b, {
      prompt: r.prompt,
      keywords: r.keywords ?? [],
      kind: r.kind,
      aspect: r.aspectRatio,
      durationSec: r.durationSec,
      projectDir: r.projectDir,
    })
  })

  // ---------- Xuất video ----------
  ipcMain.handle(IPC.exportVideo, async (e, req: ExportRequest) => {
    // người dùng bấm Xuất → chạy ngay (không xếp hàng sau job tự động)
    if (renderSlots.has('ui')) throw new Error('Đang xuất một video khác.')
    const b = await bins()
    await renderSlots.run('ui', 'Xuất video', async (signal) =>
      exportProject({
        project: req.project,
        outPath: req.outPath,
        overlays: req.textOverlays,
        quality: req.quality,
        hardware: req.hardware,
        hw: req.hardware ? await detectHw(b).catch(() => null) : null,
        resolvePath: (a) => resolveAssetPath(req.projectFile, a.path),
        bins: b,
        tmpDir: renderTmpDir('ui'),
        signal,
        // đang có job xuất song song → bớt luồng cho đỡ tranh nhau
        ...(renderSlots.active.length > 1 ? { parallel: 2 } : {}),
        onProgress: (progress, message) => {
          if (!e.sender.isDestroyed()) e.sender.send(IPC.renderProgress, { runId: 'render', stage: 'render', progress, message, level: 'info' } satisfies ProgressEvent)
        },
        onNotice: (message) => {
          if (!e.sender.isDestroyed()) e.sender.send(IPC.renderProgress, { runId: 'render', stage: 'render', progress: -1, message, level: 'warn' } satisfies ProgressEvent)
        },
      }),
      undefined,
      true,
    )
    allowPath(dirname(req.outPath))
    if (req.projectFile) void learnFromProject(req.projectFile, req.project)
    return { outPath: req.outPath }
  })
  ipcMain.handle(IPC.renderCancel, () => {
    renderSlots.cancel('ui')
  })
  // 0.9 — thumbnail cho nền tảng: Claude chọn khung → AI vẽ lại (không chữ) → dán tít app vẽ → <video>_thumb.jpg
  ipcMain.handle(IPC.renderThumbnail, async (_e, req: ThumbnailRequest): Promise<ThumbnailResult> => {
    if (!existsSync(req.video)) throw new Error('Không thấy video vừa xuất — xuất lại rồi tạo thumbnail.')
    const b = await bins()
    const settings = await loadSettings()
    const pr = await probeMedia(b, req.video)
    const key = await getSecret('anthropic')
    const out = thumbPath(req.video)
    const r = await makePlatformThumbnail(
      { video: req.video, out, width: req.width, height: req.height, durationSec: (pr.meta.duration ?? 0) / 1e6, note: req.note, overlays: req.titleOverlays, ...(req.hookSec ? { hookSec: req.hookSec } : {}) },
      { bins: b, tmpDir: app.getPath('temp'), claude: key ? { apiKey: key } : null, image: thumbImageCfg(settings.providers.footage.image, await getSecret('image')) },
    )
    allowPath(dirname(out))
    return r
  })
  ipcMain.handle(IPC.hwInfo, async () => detectHw(await bins()))

  // ---------- Proxy xem trước ----------
  ipcMain.handle(IPC.mediaProxies, async (_e, items: ProxyItem[]) => {
    if (!proxyQueue) {
      proxyQueue = new ProxyQueue(join(paths.cache, 'proxy'), bins, (ev) => {
        for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.isDestroyed()) w.webContents.send(IPC.proxyReady, ev satisfies ProxyEvent)
      })
      app.once('will-quit', () => proxyQueue?.stop())
    }
    return proxyQueue.request(items.filter((it) => existsSync(it.path)))
  })
  ipcMain.handle(IPC.mediaProxyStats, async () => {
    const dir = join(paths.cache, 'proxy')
    let count = 0
    let bytes = 0
    for (const f of await readdir(dir).catch(() => [] as string[])) {
      if (!f.endsWith('.mp4') || f.endsWith('.part.mp4')) continue
      const st = await stat(join(dir, f)).catch(() => null)
      if (!st) continue
      count++
      bytes += st.size
    }
    return { count, bytes }
  })
  ipcMain.handle(IPC.mediaProxyClear, async () => {
    proxyQueue?.stop()
    proxyQueue = null
    const dir = join(paths.cache, 'proxy')
    let n = 0
    for (const f of await readdir(dir).catch(() => [] as string[])) {
      if (!f.endsWith('.mp4')) continue
      await rm(join(dir, f), { force: true }).catch(() => undefined)
      if (!f.endsWith('.part.mp4')) n++
    }
    return n
  })
  ipcMain.handle(IPC.mediaAudioFx, async (_e, path: string, fx: AudioFxType) => bakeAudioFx(await bins(), paths.cache, path, fx))
  // (0.10) dự án → dự án CapCut mới, rồi bật CapCut
  ipcMain.handle(IPC.capcut, async (_e, req: CapcutRequest) => {
    const project = req.project ?? ProjectSchema.parse(JSON.parse(await readFile(req.file ?? '', 'utf8')))
    return sendToCapcut(project, req.file, await bins())
  })
  ipcMain.handle(IPC.reveal, (_e, p: string) => shell.showItemInFolder(p))
}
