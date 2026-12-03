/**
 * PHÂN LOẠI LẠI SAU KHI KHỚP KỊCH BẢN — source thô lẫn lộn: clip B-roll có người nói chuyện bị nhận là "host",
 * bài hát có lời bị nhận là "voice". Khi đã biết câu nào khớp file nào:
 *  - video "host" không khớp câu nào (mà có lời thật) → B-roll (tắt tiếng), không bị bỏ phí
 *  - file "voice" không khớp câu nào → nhạc / SFX (trừ khi nằm trong thư mục voice: giữ, chỉ cảnh báo)
 */
import { dirname, relative } from 'node:path'
import type { MediaIndex, TakeIndex } from '@shared/brain/media-index'
import { folderRole } from './roles'

export interface ReclassifyResult {
  toBroll: string[]
  toMusic: string[]
  /** file trong thư mục voice nhưng không khớp câu nào */
  unusedVoice: string[]
}

/** số chữ nói thật (bỏ slate / bịa) */
const spokenWords = (m: MediaIndex['media'][number]): number =>
  (m.transcript ?? []).filter((c) => !c.flags.includes('slate') && !c.flags.includes('hallucination')).reduce((n, c) => n + c.words.length, 0)

export function reclassifyBySpeech(index: MediaIndex, takes: TakeIndex, root?: string): ReclassifyResult {
  const used = new Set(Object.values(takes.lines).flatMap((cs) => cs.map((c) => c.mediaId)))
  const matchedLines = Object.values(takes.lines).filter((cs) => cs.length).length
  const out: ReclassifyResult = { toBroll: [], toMusic: [], unusedVoice: [] }
  // kịch bản không khớp gì (sai kịch bản / chưa nhận được lời) → không đoán bừa
  if (!used.size || matchedLines < 2) return out
  for (const m of index.media) {
    if (used.has(m.id)) continue
    if (m.role === 'host' && m.kind === 'video' && spokenWords(m) >= 6) {
      m.role = 'broll'
      m.roleWhy = 'có tiếng nói nhưng không khớp câu nào trong kịch bản → dùng làm B-roll (tắt tiếng)'
      out.toBroll.push(m.id)
    } else if (m.role === 'voice' && !m.tts) {
      const inVoiceDir = root ? folderRole(relative(root, dirname(m.path))) === 'voice' : false
      if (inVoiceDir) {
        out.unusedVoice.push(m.id)
        continue
      }
      if (m.kind !== 'audio') continue
      const long = (m.durationSec ?? 0) >= 20
      m.role = long ? 'music' : 'sfx'
      m.roleWhy = `có tiếng nhưng không khớp câu nào trong kịch bản → ${long ? 'nhạc' : 'âm thanh'}`
      out.toMusic.push(m.id)
    }
  }
  return out
}
