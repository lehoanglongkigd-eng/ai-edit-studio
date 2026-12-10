/**
 * Mục lục hộp Cài đặt (kiểu CapCut): 5 mục ở cột trái, mỗi mục gồm các khối; ô «Tìm cài đặt…» lọc khối theo tên + từ khoá
 * (không dấu, gõ «giong doc» vẫn ra «Giọng đọc»). Thuần — dùng chung cho giao diện và test.
 */
import type { AppSettings, SecretName } from './schema/settings'
import { normalizeVi } from './text-vi'

export type SettingsTab = 'ai' | 'voice' | 'media' | 'performance' | 'general'

export const SETTINGS_TABS: { id: SettingsTab; label: string; hint: string }[] = [
  { id: 'ai', label: 'Cài đặt AI', hint: 'Claude, AI thị giác, nhận lời nói, bộ não' },
  { id: 'voice', label: 'Giọng đọc', hint: 'Giọng AI, tách giọng khỏi nhạc' },
  { id: 'media', label: 'Nguồn media & nhạc', hint: 'Stock, AI tạo hình, kho nhạc' },
  { id: 'performance', label: 'Hiệu năng', hint: 'Proxy, GPU, FFmpeg, bộ nhớ đệm, tự lưu' },
  { id: 'general', label: 'Chung', hint: 'Thư mục, kết nối Claude, cập nhật' },
]

export type SettingsBlockId =
  | 'health'
  | 'llm'
  | 'director'
  | 'vision'
  | 'asr'
  | 'brain'
  | 'tts'
  | 'isolate'
  | 'footage'
  | 'music'
  | 'audd'
  | 'proxy'
  | 'render'
  | 'ffmpeg'
  | 'cache'
  | 'autosave'
  | 'folders'
  | 'mcp'
  | 'updates'

export interface SettingsBlock {
  id: SettingsBlockId
  tab: SettingsTab
  title: string
  /** từ khoá thêm cho ô tìm (tên dịch vụ, cách gọi thường gặp) */
  keywords: string
}

export const SETTINGS_BLOCKS: SettingsBlock[] = [
  { id: 'health', tab: 'ai', title: 'Tình trạng & liên kết AI', keywords: 'kiểm tra kết nối hoạt động lỗi hỏng liên kết nối tình trạng test' },
  { id: 'llm', tab: 'ai', title: 'Claude / LLM — đọc hiểu kịch bản, chọn hình', keywords: 'claude anthropic api key llm ollama lm studio openai model suy luận' },
  { id: 'director', tab: 'ai', title: 'Claude đạo diễn — chi phí & độ sâu', keywords: 'chi phí usd tiền giới hạn trần đạo diễn suy nghĩ effort shot haiku' },
  { id: 'vision', tab: 'ai', title: 'AI thị giác — xem nội dung media để khớp hình', keywords: 'vision nhìn hình ảnh mắt qwen llava' },
  { id: 'asr', tab: 'ai', title: 'Nhận lời nói (ASR) — nghe lời trong clip, căn chữ', keywords: 'whisper whisper.cpp nhận dạng giọng nói asr phụ đề lời speech transcribe' },
  { id: 'brain', tab: 'ai', title: 'Bộ não Kiểu Edit', keywords: 'tự học học kiểu edit phiên bản' },
  { id: 'tts', tab: 'voice', title: 'Giọng đọc AI (TTS)', keywords: 'tts giọng vbee fpt viettel elevenlabs giọng máy openai đọc thử nghe thử token app id' },
  { id: 'isolate', tab: 'voice', title: 'Xử lý giọng thu sẵn / tách từ video', keywords: 'tách giọng nhạc nền demucs audio-separator lọc ồn' },
  { id: 'footage', tab: 'media', title: 'Nguồn footage tự động', keywords: 'pexels pixabay stock comfyui replicate seedance byteplus modelark bytedance video ai tạo ảnh openai gpt-image wan kling veo lệnh script' },
  { id: 'music', tab: 'media', title: 'Kho nhạc theo mood', keywords: 'nhạc music mood thư mục nhạc openverse quét bài hát' },
  { id: 'audd', tab: 'media', title: 'Nhận diện bài hát (AudD)', keywords: 'audd bản quyền nhận diện bài hát copyright' },
  { id: 'proxy', tab: 'performance', title: 'Xem trước mượt (proxy)', keywords: 'proxy xem trước 4k hevc prores lag giật tua' },
  { id: 'render', tab: 'performance', title: 'Xuất video', keywords: 'gpu phần cứng tăng tốc xuất render encode' },
  { id: 'ffmpeg', tab: 'performance', title: 'FFmpeg', keywords: 'ffmpeg ffprobe đường dẫn' },
  { id: 'cache', tab: 'performance', title: 'Bộ nhớ đệm', keywords: 'cache bộ nhớ đệm dung lượng dọn xoá ổ đĩa' },
  { id: 'autosave', tab: 'performance', title: 'Tự lưu', keywords: 'tự lưu autosave khôi phục' },
  { id: 'folders', tab: 'general', title: 'Thư mục', keywords: 'thư mục dự án lưu xuất mẫu nhanh movies đường dẫn' },
  { id: 'mcp', tab: 'general', title: 'Kết nối Claude (MCP) — ra lệnh dựng video từ Claude', keywords: 'mcp claude desktop claude code điều khiển cổng' },
  { id: 'updates', tab: 'general', title: 'Cập nhật ứng dụng', keywords: 'cập nhật update phiên bản nhật ký log' },
]

