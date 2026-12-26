/** Form «Kiến thức» / «Beauty» → job (hàm thuần): nháp trống, dựng job, liệt kê chỗ còn thiếu */
import type { AspectRatio } from '@shared/schema/project'
import type { TtsProvider } from '@shared/schema/settings'
import { templateLabel, TemplateJobSchema, type MoodChoice, type PointKind, type TemplateJobInput, type TextLook } from '@shared/templates/job'
import { topicList, type TakeTopic } from '@shared/templates/takes'
import type { VoiceEmotion } from '@shared/tts-voices'
import { wordingOf, type WordingDraft } from './wording-draft'

export interface PointRow {
  label: string
  title: string
  say: string
}

export interface PointsDraft extends WordingDraft {
  folders: string[]
  excludeFiles?: string[]
  name: string
  count: number
  aspect: AspectRatio
  topic: string
  facts: string
  /** ai = Claude viết kịch bản · manual = tự ghi mở đầu + từng ý */
  mode: 'ai' | 'manual'
  /** (0.14) tự ghi một bài mà dựng nhiều video: true = các video đọc chung bài đó, còn lại Claude viết khác từ video 2 */
  same: boolean
  /** (0.15) chủ đề riêng của từng video khi dựng từ 2 video; bỏ trống = Claude tự chọn */
  takes: TakeTopic[]
  hook: string
  hookTitle: string
  rows: PointRow[]
  ending: string
  durationSec: number
  missing: 'card' | 'reuse' | 'ai'
  voice: TtsProvider | null
  emotion: VoiceEmotion
  subtitles: boolean
  /** (0.13) kiểu chữ trên hình */
  textLook: TextLook
  transitions: boolean
  mood: MoodChoice
  musicPath: string | null
  colorMode: 'original' | 'auto'
  ctaOn: boolean
  ctaText: string
  notes: string
  brandId: string | null
  exportOn: boolean
  quality: 'draft' | 'standard' | 'high'
  thumbOn: boolean
  thumbNote: string
  outDir: string | null
  /** (0.10) dựng xong tự tạo dự án CapCut + «mẫu của tôi» */
  capcutOn: boolean
  styleId: string | null
}

/** màn hình ra lệnh mở form ở đúng mẫu đang chọn (đọc một lần rồi xoá) */
export const QUICK_KIND_KEY = 'nsv.quick.kind'

export const blankRow = (): PointRow => ({ label: '', title: '', say: '' })

export const emptyPoints = (kind: PointKind): PointsDraft => ({
  folders: [],
  name: templateLabel(kind),
  count: 1,
  aspect: '9:16',
  topic: '',
  facts: '',
  mode: 'ai',
  same: false,
  takes: [],
  hook: '',
  hookTitle: '',
  rows: [blankRow(), blankRow(), blankRow()],
  ending: '',
  durationSec: 40,
  missing: 'card',
  voice: null,
  emotion: 'auto',
  subtitles: true,
  textLook: 'auto',
  transitions: true,
  mood: 'auto',
  musicPath: null,
  colorMode: 'auto',
  ctaOn: false,
  ctaText: 'Lưu lại để dùng khi cần',
  notes: '',
  wordText: '',
  wordVoice: '',
  priceShort: false,
  priceMask: false,
  voicePrice: true,
  brandId: null,
  exportOn: true,
  quality: 'standard',
  thumbOn: false,
  thumbNote: '',
  outDir: null,
  capcutOn: false,
  styleId: null,
})

/** (0.15) video đầu tiên chọn được chủ đề riêng; null = không có (một video, đọc chung một bài, tự ghi mà chưa có Claude) */
export const pointsTakesFrom = (d: PointsDraft, claude = true): number | null => (d.count < 2 ? null : d.mode === 'ai' ? 0 : d.same || !claude ? null : 1)
/** chủ đề từng video gửi cho Claude; không video nào ghi → [] */
export function pointsTopics(d: PointsDraft): string[] {
  const from = pointsTakesFrom(d)
  return from === null ? [] : topicList(d.takes, d.count, from)
}

