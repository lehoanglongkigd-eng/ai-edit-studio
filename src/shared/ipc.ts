/**
 * HỢP ĐỒNG IPC giữa Renderer (UI) ↔ Main (Node/FFmpeg/AI).
 * Renderer chỉ gọi qua `window.studio` (contextBridge) — không có quyền Node trực tiếp.
 */
import type { AspectRatio, Asset, AudioFxType, AssetEye, AssetKind, AssetMeta, Clip, MusicRights, Project, WordTiming } from './schema/project'
import type { PublicSettings, SettingsUpdate } from './schema/settings'
import type { EditingStyle } from './schema/style'
import type { ObservedStats } from './styles/learn'
import type { BrandKit, LibraryKind } from './library'

/** Giao thức nội bộ để renderer đọc file media cục bộ (hỗ trợ Range cho tua video) */
export const MEDIA_SCHEME = 'studio-media'
export const mediaUrl = (absPath: string): string => `${MEDIA_SCHEME}://file/${encodeURIComponent(absPath)}`

export interface ProbeResult {
  path: string
  kind: AssetKind
  meta: AssetMeta
}

/** Kết quả nhận diện một nguồn voice (file âm thanh hoặc video tự quay) */
export interface EyeRequestItem {
  path: string
  kind: 'video' | 'image'
  durationSec?: number
}

/** Một phiên bản đã cất của kiểu edit (Bộ não Kiểu Edit) */
export interface StyleVersion {
  file: string
  at: string
  reason: string
  version: number
  samples: number
  examples: number
  corrections: number
}

/** Proxy xem trước: một video cần proxy */
export interface ProxyItem {
  path: string
  width: number
  height: number
}

export interface ProxyEvent {
  path: string
  /** null = tạo lỗi (xem trước dùng file gốc) */
  proxy: string | null
  /** số proxy còn đang chờ */
  queued: number
  error?: string
}

export interface EyeProgress {
  done: number
  total: number
  label: string
}

export interface TalkingScan {
  /** clip người nói (quay thô) — nên dùng làm voice + hình */
  talking: { path: string; durationSec: number; eye: AssetEye }[]
  /** video đã dựng sẵn (nhiều điểm cắt) — bỏ qua */
  edited: string[]
  videos: number
  /** máy có Mắt Thần nhìn hình (macOS) hay chỉ nghe tiếng */
  native: boolean
}

export interface VoiceSourceInfo {
  path: string
  isVideo: boolean
  hasAudio: boolean
  durationSec: number
  /** tỉ lệ thời gian có tiếng nói (0..1) */
  speechRatio: number
}

/** Trạng thái tự cập nhật ứng dụng */
export type UpdateState = 'disabled' | 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'latest' | 'error'
export interface UpdateStatus {
  state: UpdateState
  /** phiên bản đang chạy */
  current: string
  /** phiên bản mới (khi có) */
  version?: string
  /** ghi chú phát hành (văn bản thuần) */
  notes?: string
  /** % đã tải */
  percent?: number
  /** true: tự tải & cài (Windows, Mac đã ký số); false: mở trang tải để cài tay (Mac chưa ký số) */
  autoInstall: boolean
  /** lỗi / lý do tắt */
  message?: string
  /** lần kiểm tra này do người dùng bấm (giao diện báo kết quả kể cả khi không có bản mới) */
  interactive?: boolean
  checkedAt?: string
}

export interface AppInfo {
  version: string
  platform: string
  arch: string
  ffmpeg: { ok: boolean; path: string; version: string }
  ffprobe: { ok: boolean; path: string; version: string }
  userData: string
  projectsDir: string
  dev: boolean
}

export interface RecentProject {
  name: string
  file: string
  updatedAt: string
}

export interface OpenedProject {
  project: Project
  file: string
  warnings: string[]
  /** id các asset không tìm thấy file trên máy (media offline) */
  missing: string[]
}

export interface RecoveryItem {
  id: string
  name: string
  file: string | null
  savedAt: string
}

export interface RelinkResult {
  assetId: string
  path: string
}

export type VoiceMode = 'files' | 'tts' | 'estimate'

