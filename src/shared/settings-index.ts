/**
 * Mục lục hộp Cài đặt: 4 mục ở cột trái, mỗi mục gồm các khối; ô «Tìm cài đặt…» lọc khối theo tên + từ khoá
 * (không dấu, gõ «giong doc» vẫn ra «Giọng đọc»). Thuần — dùng chung cho giao diện và test.
 */
import { accentOf } from './accent'
import type { AppSettings, SecretName } from './schema/settings'
import { normalizeVi } from './text-vi'

export type SettingsTab = 'ai' | 'voice' | 'media' | 'general'

export const SETTINGS_TABS: { id: SettingsTab; label: string; hint: string }[] = [
  { id: 'ai', label: 'AI', hint: 'Claude, xem hình, nghe lời nói' },
  { id: 'voice', label: 'Giọng đọc', hint: 'Giọng AI để đọc lời' },
  { id: 'media', label: 'Ảnh và nhạc', hint: 'Ảnh AI, kho hình miễn phí, kho nhạc' },
  { id: 'general', label: 'Chung', hint: 'Màu nhấn, nơi lưu, cập nhật, ra lệnh từ Claude, dọn dung lượng' },
]

export type SettingsBlockId =
  | 'health'
  | 'llm'
  | 'director'
  | 'vision'
  | 'asr'
  | 'tts'
  | 'footage'
  | 'music'
  | 'cache'
  | 'look'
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
  { id: 'health', tab: 'ai', title: 'Kiểm tra kết nối', keywords: 'kiểm tra kết nối hoạt động lỗi hỏng liên kết nối tình trạng test' },
  { id: 'llm', tab: 'ai', title: 'AI viết kịch bản, chọn cảnh', keywords: 'claude anthropic api key llm ollama lm studio openai model suy luận' },
  { id: 'director', tab: 'ai', title: 'Chi phí Claude mỗi lượt', keywords: 'chi phí usd tiền giới hạn trần đạo diễn suy nghĩ effort shot haiku' },
  { id: 'vision', tab: 'ai', title: 'Xem hình trong source', keywords: 'thị giác vision nhìn hình ảnh mắt qwen llava' },
  { id: 'asr', tab: 'ai', title: 'Nghe lời nói trong clip', keywords: 'livestream nhận lời nói căn chữ whisper whisper.cpp nhận dạng giọng nói asr phụ đề lời speech transcribe' },
  { id: 'tts', tab: 'voice', title: 'Giọng đọc ngoài CapCut', keywords: 'tts giọng vbee fpt viettel elevenlabs giọng máy openai đọc thử nghe thử token app id' },
  { id: 'footage', tab: 'media', title: 'Ảnh AI, video AI, kho hình miễn phí', keywords: 'nguồn footage pexels pixabay stock comfyui replicate seedance byteplus modelark bytedance video ai tạo ảnh openai gpt-image wan kling veo lệnh script' },
  { id: 'music', tab: 'media', title: 'Kho nhạc', keywords: 'nhạc music mood thư mục nhạc openverse quét bài hát' },
  { id: 'look', tab: 'general', title: 'Màu nhấn', keywords: 'màu sắc giao diện tông theme xanh chanh lơ cam đỏ bạc trắng' },
  { id: 'folders', tab: 'general', title: 'Nơi lưu', keywords: 'thư mục lưu xuất kịch bản ảnh bìa đường dẫn' },
  { id: 'mcp', tab: 'general', title: 'Ra lệnh từ Claude', keywords: 'mcp kết nối claude desktop claude code điều khiển cổng' },
  { id: 'updates', tab: 'general', title: 'Cập nhật', keywords: 'cập nhật ứng dụng update phiên bản nhật ký log' },
  { id: 'cache', tab: 'general', title: 'Dọn dung lượng', keywords: 'cache bộ nhớ đệm dung lượng dọn xoá ổ đĩa' },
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
  media: ['pexels', 'pixabay', 'replicate', 'seedance', 'image'],
  general: [],
}
export function tabSlice(tab: SettingsTab, s: AppSettings): unknown {
  switch (tab) {
    case 'ai':
      return [s.providers.llm, s.director, s.providers.vision, s.providers.asr]
    case 'voice':
      return [s.providers.tts, s.voice]
    case 'media':
      return [s.providers.footage, s.musicLibrary]
    case 'general':
      return [s.projectsDir, s.templates, s.updates, accentOf(s.look?.accent).id]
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
