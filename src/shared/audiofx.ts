/**
 * HIỆU ỨNG ÂM THANH (đổi giọng, vang, điện thoại, radio…) — một danh mục dùng chung:
 *   - Export: chèn chuỗi bộ lọc FFmpeg vào từng clip trong buildAudioJob
 *   - Preview: main "nướng" sẵn file nguồn qua CÙNG chuỗi bộ lọc → Player phát file đã xử lý
 * Mọi hiệu ứng giữ nguyên độ dài (đổi cao độ dùng asetrate + atempo bù) → khớp thời gian timeline.
 */
import type { AudioFxType } from './schema/project'

export interface AudioFxDef {
  id: AudioFxType
  label: string
  group: 'Giọng' | 'Không gian' | 'Màu âm' | 'Sửa tiếng'
  hint: string
  filters: string[]
}

const pitch = (f: number): string[] => ['aresample=48000', `asetrate=${Math.round(48000 * f)}`, 'aresample=48000', `atempo=${(1 / f).toFixed(4)}`]

export const AUDIO_FX: AudioFxDef[] = [
  { id: 'chipmunk', label: 'Giọng chuột', group: 'Giọng', hint: 'Cao giọng, vui nhộn', filters: pitch(1.5) },
  { id: 'kid', label: 'Giọng em bé', group: 'Giọng', hint: 'Cao giọng nhẹ', filters: pitch(1.25) },
  { id: 'deep', label: 'Giọng trầm', group: 'Giọng', hint: 'Hạ giọng, trầm ấm', filters: pitch(0.8) },
  { id: 'monster', label: 'Quái vật', group: 'Giọng', hint: 'Hạ giọng sâu + vang', filters: [...pitch(0.65), 'aecho=0.8:0.6:40:0.3'] },
  {
    id: 'robot',
    label: 'Robot',
    group: 'Giọng',
    hint: 'Giọng máy, đều tông',
    filters: ["afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75", 'volume=1.6'],
  },
  { id: 'echo', label: 'Tiếng vọng', group: 'Không gian', hint: 'Vọng lại 2 lần', filters: ['aecho=0.8:0.85:350|700:0.35|0.2'] },
  { id: 'hall', label: 'Hội trường', group: 'Không gian', hint: 'Vang phòng lớn', filters: ['aecho=0.8:0.9:40|70|110|160:0.35|0.28|0.22|0.15'] },
  { id: 'underwater', label: 'Dưới nước', group: 'Không gian', hint: 'Ù, đục', filters: ['lowpass=f=500', 'aecho=0.8:0.7:30|60:0.4|0.3', 'volume=1.4'] },
  { id: 'telephone', label: 'Điện thoại', group: 'Màu âm', hint: 'Tiếng qua điện thoại', filters: ['highpass=f=400', 'lowpass=f=3400', 'volume=1.5'] },
  { id: 'radio', label: 'Radio cũ', group: 'Màu âm', hint: 'Rè nhẹ, dải hẹp', filters: ['highpass=f=250', 'lowpass=f=5000', 'acrusher=bits=10:mix=0.25:mode=log', 'volume=1.3'] },
  { id: 'megaphone', label: 'Loa phóng thanh', group: 'Màu âm', hint: 'Méo, gắt như loa', filters: ['highpass=f=500', 'lowpass=f=3500', 'volume=3', 'asoftclip=type=atan', 'volume=0.6'] },
  { id: 'lofi', label: 'Lo-fi', group: 'Màu âm', hint: 'Mờ, ấm, hơi lắc', filters: ['highpass=f=120', 'lowpass=f=3500', 'acrusher=bits=8:mix=0.3:mode=log', 'vibrato=f=0.6:d=0.12'] },
  { id: 'bass', label: 'Tăng bass', group: 'Màu âm', hint: 'Dày, đầm tiếng', filters: ['bass=g=9:f=100'] },
  { id: 'chorus', label: 'Hợp xướng', group: 'Màu âm', hint: 'Dày tiếng như nhiều người', filters: ['chorus=0.6:0.9:50|60|40:0.4|0.32|0.3:0.25|0.4|0.3:2|2.3|1.3'] },
  { id: 'vibrato', label: 'Rung giọng', group: 'Màu âm', hint: 'Cao độ rung', filters: ['vibrato=f=6:d=0.5'] },
  { id: 'tremolo', label: 'Nhấp nháy', group: 'Màu âm', hint: 'Âm lượng rung', filters: ['tremolo=f=6:d=0.6'] },
  { id: 'clear', label: 'Giọng rõ', group: 'Sửa tiếng', hint: 'Bớt ù, tăng độ rõ lời', filters: ['highpass=f=90', 'equalizer=f=250:t=q:w=1:g=-3', 'equalizer=f=3000:t=q:w=1:g=4', 'acompressor=threshold=0.125:ratio=3:attack=10:release=150:makeup=2'] },
  { id: 'denoise', label: 'Khử ồn', group: 'Sửa tiếng', hint: 'Giảm tiếng xì, ồn nền', filters: ['highpass=f=80', 'afftdn=nr=15:nf=-35'] },
  { id: 'loud', label: 'Đều tiếng', group: 'Sửa tiếng', hint: 'Tự cân to nhỏ', filters: ['dynaudnorm=f=150:g=15'] },
]

const BY_ID = new Map(AUDIO_FX.map((f) => [f.id, f]))
export const audioFxDef = (id: AudioFxType | null | undefined): AudioFxDef | undefined => (id && id !== 'none' ? BY_ID.get(id) : undefined)

/** Chuỗi bộ lọc FFmpeg của hiệu ứng (rỗng nếu không có) */
export function audioFxFilters(id: AudioFxType | null | undefined): string[] {
  return audioFxDef(id)?.filters ?? []
}