/** Một phương án kịch bản trong file bảng */
export interface ScriptVariantInfo {
  title: string
  scenes: number
  /** tên cột trong file → dùng vào việc gì */
  columns?: { narration: string; visual?: string; text?: string; time?: string; scene?: string; notes: string[] }
}

export interface AutoEditRequest {
  /** Do renderer tạo để có thể huỷ giữa chừng */
  runId?: string
  projectName: string
  scriptPath?: string
  scriptText?: string
  mediaFolders: string[]
  mediaFiles: string[]
  voicePaths: string[]
  voiceMode: VoiceMode
  styleId: string
  aspectRatio: AspectRatio
  generateFootage: boolean
  useLlm: boolean
  /** Dùng AI thị giác mô tả nội dung media (nếu đã cấu hình) */
  useVision?: boolean
  /** Chọn đoạn đẹp trong video dài (phân tích sáng/màu/chuyển động/điểm cắt) */
  smartSegments?: boolean
  /** Chuẩn bị voice từ file/VIDEO: tách tiếng, lọc ồn, cân âm lượng (clean); rút khoảng lặng dài (compactPauses) */
  voicePrep?: { clean: boolean; compactPauses: boolean }
  /** Voice là VIDEO tự quay → dùng luôn hình người nói làm cảnh chính (A-roll), cắt lặng đồng bộ hình + tiếng, B-roll phủ lên */
  aroll?: boolean
  /** Kịch bản .docx có nhiều bảng (nhiều phương án) → dùng bảng thứ mấy (0 = bảng đầu) */
  scriptVariant?: number
  /** Thư mục dự án (chứa project.json + footage AI tạo). Bỏ trống = tự tạo trong thư mục Projects */
  projectDir?: string
  /** Bộ nhận diện thương hiệu (id trong thư viện): phông, màu, logo, hotline, quy tắc guideline */
  brandId?: string
  /** Claude đạo diễn toàn bộ: chữ trên màn hình, sticker, chuyển cảnh, màu từng cảnh, lời kêu gọi cuối */
  direct?: boolean
  /** 'script' (mặc định) = dựng theo kịch bản + voice · 'montage' = CHỈ NHẠC + VIDEO, AI tự hiểu clip & cắt khoảnh khắc */
  mode?: 'script' | 'montage'
  montage?: MontageOptions
}

export interface MontageOptions {
  /** file nhạc (bỏ trống = tự tìm file nhạc trong thư mục media) */
  musicPath?: string
  /** độ dài mong muốn (giây); 0/bỏ trống = tự chọn theo nội dung & nhạc */
  durationSec?: number
  /** gợi ý chủ đề (vd "nấu bò kho") — AI vẫn tự xem hiểu clip */
  topic?: string
  /** Claude xem & hiểu từng clip (mặc định bật khi đã kết nối) */
  useClaude?: boolean
  /** whoosh ở chuyển cảnh */
  sfx?: boolean
  /** chữ mở đầu + lời kêu gọi cuối do Claude viết */
  title?: boolean
  /** giữ tiếng gốc của clip (nhỏ, dưới nhạc) */
  keepOriginalAudio?: boolean
}

export type DirectorStage = 'ingest' | 'script' | 'voice' | 'plan' | 'footage' | 'assemble' | 'done'

export interface ProgressEvent {
  runId: string
  stage: DirectorStage | 'render'
  /** 0..1 */
  progress: number
  message: string
  level: 'info' | 'warn' | 'error'
}

export interface AutoEditResult {
  runId: string
  project: Project
  file: string
  warnings: string[]
}

export interface VoiceRegenRequest {
  projectDir: string
  text: string
  sceneId?: string
}

export interface VoiceRegenResult {
  asset: Asset
  words?: WordTiming[]
}

export interface FootageRequest {
  projectDir: string
  prompt: string
  kind: 'image' | 'video' | 'any'
  aspectRatio: AspectRatio
  durationSec: number
  sceneId?: string
  keywords?: string[]
}

