/**
 * HỢP ĐỒNG IPC giữa Renderer (UI) ↔ Main (Node/FFmpeg/AI).
 * Renderer chỉ gọi qua `window.studio` (contextBridge) — không có quyền Node trực tiếp.
 */
import type { PhoneInfo } from './phone'
import type { GalleryAsk, GalleryItem } from './gallery'
import type { CapcutDraftInfo, CapcutLearnRequest, CapcutLearnVideoRequest, CapcutLearnVideoResult, CapcutStyle, SampleAbout } from './capcut-style'
import type { AspectRatio, Asset, AudioFxType, AssetEye, AssetKind, AssetMeta, Clip, ColorAdjust, MusicRights, Project, WordTiming } from './schema/project'
import type { AppSettings, PublicSettings, SecretName, SettingsUpdate, TtsProvider } from './schema/settings'
import type { AiHealth } from './ai-health'
import type { EditingStyle } from './schema/style'
import type { ObservedStats } from './styles/learn'
import type { BrandKit, LibraryKind } from './library'
import type { BrainReport } from './brain/report'
import type { IgnoredFile, MediaRole } from './brain/media-index'
import type { ScriptLint } from './brain/script-spec'
import type { ScriptBrief, ScriptDoc } from './brain/script-doc'
import type { VoiceAiItem } from './brain/voice-ai'
import type { SourceScan } from './control'
import type { LibTrack, MusicMood } from './music-mood'
import type { JobPlan, JobState, TemplateJobInput } from './templates/job'
import type { HookScriptItem } from './templates/hook-script'
import type { ElevenVoice, TtsKeys, VbeeVoice, VoiceEmotion, VoiceRegion } from './tts-voices'
import type { VoiceTraits } from './voice-match'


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
  /** (0.9.1) bản Intel (x64) đang chạy qua Rosetta trên máy Apple Silicon → chậm hơn ~2 lần, nên cài bản arm64 */
  rosetta?: boolean
  ffmpeg: { ok: boolean; path: string; version: string }
  ffprobe: { ok: boolean; path: string; version: string }
  userData: string
  projectsDir: string
  /** (0.17) nơi lưu video app tự xuất */
  outDir: string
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
  columns?: { narration: string; vo?: string; visual?: string; text?: string; time?: string; scene?: string; notes: string[] }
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
  /** 0.5 — chế độ "Thư mục dự án": app tự nhận kịch bản/lần quay/B-roll/clip mẫu trong thư mục này */
  projectFolder?: string
  /** clip mẫu để học nhịp/chữ/màu (chế độ thư mục dự án) */
  referencePaths?: string[]
  /** tắt bộ não Claude, chỉ dựng bằng bộ não offline */
  offlineBrain?: boolean
  /** 0.5 — câu chưa có tiếng (không lần quay host, không file voice): 'tts' = AI đọc (mặc định) · 'silent' = chỉ B-roll + chữ */
  missingVoice?: 'tts' | 'silent'
  /** giọng AI cho lần dựng này (bỏ trống = theo Cài đặt AI) */
  tts?: TtsProvider
  /**
   * 0.5.1 — "Ghi nhanh" thay file kịch bản (chế độ thư mục dự án): mỗi dòng một câu voice (AI đọc / file voice khớp),
   * "Host:" = câu host nói trước máy, dòng trống = cảnh mới, "Chữ:" / "Hình:" = chữ trên màn hình / gợi ý hình
   */
  quickScript?: string
  /** 0.5.1 — lời dặn cách edit cho lần dựng này (Claude đạo diễn làm theo) */
  editNotes?: string
  /** 0.8 — nhạc ưu tiên (Edit theo mẫu; app tự đặt, không phải lựa chọn trên giao diện) */
  preferMusicPath?: string
  /**
   * 0.9 — Edit theo mẫu + chủ đề (kiểu edit `styleId` phải có mẫu đã học): Claude viết nội dung mới đúng khuôn mẫu theo
   * chủ đề, chọn footage đúng chủ đề trong `mediaFolders`, thiếu cảnh → tạo bằng AI; sau đó chép y chang ô chữ / nhạc / SFX.
   */
  sampleTopic?: {
    topic: string
    details?: string
    durationSec?: number
    voice: boolean
    /** (0.9.2) hook người dùng chốt cho video này — đoạn HOOK dùng nguyên văn */
    hook?: string
    /** (0.9.2) nội dung / lời đọc có sẵn (từ file kịch bản hoặc gõ) — chia vào các đoạn, giữ lời */
    script?: string
    /** (0.9.2) video thứ mấy trong lượt nhiều video cùng chủ đề (để mỗi video một góc khác) */
    variant?: { index: number; total: number }
  }
}