export const blocksOf = (tab: SettingsTab): SettingsBlock[] => SETTINGS_BLOCKS.filter((b) => b.tab === tab)
export const blockTitle = (id: SettingsBlockId): string => SETTINGS_BLOCKS.find((b) => b.id === id)?.title ?? id

/** Khối khớp ô tìm: mọi từ gõ vào đều phải có trong tên mục / tên khối / từ khoá (không dấu). Chuỗi rỗng → null (không lọc). */
export function searchSettings(query: string): Set<SettingsBlockId> | null {
  const words = normalizeVi(query).split(' ').filter(Boolean)
  if (!words.length) return null
  const hit = new Set<SettingsBlockId>()
  for (const b of SETTINGS_BLOCKS) {
    const tab = SETTINGS_TABS.find((t) => t.id === b.tab)
    const hay = ` ${normalizeVi(`${tab?.label ?? ''} ${b.title} ${b.keywords}`)} `
    if (words.every((w) => hay.includes(w))) hit.add(b.id)
  }
  return hit
}

/** Phần cài đặt + API key thuộc từng mục — để đánh dấu mục có thay đổi chưa lưu (cổng MCP ghi ngay nên không tính) */
export const TAB_SECRETS: Record<SettingsTab, SecretName[]> = {
  ai: ['anthropic', 'llm', 'vision', 'asr'],
  voice: ['tts', 'fpt', 'elevenlabs', 'vbee', 'vbeeApp', 'viettel'],
  media: ['pexels', 'pixabay', 'replicate', 'image', 'audd'],
  performance: [],
  general: [],
}
export function tabSlice(tab: SettingsTab, s: AppSettings): unknown {
  switch (tab) {
    case 'ai':
      return [s.providers.llm, s.director, s.providers.vision, s.providers.asr, s.brain]
    case 'voice':
      return [s.providers.tts, s.voice]
    case 'media':
      return [s.providers.footage, s.musicLibrary]
    case 'performance':
      return [s.preview, s.render, s.ffmpegPath, s.general]
    case 'general':
      return [s.projectsDir, s.templates, s.updates]
  }
}
/** Mục nào có thay đổi chưa lưu (so bản nháp với bản đã lưu + key vừa dán / xoá) */
export function dirtyTabs(saved: AppSettings, draft: AppSettings, secrets: Partial<Record<SecretName, string | null>>): Set<SettingsTab> {
  const out = new Set<SettingsTab>()
  for (const t of SETTINGS_TABS) {
    const keyTouched = TAB_SECRETS[t.id].some((n) => {
      const v = secrets[n]
      return v === null || (typeof v === 'string' && v.trim() !== '')
    })
    if (keyTouched || JSON.stringify(tabSlice(t.id, saved)) !== JSON.stringify(tabSlice(t.id, draft))) out.add(t.id)
  }
  return out
}

/** Mặc định / giới hạn của «Tự lưu mỗi N giây» */
export const AUTOSAVE_DEFAULT_SEC = 20
export const autosaveMs = (sec: number | undefined): number => Math.round(Math.min(300, Math.max(5, sec ?? AUTOSAVE_DEFAULT_SEC)) * 1000)