/** Chữ được renderer vẽ sẵn thành PNG (đúng font/tiếng Việt) để FFmpeg ghép */
export interface TextOverlay {
  clipId: string
  pngBase64: string
  /** Toạ độ góc trái trên (pixel khung hình) */
  x: number
  y: number
  width: number
  height: number
  /** Chữ động (pop/đánh máy/karaoke): các ảnh khác nhau + trình tự hiển thị (thời lượng µs) — phủ từ đầu tới cuối clip */
  sequence?: { images: string[]; frames: { image: number; duration: number }[] }
}

export type ExportQuality = 'draft' | 'standard' | 'high'

/** Tăng tốc phần cứng dò được trên máy */
export interface HwInfo {
  /** bộ mã hoá H.264 phần cứng chạy được (null = không có → libx264) */
  encoder: string | null
  encoderLabel: string | null
  /** -hwaccel cho giải mã */
  decode: string | null
  /** các encoder đã thử */
  tried: string[]
}

export interface ExportRequest {
  project: Project
  projectFile: string | null
  outPath: string
  textOverlays: TextOverlay[]
  quality: ExportQuality
  hardware: boolean
}

export interface MediaDescription {
  path: string
  description: string
  tags: string[]
}

export interface BeatInfo {
  bpm: number
  /** giây (theo file nguồn) */
  beats: number[]
  confidence: number
}

export interface RedoSceneRequest {
  project: Project
  projectFile: string | null
  sceneId: string
  styleId: string
  /** tăng dần để ra phương án khác */
  variant: number
  generateFootage: boolean
}

export interface RedoSceneResult {
  /** clip hình mới cho track chính & lớp phủ của phân cảnh */
  main: Clip[]
  overlay: Clip[]
  /** asset mới (footage tạo/tải thêm) */
  assets: Asset[]
  /** id clip AI (chưa chỉnh tay) cần gỡ khỏi phân cảnh */
  removeIds: string[]
  warnings: string[]
}

export interface ReferenceAnalysis {
  path: string
  durationSec: number
  cutTimesSec: number[]
  stats: ObservedStats
}

/** Bài nhạc vừa tải về từ thư viện nhạc trong app */
/** SFX của tôi (file trong thư viện) */
export interface SfxFile {
  path: string
  name: string
  addedAt: number
}

export interface MusicDownload {
  path: string
  sourceId: string
  sourceName: string
  license: string
  pageUrl?: string
  isAudio: boolean
  /** tải từ kho SFX (Pixabay Sound Effects) → nằm trong SFX của tôi */
  sfx?: boolean
}

export interface CopyStyleResult {
  style: EditingStyle
  changes: string[]
  /** true = Claude đã xem khung hình; false = chỉ chép nhịp cắt + tông màu */
  usedClaude: boolean
}

export interface DialogFilter {
  name: string
  extensions: string[]
}