export interface MontageOptions {
  /** file nhạc (bỏ trống = tự tìm file nhạc trong thư mục media) */
  musicPath?: string
  /** vào bài nhạc từ giây này (Edit theo mẫu: canh đoạn bùng nổ đúng giây như mẫu); 0 = từ đầu */
  musicInSec?: number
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

export type DirectorStage = 'ingest' | 'index' | 'script' | 'voice' | 'think' | 'plan' | 'footage' | 'assemble' | 'qa' | 'done'

export interface ProgressEvent {
  runId: string
  stage: DirectorStage | 'render'
  /** 0..1 */
  progress: number
  message: string
  level: 'info' | 'warn' | 'error'
}

/** 0.7.2 — tự cài nhận lời nói (whisper.cpp + model) */
export interface WhisperPlan {
  /** found = đã có trên máy · download = app tự tải (Windows) · brew = Mac cần `brew install whisper-cpp` · unsupported = tự cài tay */
  binary: { status: 'found' | 'download' | 'brew' | 'unsupported'; path?: string; mb?: number }
  model: { status: 'found' | 'download'; path?: string; name?: string; mb?: number; doneMB?: number }
  /** còn phải tải (MB) */
  downloadMB: number
  build: string
}

export interface WhisperInstallEvent {
  state: 'idle' | 'running' | 'done' | 'error'
  step?: 'plan' | 'binary' | 'check' | 'model' | 'save'
  received?: number
  total?: number
  bytesPerSec?: number
  message?: string
  /** cancel · vcredist (Windows thiếu bộ Visual C++) · brew · disk · network · corrupt · broken · unsupported */
  code?: string
  binaryPath?: string
  modelPath?: string
}

/** Bộ nhớ đệm (userData/cache) */
export interface CacheUsage {
  /** toàn bộ cache (kể cả proxy) */
  bytes: number
  /** phần dọn được (phân tích, ảnh thu nhỏ, sóng âm, file tạm…) */
  clearable: number
  files: number
}

export interface WhisperStatus {
  plan: WhisperPlan
  /** lượt cài gần nhất (đang chạy / lỗi / xong) */
  progress: WhisperInstallEvent
}

export interface AutoEditResult {
  runId: string
  project: Project
  file: string
  warnings: string[]
  /** 0.5: báo cáo của bộ não dựng (chế độ A-roll / thư mục dự án) */
  report?: BrainReport
}

/** Kết quả "AI hiểu được" khi chọn một thư mục dự án */
export interface ProjectScanResult {
  root: string
  /** đúng cây thư mục chuẩn NSV */
  standard: boolean
  /** `quick` = kịch bản gõ ở ô «Ghi nhanh» của hộp Dựng (path rỗng) */
  script: { path: string; scenes: number; lines: number; screenTexts: number; lint: ScriptLint[]; variants: number; quick?: boolean } | null
  /** các file kịch bản khác tìm thấy (để chọn) */
  scriptCandidates: string[]
  files: { path: string; name: string; kind: 'video' | 'image' | 'audio'; role: MediaRole; why: string; durationSec?: number }[]
  ignored: IgnoredFile[]
  /** ước tính chi phí Claude (USD) nếu dùng bộ não Claude */
  estimateUsd: number | null
  /** nguồn tiếng dự kiến theo cột Host / Voice của kịch bản (null = chưa có kịch bản) */
  speech: ProjectSpeechPlan | null
  warnings: string[]
}

/** 0.5.1 — ô «Ghi nhanh» của hộp Dựng: hiểu được gì (đếm ngay khi gõ, không quét lại thư mục) */
export interface QuickScriptInfo {
  script: ProjectScanResult['script']
  speech: ProjectSpeechPlan | null
  /** ước thời lượng đọc (giây) theo tốc độ đọc của kiểu edit */
  estSec: number
}

/** Mỗi câu thoại lấy tiếng từ đâu (trước khi dựng) */
export interface ProjectSpeechPlan {
  /** câu host nói trước máy */
  host: number
  /** câu voice đọc thuyết minh */
  vo: number
  /** câu chung (kịch bản chỉ có một cột lời) — app tự chọn host hay voice */
  auto: number
  /** file voice thu sẵn (không tính voice AI) */
  voiceFiles: number
  /** câu đã có voice AI tạo sẵn ở trang Kịch bản & Voice (khớp chữ) */
  aiReady: number
  /** giọng AI dùng lần trước cho dự án này */
  aiTts: TtsProvider | null
  /** thư mục voice AI (vd 03_Voice/AI) */
  aiDir: string
}

// ───────── 0.5: trang Kịch bản & Voice ─────────

export interface ScriptWriteRequest {
  runId: string
  brief: ScriptBrief
}

export interface ScriptReviseRequest {
  runId: string
  doc: ScriptDoc
  instruction: string
  brief?: ScriptBrief
}

export interface ScriptWriteResult {
  docs: ScriptDoc[]
  /** ghi chú của Claude (ý tưởng, lưu ý quay) */
  notes: string
  costUsd: number
  model: string
}

export interface ScriptOpenResult {
  path: string
  docs: ScriptDoc[]
}

export interface ScriptSaveOptions {
  path?: string
  projectFolder?: string
  name?: string
  /** ghi thẳng vào thư mục kịch bản của dự án (không hỏi); trùng tên file khác → thêm số */
  auto?: boolean
  /** file đã lưu lần trước (auto: ghi đè đúng file này nếu trùng tên) */
  previous?: string
}

export interface ScriptCheck {
  lint: ScriptLint[]
  /** ước thời lượng đọc từng cảnh (giây) */
  scenes: { sec: number; hostSec: number; voSec: number }[]
  totalSec: number
  lines: { host: number; vo: number }
}

/** Các giọng dùng được trên máy này */
export interface VoiceOptions {
  /** giọng của hệ điều hành (macOS say / Windows SAPI) */
  system: { name: string; lang: string }[]
  /** đã lưu key cho engine nào */
  keys: TtsKeys
  /** giọng trong Cài đặt AI */
  settings: TtsProvider
  /** (0.12) giọng CapCut hay dùng (theo các dự án trên máy), nhiều nhất đứng đầu */
  capcut?: string[]
}

export interface VoiceManifestInfo {
  /** thư mục voice AI (file = dir + item.file) */
  dir: string
  /** giọng dùng lần gần nhất */
  tts: TtsProvider | null
  items: VoiceAiItem[]
}

export interface VoiceGenerateRequest {
  runId: string
  projectFolder: string
  /** null = theo Cài đặt AI */
  tts: TtsProvider | null
  lines: { text: string; lineId?: string; scene?: string }[]
  /** tạo lại cả câu đã có */
  force?: boolean
}

export interface VoiceGenerateResult {
  dir: string
  items: (VoiceAiItem | null)[]
  errors: string[]
  created: number
  reused: number
}

export interface BrainReviseRequest {
  runId?: string
  /** đường dẫn project.json của bản dựng */
  projectFile: string
  /** dự án hiện tại trong editor (để giữ phần người dùng đã sửa) */
  project: Project
  instruction: string
}

export interface BrainSwapRequest {
  projectFile: string
  project: Project
  sceneId: string
  lineId: string
  takeId: string
}

export interface GradeAutoResult {
  /** clipId → chỉnh màu cân sáng/cân trắng */
  clips: Record<string, ColorAdjust>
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

/** (0.10) Mở trong CapCut: dự án đang mở (`project`), hoặc chỉ file dự án trên máy */
export interface CapcutRequest {
  project?: Project
  file: string | null
}
export interface CapcutResult {
  /** tên dự án trong CapCut */
  name: string
  folder: string
  /** thứ không mang sang được / phông thay thế */
  notes: string[]
  /** đã bật CapCut lên */
  opened: boolean
  /** CapCut vốn đang mở (không bật lại) */
  running: boolean
}

/** Chữ được renderer vẽ sẵn thành PNG (đúng font/tiếng Việt) để FFmpeg ghép */
export interface ThumbnailRequest {
  /** MP4 vừa xuất */
  video: string
  /** khung của dự án (px) — tít đã vẽ theo khung này; thumbnail cùng kích thước (kể cả khi xuất bản nháp nhỏ hơn) */
  width: number
  height: number
  /** ghi chú kiểu ảnh */
  note: string
  /** tít đã vẽ bằng bộ vẽ chữ của app (toạ độ theo khung video) — rỗng = không tít */
  titleOverlays?: TextOverlay[]
  /** độ dài đoạn hook (giây) để ưu tiên khung hình */
  hookSec?: number
}

export interface ThumbnailResult {
  /** `<video>_thumb.jpg` */
  path: string
  frameSec: number
  redrawn: boolean
  titled: boolean
  by: 'claude' | 'auto'
  warnings: string[]
  /** (0.9) tiền Claude chọn khung / ảnh AI vẽ lại (USD); ảnh của model chưa biết giá → chỉ có token */
  claudeUsd?: number
  imageUsd?: number
  imageTokens?: number
}

/** chi phí một thumbnail cho dòng mô tả (hàm thuần): «~$0.06 (ảnh AI $0.05 + Claude $0.01)» */
export function thumbCostText(r: Pick<ThumbnailResult, 'claudeUsd' | 'imageUsd' | 'imageTokens' | 'redrawn'>): string {
  const total = (r.claudeUsd ?? 0) + (r.imageUsd ?? 0)
  const img = r.redrawn ? (r.imageUsd != null ? `ảnh AI $${r.imageUsd.toFixed(3)}` : r.imageTokens ? `ảnh AI ${Math.round(r.imageTokens / 1000)}k token, chưa rõ giá` : 'ảnh AI chưa rõ giá') : ''
  const cl = r.claudeUsd ? `Claude $${r.claudeUsd.toFixed(3)}` : ''
  const parts = [img, cl].filter(Boolean)
  if (!parts.length) return ''
  return total ? `~$${total.toFixed(3)} (${parts.join(' + ')})` : parts.join(' + ')
}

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

export interface ElevenListQuery {
  /** thêm thư viện cộng đồng (lọc tiếng Việt) */
  shared?: boolean
  search?: string
  region?: VoiceRegion
  refresh?: boolean
}
export interface ElevenListResult {
  voices: ElevenVoice[]
  /** lỗi (chưa có key, key sai…) — danh sách có thể rỗng */
  error?: string
}

export interface VbeeListResult {
  voices: VbeeVoice[]
  /** true = lấy từ tài khoản Vbee; false = danh sách mẫu (chưa có key / lỗi) */
  fromAccount: boolean
  error?: string
}

export interface MusicLibInfo {
  tracks: LibTrack[]
  byMood: Record<MusicMood, number>
  folders: string[]
  online: boolean
  scannedAt: number
}

export interface ControlInfo {
  enabled: boolean
  /** cổng điều khiển đang chạy */
  running: boolean
  port?: number
  /** file cầu MCP đã có trong bản cài (bản dev cần build trước) */
  bridgeReady: boolean
  claudeDesktop: { configPath: string; installed: boolean; stale: boolean }
  /** lệnh thêm vào Claude Code (copy chạy trong Terminal) */
  claudeCodeCommand: string
}

/** Cửa sổ ẩn vẽ chữ: main gửi dự án, renderer trả các ảnh chữ (để job tự động xuất video khi không mở giao diện) */
export interface RasterJob {
  id: string
  project: Project
}
export interface RasterResult {
  id: string
  overlays?: TextOverlay[]
  error?: string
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

/** (0.18) máy quay trong một clip: đoạn nào rung, đoạn nào lia / đẩy êm, kèm một câu cho người dùng */
export interface ClipSteady {
  dur: number
  marks: { from: number; to: number; kind: 'shaky' | 'move' }[]
  /** rung cả clip: app sẽ không dùng */
  bad: boolean
  say: string
}

/** (0.9.4) gợi ý của bước «Lọc source» cho một file */
export interface SourceFilterItem {
  path: string
  name: string
  kind: 'video' | 'image'
  durationSec: number
  /** true = nên dùng · false = nên bỏ */
  keep: boolean
  /** lý do nên bỏ (tiếng Việt, ngắn) — rỗng khi giữ */
  why: string
  /** lưu ý khi vẫn giữ (VD có logo TikTok — video tải về) */
  note?: string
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

/** 0.8 — «Edit theo mẫu»: học kiểu edit từ clip mẫu và/hoặc câu lệnh */
export interface SampleRequest {
  runId: string
  /** clip mẫu trên máy (tối đa 5); own = clip của bạn (được dùng âm thanh gốc); link = tải từ link TikTok / YouTube */
  files: { path: string; own: boolean; link?: string; title?: string }[]
  prompt?: string
  /** tên mẫu (bỏ trống = tên clip đầu) */
  name?: string
  /** kiểu edit làm nền (bỏ trống = kiểu đầu tiên) */
  baseStyleId?: string
}

export interface SampleProgress {
  runId: string
  step: 'probe' | 'cuts' | 'color' | 'audio' | 'claude' | 'build' | 'done'
  /** 0..1 */
  progress: number
  message: string
}

export interface SampleResult {
  /** kiểu edit mới (CHƯA lưu — người dùng xem lại rồi bấm «Lưu mẫu») */
  style: EditingStyle
  changes: string[]
  usedClaude: boolean
  costUsd: number
  warnings: string[]
  /** (0.11) số đo gộp của các clip: điểm cắt, hoà tan, chớp, tổng giây đã xem */
  counts?: { cuts: number; dissolves: number; flashes: number; sec: number }
  /** (0.17) clip đầu tiên thuộc dạng video nào, nói về gì, khung nào làm bìa */
  about?: SampleAbout
}

export interface JobPlanProgress {
  runId: string
  progress: number
  message: string
}

/** tải clip mẫu từ link TikTok / YouTube (yt-dlp) — install = người dùng đã đồng ý cài công cụ tải video */
export interface SampleLinkRequest {
  runId: string
  url: string
  install: boolean
}
export interface SampleLinkProgress {
  runId: string
  stage: 'install' | 'update' | 'download'
  /** 0..1 */
  progress: number
  message: string
}
export interface SampleLinkResult {
  path: string
  title: string
  durationSec: number
  url: string
}

/** một mặt chữ Google Fonts đã tải (renderer đăng ký FontFace) */
export interface GoogleFontFace {
  family: string
  /** đường dẫn tuyệt đối file woff2 */
  path: string
  weight: string
  style: 'normal' | 'italic'
  unicodeRange?: string
}

export interface SampleAssetRequest {
  runId: string
  /** kiểu edit có `sample` (bản nháp đang xem lại hoặc đã lưu) */
  style: EditingStyle
  /** khoá tài nguyên người dùng đã tick (AssetNeed.key) */
  keys: string[]
}

export interface SampleAssetProgress {
  runId: string
  key: string
  state: 'start' | 'done' | 'failed'
  message: string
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
    /** 0.8 — bấm đóng cửa sổ khi đang ở timeline → về trang chủ (kiểu CapCut) thay vì thoát app */
    onGoHome(cb: () => void): () => void
    /** hỏi lưu (hộp thoại của hệ điều hành) trước khi `action` — VD «về trang chủ» */
    askSave(action: string): Promise<'save' | 'discard' | 'cancel'>
    /** Mở thư mục nhật ký (nsv-edit.log) — gửi cho người hỗ trợ khi app lỗi / văng */
    openLogs(): Promise<void>
    /** Ghi lỗi giao diện vào nhật ký của main */
    logError(text: string): void
    /** Cài đặt → Hiệu năng: dung lượng bộ nhớ đệm */
    cacheUsage(): Promise<CacheUsage>
    /** Dọn phần bộ nhớ đệm làm lại được → số byte đã giải phóng */
    clearCache(): Promise<number>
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
    /** width = bề ngang ảnh, bỏ trống = 320 */
    thumbnail(path: string, atSec?: number, width?: number): Promise<string | null>
    /** (0.18) bản nhỏ, tám giây kể từ giây `sec`, để xem trước khi giao diện không phát thẳng được clip gốc (máy không giải mã được HEVC, file lạ) */
    peek(path: string, sec?: number): Promise<string | null>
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
    /** 0.8 — gọi thật mọi AI đã cấu hình (lệnh miễn phí / gần như miễn phí) + liên kết giữa chúng. Truyền bản nháp Cài đặt để kiểm tra trước khi lưu */
    health(req?: AiHealthRequest): Promise<AiHealth>
    /** Copy style từ video mẫu → kiểu edit mới (đã lưu). Có Claude thì phân tích cả chữ/sticker/màu/chuyển cảnh */
    copyStyle(path: string, baseStyleId?: string): Promise<CopyStyleResult>
    /** 0.8 — «Edit theo mẫu»: học từ clip mẫu / câu lệnh → kiểu edit có khối `sample` (chưa lưu) */
    analyzeSample(req: SampleRequest): Promise<SampleResult>
    cancelSample(runId: string): Promise<void>
    onSampleProgress(cb: (p: SampleProgress) => void): () => void
    /** tải tài nguyên của mẫu (nhạc miễn phí giống mẫu, SFX, phông) — chỉ gọi sau khi người dùng đồng ý */
    fetchSampleAssets(req: SampleAssetRequest): Promise<{ style: EditingStyle; warnings: string[] }>
    onSampleAssetProgress(cb: (p: SampleAssetProgress) => void): () => void
    /** công cụ tải video từ link (yt-dlp) đã cài chưa + dung lượng cài */
    sampleLinkStatus(): Promise<{ installed: boolean; supported: boolean; sizeMB: number }>
    fetchSampleLink(req: SampleLinkRequest): Promise<SampleLinkResult>
    onSampleLinkProgress(cb: (p: SampleLinkProgress) => void): () => void
    /** xoá clip tải từ link (không phải clip của bạn) khi đóng màn «Edit theo mẫu» */
    discardSampleLinks(paths: string[]): Promise<void>
    /** (0.18) kho mẫu trên mạng: các clip công khai theo chủ đề, xem shared/gallery.ts */
    gallery(q: GalleryAsk): Promise<GalleryItem[]>
    /** Tìm whisper.cpp + model đã cài trên máy (null nếu không có) */
    detectWhisper(): Promise<{ binaryPath: string; modelPath: string } | null>
    /** 0.7.2 — việc cần làm để có nhận lời nói + lượt cài đang chạy */
    whisperStatus(): Promise<WhisperStatus>
    /** tự cài whisper.cpp + model rồi lưu vào Cài đặt; kết quả cũng báo qua onWhisperInstall */
    installWhisper(): Promise<WhisperInstallEvent>
    cancelWhisperInstall(): Promise<void>
    onWhisperInstall(cb: (e: WhisperInstallEvent) => void): () => void
    /** mở trang tải bộ Microsoft Visual C++ (whisper.cpp trên Windows cần) */
    openVcRedist(): Promise<void>
    onProgress(cb: (e: ProgressEvent) => void): () => void
    /** 0.5 — quét thư mục dự án: AI hiểu được gì (kịch bản, lần quay, B-roll, clip mẫu, file bị bỏ qua) */
    projectScan(folder: string, scriptPath?: string, scriptVariant?: number): Promise<ProjectScanResult>
    /** 0.5.1 — đọc ô «Ghi nhanh» (dòng thường = câu voice, "Host:" = câu host): số cảnh / câu / nguồn tiếng / thời lượng */
    quickScript(text: string, root: string | null, voiceFiles: number, speakingRate: number): Promise<QuickScriptInfo>
    /** tạo cây thư mục dự án chuẩn NSV (+ kịch bản mẫu) trong thư mục cha; trả về đường dẫn */
    createStandardProject(parentDir: string, name: string): Promise<string>
    /** lưu file kịch bản mẫu .xlsx (hỏi nơi lưu nếu không truyền) */
    saveScriptTemplate(path?: string): Promise<string | null>
    /** báo cáo của bản dựng (nếu có) */
    brainReport(projectFile: string): Promise<BrainReport | null>
    /** sửa bản dựng bằng lời (Claude) */
    brainRevise(req: BrainReviseRequest): Promise<AutoEditResult>
    /** đổi lần quay cho một câu thoại (không gọi AI) */
    brainSwapTake(req: BrainSwapRequest): Promise<AutoEditResult>
    /** tự cân sáng/cân trắng cho các clip hình */
    gradeAuto(project: Project): Promise<GradeAutoResult>
    /** khớp màu theo clip mẫu → bộ chỉnh màu toàn bài */
    gradeMatch(project: Project, referencePath: string): Promise<ColorAdjust>
  }
  /** 0.5 — trang Kịch bản & Voice: Claude viết / sửa kịch bản, mở / lưu .xlsx (tiến độ qua ai.onProgress, huỷ bằng ai.cancel) */
  script: {
    write(req: ScriptWriteRequest): Promise<ScriptWriteResult>
    revise(req: ScriptReviseRequest): Promise<ScriptWriteResult>
    /** mở file kịch bản có sẵn (không truyền = hộp chọn file) */
    open(path?: string): Promise<ScriptOpenResult | null>
    /** lưu .xlsx: có `path` thì ghi thẳng; `auto` = ghi vào 01_Kich-ban của dự án không hỏi; không thì hỏi nơi lưu */
    saveXlsx(docs: ScriptDoc[], o: ScriptSaveOptions): Promise<string | null>
    /** bắt lỗi + ước thời lượng đọc */
    check(doc: ScriptDoc): Promise<ScriptCheck>
  }
  /** 0.5 — giọng AI: chọn giọng, nghe thử, tạo voice từng câu vào 03_Voice/AI */
  voice: {
    options(): Promise<VoiceOptions>
    /** đọc thử một câu → đường dẫn file âm thanh (null = theo Cài đặt AI) */
    preview(tts: TtsProvider | null, text: string, emotion?: VoiceEmotion): Promise<string>
    manifest(projectFolder: string): Promise<VoiceManifestInfo>
    generate(req: VoiceGenerateRequest): Promise<VoiceGenerateResult>
    /** giọng ElevenLabs: của tôi + có sẵn (Adam…) + (tuỳ chọn) thư viện cộng đồng tiếng Việt; cache 1 giờ */
    elevenList(q: ElevenListQuery): Promise<ElevenListResult>
    /** thêm giọng cộng đồng vào tài khoản → voice_id dùng được */
    elevenAdd(v: { ownerId: string; id: string; name: string }): Promise<string>
    /** giọng Vbee của tài khoản (VBEE + giọng riêng); chưa có key → danh sách mẫu */
    vbeeList(q?: { refresh?: boolean }): Promise<VbeeListResult>
    /** tải file nghe mẫu (link trong danh sách giọng) → đường dẫn trên máy */
    demo(url: string): Promise<string>
    /** đo đặc điểm giọng (cao độ, sinh động, độ sáng) của link nghe mẫu — nhớ kết quả */
    demoTraits(url: string): Promise<VoiceTraits>
    /** đo đặc điểm giọng của file bạn chọn (giọng mình thích) */
    fileTraits(path: string): Promise<VoiceTraits>
  }
  /** Mẫu nhanh: job dựng + xuất hàng loạt (cả job do Claude ra lệnh qua MCP) */
  jobs: {
    submit(job: TemplateJobInput): Promise<JobState>
    list(limit?: number): Promise<JobState[]>
    cancel(id: string): Promise<boolean>
    /** xoá job đã xong/lỗi khỏi danh sách (không xoá video đã xuất) */
    remove(id: string): Promise<boolean>
    /** (0.16) «Cho app bấm lại»: thử tự tạo giọng trong CapCut lần nữa; false = lượt dựng không còn chờ ở bước đó */
    retryVoice(id: string): Promise<boolean>
    /** (0.17) «Đưa lại sang CapCut»: lượt đã dựng xong mà có video chưa sang được */
    toCapcut(id: string): Promise<boolean>
    onEvent(cb: (s: JobState) => void): () => void
    /** tóm tắt thư mục source (số clip, thời lượng) cho form */
    scanSource(folder: string): Promise<SourceScan>
    /** (0.9.2) đọc file kịch bản từng video (Word / Excel / txt) → hook + tít + lời thân mỗi video */
    readScript(path: string): Promise<HookScriptItem[]>
    /** (0.9.4) đọc nguyên chữ một file kịch bản (Word / Excel / txt / md / csv) — lời thân của một video */
    readText(path: string): Promise<string>
    /**
     * (0.9.4) bước «Lọc source»: đọc hiểu thư mục (dùng lại luôn cho job ngay sau) → gợi ý file nên bỏ + lý do
     * (quá ngắn, tối, cháy sáng, nhoè, đã dựng sẵn, quay màn hình, trùng cảnh, lạc đề so với hook).
     * Gửi danh sách bỏ vào `excludeFiles` của job.
     */
    filterSource(folders: string[], hook?: string): Promise<SourceFilterItem[]>
    /** (0.18) clip rung chỗ nào, lia đẹp chỗ nào (nhớ lại, lúc dựng dùng luôn); null = clip dài hoặc không đo được */
    steady(path: string): Promise<ClipSteady | null>
    /** (0.11) xem trước: app hiểu gì trong source, kịch bản, cảnh cho từng ý — chưa dựng */
    preview(runId: string, job: TemplateJobInput): Promise<JobPlan>
    cancelPreview(runId: string): Promise<void>
    onPreview(cb: (p: JobPlanProgress) => void): () => void
  }
  /** (0.10) trang ra lệnh cho điện thoại chung Wi-Fi */
  phone: {
    info(): Promise<PhoneInfo>
    setOn(on: boolean): Promise<PhoneInfo>
    /** đổi mã ghép → mọi điện thoại phải quét lại */
    renew(): Promise<PhoneInfo>
    setFolders(list: string[]): Promise<PhoneInfo>
    /** (0.18) báo về điện thoại khi dựng xong: nhờ Tailscale mở / thôi mở địa chỉ https cho trang điện thoại */
    setBell(on: boolean): Promise<PhoneInfo>
    /** (0.18) mở Tailscale để đăng nhập; trả về lỗi nếu không mở được */
    openTailscale(): Promise<string>
  }
  /** (0.10) «mẫu của tôi»: học phong cách từ dự án CapCut trên máy (chỉ đọc) */
  capcut: {
    /** (0.16) đưa CapCut lên trước, chưa chạy thì bật */
    open(): Promise<void>
    drafts(): Promise<CapcutDraftInfo[]>
    styles(): Promise<CapcutStyle[]>
    learn(r: CapcutLearnRequest): Promise<CapcutStyle>
    /** (0.11) học từ video — tiến độ qua `ai.onSampleProgress`, huỷ bằng `ai.cancelSample` */
    learnVideo(r: CapcutLearnVideoRequest): Promise<CapcutLearnVideoResult>
    removeStyle(id: string): Promise<CapcutStyle[]>
    /** (0.18) đổi tên mẫu đã học */
    renameStyle(id: string, name: string): Promise<CapcutStyle[]>
  }
  /** Kho nhạc theo mood */
  musicLib: {
    list(refresh?: boolean): Promise<MusicLibInfo>
    setMood(path: string, mood: MusicMood | null): Promise<void>
    /** (0.9.3) chép nhạc nền đã nhập vào Kho nhạc của app (thư mục «Nhạc đã nhập»); trùng thì bỏ qua */
    save(paths: string[]): Promise<{ saved: string[]; known: string[] }>
    /** (0.9.3) bỏ một bài khỏi Kho nhạc của app (chuyển vào Thùng rác, khôi phục được) */
    remove(path: string): Promise<boolean>
  }
  /** Kết nối Claude (MCP) */
  control: {
    info(): Promise<ControlInfo>
    setEnabled(on: boolean): Promise<ControlInfo>
    installClaudeDesktop(): Promise<{ ok: boolean; message: string }>
    uninstallClaudeDesktop(): Promise<{ ok: boolean; message: string }>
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
    /** phông Google Fonts đã tải (mọi mặt chữ) */
    googleFonts(): Promise<GoogleFontFace[]>
    /** tải một họ phông Google (chỉ phông có dấu tiếng Việt) — chỉ gọi khi người dùng đồng ý; trả tên họ phông */
    downloadGoogleFont(family: string): Promise<string>
  }
  render: {
    exportVideo(req: ExportRequest): Promise<{ outPath: string }>
    /** 0.9 — thumbnail cho nền tảng từ video vừa xuất (AI vẽ từ khung hình + tít app vẽ) */
    thumbnail(req: ThumbnailRequest): Promise<ThumbnailResult>
    /** bộ mã hoá/giải mã phần cứng dò được trên máy */
    hwInfo(): Promise<HwInfo>
    cancel(): Promise<void>
    onProgress(cb: (e: ProgressEvent) => void): () => void
    /** (0.10) ghi dự án thành dự án CapCut mới (sửa được từng lớp) rồi mở CapCut */
    capcut(req: CapcutRequest): Promise<CapcutResult>
    reveal(path: string): Promise<void>
  }
  /** chỉ có trong cửa sổ vẽ chữ ẩn (?worker=raster) */
  raster?: {
    onJob(cb: (job: RasterJob) => void): () => void
    done(r: RasterResult): void
    ready(): void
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
  appGoHome: 'app:goHome',
  appAskSave: 'app:askSave',
  appOpenLogs: 'app:openLogs',
  appCacheUsage: 'app:cacheUsage',
  appClearCache: 'app:clearCache',
  appLogError: 'app:logError',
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
  whisperStatus: 'whisper:status',
  whisperInstall: 'whisper:install',
  whisperCancel: 'whisper:cancel',
  whisperEvent: 'whisper:event',
  whisperVcRedist: 'whisper:vcredist',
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
  peek: 'media:peek',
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
  renderThumbnail: 'render:thumbnail',
  renderCancel: 'render:cancel',
  hwInfo: 'render:hwInfo',
  renderProgress: 'render:progress',
  rasterJob: 'raster:job',
  rasterDone: 'raster:done',
  rasterReady: 'raster:ready',
  capcut: 'render:capcut',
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
  aiHealth: 'ai:health',
  copyStyle: 'ai:copyStyle',
  sampleAnalyze: 'sample:analyze',
  sampleCancel: 'sample:cancel',
  sampleProgress: 'sample:progress',
  sampleAssets: 'sample:assets',
  sampleLinkStatus: 'sample:linkStatus',
  sampleLink: 'sample:link',
  sampleLinkProgress: 'sample:linkProgress',
  sampleLinkDiscard: 'sample:linkDiscard',
  sampleGallery: 'sample:gallery',
  libGoogleFonts: 'library:googleFonts',
  libDownloadGoogleFont: 'library:downloadGoogleFont',
  sampleAssetProgress: 'sample:assetProgress',
  projectScan: 'brain:projectScan',
  quickScript: 'brain:quickScript',
  createStandardProject: 'brain:createStandardProject',
  saveScriptTemplate: 'brain:saveScriptTemplate',
  brainReport: 'brain:report',
  brainRevise: 'brain:revise',
  brainSwapTake: 'brain:swapTake',
  gradeAuto: 'brain:gradeAuto',
  gradeMatch: 'brain:gradeMatch',
  scriptWrite: 'script:write',
  scriptRevise: 'script:revise',
  scriptOpen: 'script:open',
  scriptSaveXlsx: 'script:saveXlsx',
  scriptCheck: 'script:check',
  voiceOptions: 'voice:options',
  voicePreview: 'voice:preview',
  voiceManifest: 'voice:manifest',
  voiceGenerate: 'voice:generate',
  voiceElevenList: 'voice:eleven-list',
  voiceElevenAdd: 'voice:eleven-add',
  voiceVbeeList: 'voice:vbee-list',
  voiceDemo: 'voice:demo',
  voiceDemoTraits: 'voice:demo-traits',
  voiceFileTraits: 'voice:file-traits',
  jobsSubmit: 'jobs:submit',
  jobsList: 'jobs:list',
  jobsCancel: 'jobs:cancel',
  jobsRemove: 'jobs:remove',
  jobsRetryVoice: 'jobs:retry-voice',
  jobsToCapcut: 'jobs:to-capcut',
  jobsEvent: 'jobs:event',
  jobsScanSource: 'jobs:scan-source',
  jobsReadScript: 'jobs:read-script',
  jobsFilterSource: 'jobs:filter-source',
  jobsSteady: 'jobs:steady',
  jobsPreview: 'jobs:preview',
  jobsPreviewCancel: 'jobs:preview-cancel',
  jobsPreviewProgress: 'jobs:preview-progress',
  jobsReadText: 'jobs:read-text',
  phoneInfo: 'phone:info',
  phoneSetOn: 'phone:set-on',
  phoneRenew: 'phone:renew',
  phoneSetFolders: 'phone:set-folders',
  phoneBell: 'phone:bell',
  phoneTailscale: 'phone:tailscale',
  capcutOpen: 'capcut:open',
  capcutDrafts: 'capcut:drafts',
  capcutStyles: 'capcut:styles',
  capcutLearn: 'capcut:learn',
  capcutLearnVideo: 'capcut:learn-video',
  capcutStyleRemove: 'capcut:style-remove',
  capcutStyleRename: 'capcut:style-rename',
  musicLibList: 'musiclib:list',
  musicLibSetMood: 'musiclib:set-mood',
  musicLibSave: 'musiclib:save',
  musicLibRemove: 'musiclib:remove',
  controlInfo: 'control:info',
  controlSetEnabled: 'control:set-enabled',
  controlInstall: 'control:install',
  controlUninstall: 'control:uninstall',
} as const

/** Kiểm tra kết nối AI: bản nháp Cài đặt + khoá mới dán chưa lưu (null = đã xoá); bỏ trống = dùng bản đã lưu */
export interface AiHealthRequest {
  settings?: AppSettings
  secrets?: Partial<Record<SecretName, string | null>>
}
