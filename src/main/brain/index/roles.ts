/**
 * VAI TRÒ TỪNG FILE: host (người nói lời thoại) · voice (file thu giọng đọc) · broll · product (ảnh SP) · music · sfx · reference (clip mẫu)
 * · logo · unknown. Thứ tự tin cậy: người dùng chỉ định > tên thư mục (quy chuẩn NSV hoặc tên quen thuộc)
 * > Mắt Thần (người nói / video đã dựng) > tiếng nói > loại file.
 */
import type { MediaRole } from '@shared/brain/media-index'
import type { AssetEye } from '@shared/schema/project'

const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()

/** Vai trò theo TÊN MỘT thư mục (đã bỏ số thứ tự đầu như "02_") */
export function folderNameRole(name: string): MediaRole | null {
  const n = fold(name).replace(/^\d+[\s._-]*/, '').trim()
  if (!n) return null
  if (/^(_nsv|generated)$/.test(n)) return null
  if (/(quay[\s_-]*host|^host\b|a[\s_-]*roll|talking|loi[\s_-]*thoai|\bmc\b|nguoi[\s_-]*noi)/.test(n)) return 'host'
  if (/(^voice|^vo$|voice[\s_-]*over|thu[\s_-]*am|giong[\s_-]*doc|loi[\s_-]*doc|thuyet[\s_-]*minh|long[\s_-]*tieng|narration)/.test(n)) return 'voice'
  if (/(b[\s_-]*roll|insert|cutaway|canh[\s_-]*phu|minh[\s_-]*hoa)/.test(n)) return 'broll'
  if (/(clip[\s_-]*mau|tham[\s_-]*khao|reference|\bref\b|mau[\s_-]*dung|video[\s_-]*mau)/.test(n)) return 'reference'
  if (/(san[\s_-]*pham|product|anh[\s_-]*sp|packshot|^sp$)/.test(n)) return 'product'
  if (/(^logo|brand[\s_-]*kit)/.test(n)) return 'logo'
  if (/(^sfx|hieu[\s_-]*ung[\s_-]*am|sound[\s_-]*fx)/.test(n)) return 'sfx'
  if (/(nhac|music|\bbgm\b|^audio$)/.test(n)) return 'music'
  return null
}

/** Vai trò theo đường dẫn tương đối so với gốc dự án: thư mục gần file nhất thắng */
export function folderRole(relDir: string): MediaRole | null {
  const parts = relDir.split(/[\\/]+/).filter(Boolean)
  for (let i = parts.length - 1; i >= 0; i--) {
    const r = folderNameRole(parts[i])
    if (r) return r
  }
  return null
}

/** tên file thu giọng đọc: voice_c3.m4a, VO-canh2.mp3, thu-am-01.wav, giong-doc.m4a… */
const VOICE_NAME = /(voice|(^|[\s_-])vo([\s_\d.-]|$)|thu[\s_-]*am|giong[\s_-]*doc|loi[\s_-]*doc|thuyet[\s_-]*minh|long[\s_-]*tieng|narration)/

export interface RoleInput {
  name: string
  kind: 'video' | 'image' | 'audio'
  /** thư mục chứa file, tương đối so với gốc dự án ('' = ngay gốc) */
  relDir: string
  durationSec?: number
  hasAudio: boolean
  eye?: AssetEye | null
  /** tỉ lệ thời gian có tiếng nói 0..1 (khi chưa có Mắt Thần) */
  speechRatio?: number
  /** người dùng chỉ định */
  override?: MediaRole
}

export interface RoleDecision {
  role: MediaRole
  why: string
}

export function decideRole(i: RoleInput): RoleDecision {
  if (i.override) return { role: i.override, why: 'bạn chỉ định' }
  const byDir = folderRole(i.relDir)
  const lname = fold(i.name)
  if (byDir) {
    // thư mục "sản phẩm" có thể lẫn video quay SP → coi là B-roll
    if (byDir === 'product' && i.kind === 'video') return { role: 'broll', why: `video trong thư mục "${i.relDir}"` }
    if ((byDir === 'music' || byDir === 'sfx') && i.kind !== 'audio') return { role: i.kind === 'video' ? 'broll' : 'product', why: `file hình trong thư mục âm thanh "${i.relDir}"` }
    if (byDir === 'voice' && i.kind === 'image') return { role: 'product', why: `ảnh trong thư mục voice "${i.relDir}"` }
    if (byDir === 'voice' && !i.hasAudio) return { role: 'broll', why: `video không tiếng trong thư mục voice "${i.relDir}"` }
    return { role: byDir, why: `thư mục "${i.relDir}"` }
  }
  if (i.kind === 'audio') {
    const musicName = /(nhac|music|bgm|beat|remix|instrumental|song|bai hat)/.test(lname)
    if (!musicName && VOICE_NAME.test(lname)) return { role: 'voice', why: 'tên file là giọng đọc / voice' }
    if (!musicName && (i.speechRatio ?? 0) >= 0.45 && (i.durationSec ?? 0) >= 1.5)
      return { role: 'voice', why: `có tiếng nói ${Math.round((i.speechRatio ?? 0) * 100)}% thời lượng — xác nhận khi khớp kịch bản` }
    if ((i.durationSec ?? 0) >= 20 || musicName) return { role: 'music', why: 'file âm thanh dài' }
    return { role: 'sfx', why: 'file âm thanh ngắn' }
  }
  if (i.kind === 'image') {
    if (/logo/.test(lname)) return { role: 'logo', why: 'tên file có "logo"' }
    const e = i.eye
    if (e && (e.role === 'talking' || e.role === 'person') && e.face >= 0.5) return { role: 'unknown', why: 'ảnh người — không dùng làm ảnh tĩnh' }
    return { role: 'product', why: e?.role === 'graphic' ? 'ảnh đồ hoạ/chữ' : 'ảnh tĩnh' }
  }
  // video
  const e = i.eye
  if (e?.role === 'edited') return { role: 'reference', why: `video đã dựng sẵn (${Math.round(e.cutsPerMin ?? 0)} điểm cắt/phút) — dùng làm clip mẫu` }
  if (e?.role === 'talking') return { role: 'host', why: 'Mắt Thần: người nói vào máy' }
  const speech = e?.speech ?? i.speechRatio
  if (i.hasAudio && (speech ?? 0) >= 0.35 && (e ? e.face >= 0.3 || !e.native : true)) return { role: 'host', why: `có tiếng nói ${Math.round((speech ?? 0) * 100)}% thời lượng` }
  return { role: 'broll', why: e?.native ? `Mắt Thần: ${e.role}` : 'video không có lời nói' }
}