export interface StudioApi {
  app: {
    info(): Promise<AppInfo>
    /** Main yêu cầu mở dự án (tham số dòng lệnh --open, mở file từ Finder/Explorer) */
    onOpenProject(cb: (file: string) => void): () => void
    /** Báo cho main biết giao diện đã sẵn sàng (dùng cho chế độ smoke-test) */
    ready(): void
    /** Báo trạng thái chưa lưu → main hỏi trước khi đóng cửa sổ */
    setDirty(state: { dirty: boolean; projectId: string | null }): void
    /** Main yêu cầu lưu rồi đóng (người dùng chọn "Lưu" khi thoát) */
    onSaveAndClose(cb: () => void): () => void
    /** Đóng cửa sổ ngay (sau khi đã lưu) */
    closeNow(): void
  }
  update: {
    status(): Promise<UpdateStatus>
    /** Kiểm tra bản mới ngay (người dùng bấm) */
    check(): Promise<UpdateStatus>
    /** Khởi động lại và cài bản đã tải (gọi sau khi đã lưu dự án) */
    install(): Promise<void>
    /** Mở trang tải bản mới (Mac chưa ký số: người dùng tự cài đè) */
    openDownload(): Promise<void>
    onStatus(cb: (s: UpdateStatus) => void): () => void
  }
  dialog: {
    openFiles(opts: { title?: string; filters?: DialogFilter[]; multi?: boolean }): Promise<string[]>
    openFolder(opts?: { title?: string }): Promise<string | null>
    saveFile(opts: { title?: string; defaultPath?: string; filters?: DialogFilter[] }): Promise<string | null>
  }
  media: {
    probe(paths: string[]): Promise<ProbeResult[]>
    scan(folder: string): Promise<string[]>
    thumbnail(path: string, atSec?: number): Promise<string | null>
    waveform(path: string): Promise<number[] | null>
    analyzeReference(path: string): Promise<ReferenceAnalysis>
    /** Trích 1 khung hình (PNG) — dùng cho "Đóng băng khung" */
    extractFrame(path: string, atSec: number, projectFile: string | null): Promise<ProbeResult>
    /** Tìm lại media bị thiếu trong một thư mục (khớp tên file, ưu tiên cùng dung lượng) */
    relink(folder: string, wanted: { assetId: string; name: string; sizeBytes?: number }[]): Promise<RelinkResult[]>
    /** Kiểm tra file nào không tồn tại */
    missing(paths: string[]): Promise<string[]>
    /** Phát hiện nhịp (beat) của file nhạc */
    beats(path: string): Promise<BeatInfo>
    /** Nhận diện nguồn voice: video/âm thanh, có giọng nói không */
    inspectVoice(paths: string[]): Promise<VoiceSourceInfo[]>
    /** "Mắt Thần" xem media: mặt người, chữ trên hình, tiếng nói, điểm cắt → vai trò (có cache) */
    eye(items: EyeRequestItem[]): Promise<(AssetEye | null)[]>
    /** Quét thư mục/file media tìm clip NGƯỜI NÓI (quay thô) để dùng làm voice + hình, thay vì đọc TTS */
    findTalking(folders: string[], files: string[]): Promise<TalkingScan>
    /** Tiến độ Mắt Thần */
    onEyeProgress(cb: (p: EyeProgress) => void): () => void
    /** Proxy xem trước: trả về proxy đã có; video chưa có thì xếp hàng tạo nền (báo qua onProxyReady) */
    proxies(items: ProxyItem[]): Promise<Record<string, string | null>>
    onProxyReady(cb: (e: ProxyEvent) => void): () => void
    /** Số file & dung lượng proxy đang lưu */
    proxyStats(): Promise<{ count: number; bytes: number }>
    /** Xoá toàn bộ proxy (dừng các proxy đang tạo); trả về số file đã xoá */
    proxyClear(): Promise<number>
    /** Preview hiệu ứng âm thanh: file nguồn đã áp hiệu ứng (cache) */
    audioFx(path: string, fx: AudioFxType): Promise<string>
    /** Đường dẫn thật của file kéo-thả (Electron webUtils) */
    pathForFile(file: File): string
  }
  project: {
    save(project: Project, file?: string | null): Promise<string | null>
    open(file?: string): Promise<OpenedProject | null>
    recent(): Promise<RecentProject[]>
    resolveAssetPath(file: string | null, assetPath: string): Promise<string>
    /** Tự lưu bản khôi phục (không ghi đè file dự án) */
    autosave(project: Project, file: string | null): Promise<void>
    recoveries(): Promise<RecoveryItem[]>
    restore(id: string): Promise<OpenedProject | null>
    discardRecovery(id: string): Promise<void>
    /** Bản AI dựng gốc (lưu cạnh project.json) — để học từ chỉnh sửa */
    aiOriginal(file: string): Promise<Project | null>
  }
  styles: {
    list(): Promise<EditingStyle[]>
    /** `reason`: ghi vào lịch sử phiên bản của Bộ não (vd "Tự học khi xuất video") */
    save(style: EditingStyle, reason?: string): Promise<EditingStyle>
    remove(id: string): Promise<void>
    /** nạp kiểu edit (.json), quy tắc (.txt/.md) hoặc cả bộ não (.aibrain) — trả về kiểu đầu tiên */
    importFile(): Promise<EditingStyle | null>
    exportFile(style: EditingStyle): Promise<string | null>
    /** Bộ não Kiểu Edit: các phiên bản đã cất (mới nhất trước) */
    versions(id: string): Promise<StyleVersion[]>
    restore(id: string, file: string): Promise<EditingStyle>
    /** xuất các kiểu edit thành một file bộ não .aibrain */
    exportBrain(styles: EditingStyle[]): Promise<string | null>
  }
  settings: {
    get(): Promise<PublicSettings>
    update(update: SettingsUpdate): Promise<PublicSettings>
  }
  ai: {
    autoEdit(req: AutoEditRequest): Promise<AutoEditResult>
    cancel(runId: string): Promise<void>
    regenerateVoice(req: VoiceRegenRequest): Promise<VoiceRegenResult>
    generateFootage(req: FootageRequest): Promise<Asset | null>
    /** AI thị giác mô tả nội dung media */
    describeMedia(paths: string[]): Promise<MediaDescription[]>
    /** Dựng lại hình ảnh một phân cảnh (giữ phần người dùng đã sửa) */
    redoScene(req: RedoSceneRequest): Promise<RedoSceneResult>
    /** Các phương án kịch bản trong file bảng (Word/Excel) — rỗng nếu không phải kịch bản bảng */
    scriptVariants(path: string): Promise<ScriptVariantInfo[]>
    /** Kiểm tra kết nối Claude (key mới dán hoặc key đã lưu) */
    testClaude(apiKey?: string, model?: string): Promise<{ ok: boolean; message: string }>
    /** Copy style từ video mẫu → kiểu edit mới (đã lưu). Có Claude thì phân tích cả chữ/sticker/màu/chuyển cảnh */
    copyStyle(path: string, baseStyleId?: string): Promise<CopyStyleResult>
    /** Tìm whisper.cpp + model đã cài trên máy (null nếu không có) */
    detectWhisper(): Promise<{ binaryPath: string; modelPath: string } | null>
    onProgress(cb: (e: ProgressEvent) => void): () => void
  }
  /** Nhạc: thư viện nhạc có giấy phép (đăng nhập TikTok/YouTube trong app), kiểm tra bản quyền */
  music: {
    /** Mở nguồn nhạc trong cửa sổ riêng của app (nhớ đăng nhập); bài tải về báo qua onDownloaded */
    openLibrary(sourceId: string): Promise<void>
    openExternal(sourceId: string): Promise<void>
    /** Kiểm tra bản quyền; fingerprint = gửi 15 giây nhạc lên AudD để nhận diện bài (cần key AudD) */
    checkRights(list: { path: string; license?: string; provider?: string }[], fingerprint: boolean): Promise<{ rights: MusicRights[]; errors: string[] }>
    onDownloaded(cb: (d: MusicDownload) => void): () => void
  }
  /** Kho SFX: dựng sẵn (tạo bằng FFmpeg), SFX của tôi */
  sfx: {
    /** đường dẫn file .wav của SFX dựng sẵn (tạo lần đầu) */
    ensure(id: string): Promise<string>
    listMine(): Promise<SfxFile[]>
    /** không truyền file → mở hộp chọn file */
    importFiles(files?: string[]): Promise<SfxFile[]>
    remove(path: string): Promise<void>
  }
  /** Thư viện của tôi: kiểu chữ, template, bộ nhận diện thương hiệu, sticker */
  library: {
    list(kind: LibraryKind): Promise<unknown[]>
    save(kind: LibraryKind, item: { id: string }): Promise<void>
    remove(kind: LibraryKind, id: string): Promise<void>
    /** Ghi PNG sticker đã vẽ (base64) cạnh dự án; trả về đường dẫn tuyệt đối */
    stickerFile(key: string, pngBase64: string, projectFile: string | null): Promise<string>
    /** Sticker của tôi (mới nhất trước) */
    customStickers(): Promise<string[]>
    importStickers(): Promise<string[]>
    removeSticker(path: string): Promise<void>
    /** Chọn & chép logo / phông chữ vào thư viện */
    importFile(kind: 'logo' | 'font'): Promise<string[]>
    importBrand(): Promise<BrandKit | null>
    exportBrand(kit: BrandKit): Promise<string | null>
    /** Claude đọc file guideline PDF → bản nháp bộ nhận diện (chưa lưu) */
    brandFromPdf(path: string): Promise<{ kit: BrandKit; logoNotes: string[] }>
  }
  render: {
    exportVideo(req: ExportRequest): Promise<{ outPath: string }>
    /** bộ mã hoá/giải mã phần cứng dò được trên máy */
    hwInfo(): Promise<HwInfo>
    cancel(): Promise<void>
    onProgress(cb: (e: ProgressEvent) => void): () => void
    reveal(path: string): Promise<void>
  }
}