export const filledRows = (rows: PointRow[]): PointRow[] => rows.filter((r) => r.title.trim() || r.say.trim())

export function buildPointsJob(kind: PointKind, d: PointsDraft): TemplateJobInput {
  const own = d.mode === 'manual'
  const notes = d.notes.trim()
  const topics = pointsTopics(d)
  return {
    name: d.name.trim() || templateLabel(kind),
    origin: 'ui',
    sourceFolders: d.folders,
    ...(d.excludeFiles ? { excludeFiles: d.excludeFiles } : {}),
    count: d.count,
    aspect: d.aspect,
    ...(d.brandId ? { brandId: d.brandId } : {}),
    export: { on: d.exportOn, quality: d.quality, hardware: true, ...(d.outDir ? { dir: d.outDir } : {}), ...(d.exportOn && d.thumbOn ? { thumbnail: { on: true, note: d.thumbNote.trim().slice(0, 500) } } : {}) },
    ...(d.capcutOn || d.styleId ? { capcut: { on: d.capcutOn, ...(d.styleId ? { style: d.styleId } : {}) } } : {}),
    template: {
      id: kind,
      params: {
        // tự ghi kịch bản mà bỏ trống chủ đề → lấy lời mở đầu
        topic: d.topic.trim() || (own ? d.hook.trim() : ''),
        facts: d.facts.trim(),
        ...(own
          ? {
              hook: d.hook.trim(),
              hookTitle: d.hookTitle.trim(),
              points: filledRows(d.rows).map((r) => ({ ...(r.label.trim() ? { label: r.label.trim() } : {}), title: r.title.trim(), say: r.say.trim() })),
              ending: d.ending.trim(),
              ...(d.count > 1 && !d.same ? { vary: true } : {}),
            }
          : {}),
        ...(topics.length ? { topics } : {}),
        durationSec: d.durationSec,
        missing: d.missing,
        ...(d.voice ? { voice: d.voice } : {}),
        emotion: d.emotion,
        subtitles: d.subtitles,
        textLook: d.textLook,
        transitions: d.transitions,
        mood: d.mood,
        ...(d.musicPath ? { musicPath: d.musicPath } : {}),
        color: d.colorMode,
        cta: { on: d.ctaOn, ...(d.ctaOn ? { text: d.ctaText.trim() } : {}) },
        ...(notes ? { notes } : {}),
        ...wordingOf(d),
      },
    },
  }
}

/** lỗi còn lại trên form → câu dễ hiểu (rỗng = dựng được) */
export function pointsProblems(kind: PointKind, d: PointsDraft, hasClaude: boolean): string[] {
  const out: string[] = []
  if (!d.folders.length) out.push('Chọn thư mục source ở bước 1.')
  if (d.mode === 'ai') {
    if (d.topic.trim().length < 2) out.push('Ghi chủ đề ở bước 2.')
    if (!hasClaude) out.push('Để AI viết kịch bản cần kết nối Claude — hoặc chọn «Tự ghi».')
  } else {
    if (d.hook.trim().length < 2) out.push('Kịch bản: còn thiếu lời mở đầu.')
    const rows = filledRows(d.rows)
    if (!rows.length) out.push('Kịch bản: ghi ít nhất một ý.')
    rows.forEach((r) => {
      const i = d.rows.indexOf(r) + 1
      if (!r.title.trim()) out.push(`Ý ${i}: còn thiếu tít.`)
      if (r.say.trim().length < 2) out.push(`Ý ${i}: còn thiếu lời đọc.`)
    })
  }
  if (!d.voice) out.push('Chọn giọng đọc ở bước 3: Vbee hoặc giọng CapCut.')
  if (d.ctaOn && !d.ctaText.trim()) out.push('Câu chốt: đang bật nhưng chưa có chữ.')
  if (!out.length) {
    const r = TemplateJobSchema.safeParse(buildPointsJob(kind, d))
    if (!r.success) out.push(...new Set(r.error.issues.slice(0, 3).map((i) => (i.code === 'too_big' ? 'Có ô ghi quá dài — rút ngắn lại.' : i.message))))
  }
  return out
}