/** Tên kênh IPC (invoke/handle) */
export const IPC = {
  appInfo: 'app:info',
  appOpenProject: 'app:openProject',
  appReady: 'app:ready',
  appSetDirty: 'app:setDirty',
  appSaveAndClose: 'app:saveAndClose',
  appCloseNow: 'app:closeNow',
  updateStatus: 'update:status',
  updateCheck: 'update:check',
  updateInstall: 'update:install',
  updateOpenDownload: 'update:openDownload',
  updateEvent: 'update:event',
  extractFrame: 'media:extractFrame',
  beats: 'media:beats',
  inspectVoice: 'media:inspectVoice',
  mediaEye: 'media:eye',
  findTalking: 'media:findTalking',
  eyeProgress: 'media:eyeProgress',
  mediaProxies: 'media:proxies',
  mediaProxyStats: 'media:proxy-stats',
  mediaProxyClear: 'media:proxy-clear',
  mediaAudioFx: 'media:audio-fx',
  sfxEnsure: 'sfx:ensure',
  sfxListMine: 'sfx:list-mine',
  sfxImport: 'sfx:import',
  sfxRemove: 'sfx:remove',
  proxyReady: 'media:proxyReady',
  scriptVariants: 'ai:scriptVariants',
  asrDetect: 'ai:asrDetect',
  aiOriginal: 'project:aiOriginal',
  describeMedia: 'ai:describeMedia',
  redoScene: 'ai:redoScene',
  relink: 'media:relink',
  missing: 'media:missing',
  autosave: 'project:autosave',
  recoveries: 'project:recoveries',
  restore: 'project:restore',
  discardRecovery: 'project:discardRecovery',
  openFiles: 'dialog:openFiles',
  openFolder: 'dialog:openFolder',
  saveFile: 'dialog:saveFile',
  probe: 'media:probe',
  scan: 'media:scan',
  thumbnail: 'media:thumbnail',
  waveform: 'media:waveform',
  analyzeReference: 'media:analyzeReference',
  projectSave: 'project:save',
  projectOpen: 'project:open',
  projectRecent: 'project:recent',
  resolveAssetPath: 'project:resolveAssetPath',
  stylesList: 'styles:list',
  stylesSave: 'styles:save',
  stylesRemove: 'styles:remove',
  stylesImport: 'styles:import',
  stylesExport: 'styles:export',
  stylesVersions: 'styles:versions',
  stylesRestore: 'styles:restore',
  stylesExportBrain: 'styles:exportBrain',
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  autoEdit: 'ai:autoEdit',
  aiCancel: 'ai:cancel',
  regenerateVoice: 'ai:regenerateVoice',
  generateFootage: 'ai:generateFootage',
  aiProgress: 'ai:progress',
  exportVideo: 'render:export',
  renderCancel: 'render:cancel',
  hwInfo: 'render:hwInfo',
  renderProgress: 'render:progress',
  reveal: 'render:reveal',
  libList: 'lib:list',
  libSave: 'lib:save',
  libRemove: 'lib:remove',
  libStickerFile: 'lib:stickerFile',
  libCustomStickers: 'lib:customStickers',
  libImportStickers: 'lib:importStickers',
  libRemoveSticker: 'lib:removeSticker',
  libImportFile: 'lib:importFile',
  libImportBrand: 'lib:importBrand',
  libExportBrand: 'lib:exportBrand',
  libBrandFromPdf: 'lib:brandFromPdf',
  musicOpenLibrary: 'music:openLibrary',
  musicOpenExternal: 'music:openExternal',
  musicCheckRights: 'music:checkRights',
  musicDownloaded: 'music:downloaded',
  testClaude: 'ai:testClaude',
  copyStyle: 'ai:copyStyle',
} as const
