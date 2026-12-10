/**
 * MẪU NHANH ⚡ — chọn kiểu edit (Thời sự / Beauty / Hàng loạt), điền vài ô, app tự dựng + xuất MP4 hàng loạt.
 * Thời sự: Hook (giọng AI + khung tít) → Thân (giọng của mẫu — Claude chọn lời / chỉ nhạc / nhạc + giọng AI)
 * → CTA (chữ chốt + SFX). Nhạc: Claude chọn theo hook (mood «Tự động») hoặc theo mood người dùng chọn.
 */
import { AlertTriangle, FolderOpen, FolderPlus, Loader2, Music, NotebookPen, Play, Settings2, Sparkles, Square, X, Zap } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ASPECT_PRESETS } from '@shared/aspect'
import type { SourceScan } from '@shared/control'
import type { MusicLibInfo } from '@shared/ipc'
import { MOODS, type MusicMood } from '@shared/music-mood'
import type { AspectRatio } from '@shared/schema/project'
import type { PublicSettings, TtsProvider } from '@shared/schema/settings'
import { hookHeadline, KICKER_SUGGESTIONS, TEMPLATE_KINDS, TemplateJobSchema, type CtaSfx, type MoodChoice, type NewsLook, type TemplateJobInput } from '@shared/templates/job'
import { spreadTexts } from '@shared/templates/spread'
import { fitNewsbox } from '@shared/brain/graphics'
import { notesAskForScenes } from '@shared/templates/notes'
import { parseWordRules, wordingOn, type Wording } from '@shared/templates/wording'
import { estimateSpeechSec, sectionTiming, speechTarget } from '@shared/templates/timing'
import { EMOTIONS, type VoiceEmotion } from '@shared/tts-voices'
import { api, cleanError, isDesktop } from '../../api'
import { editor } from '../../store/editor'
import { useJobs } from '../../store/jobs'
import { useLibrary } from '../../store/library'
import { Modal, Segmented, Toggle } from '../ui'
import { playFile, stopPlayback, useVoiceOptions, VoicePicker } from '../VoicePicker'
import { WhisperSetup } from '../WhisperSetup'
import { ElevenVoices } from './ElevenVoices'
import { EstimateBar } from './EstimateBar'
import { HookPicker } from './HookPicker'
import { SourceFilter } from './SourceFilter'
import { WordingNotes } from './WordingNotes'
import { AI_MODAL, AI_TITLE, AI_WIDTH } from '../ai/AiTabs'
import { aiFootageSources } from '../../lib/ai-sources'
import { ThumbNote } from '../ThumbNote'
import { BodyFileRow, PerVideoBodies, PerVideoScripts, type PerVideoRow } from './PerVideoScripts'

const MUSIC_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus']
const DURATIONS = [15, 20, 30, 45, 60]
const COUNTS = [1, 2, 3, 5, 10]
const MAX_COUNT = 20
const CTA_SFX: { value: CtaSfx; label: string }[] = [
  { value: 'cine-hit', label: 'Cinematic hit' },
  { value: 'boom', label: 'Boom' },
  { value: 'bass-drop', label: 'Bass drop' },
  { value: 'hit', label: 'Hit' },
  { value: 'punch', label: 'Cú đấm' },
]
const DRAFT_KEY = 'nsv.quick.news.v2'
/** nháp bản cũ: giữ mọi ô trừ mood (mặc định mới = Claude chọn theo hook) */
const DRAFT_KEY_V1 = 'nsv.quick.news.v1'

interface Draft {
  folders: string[]
  /** (0.9.4) bước «Lọc source»: file KHÔNG dùng — undefined = app tự lọc clip hỏng rõ khi dựng */
  excludeFiles?: string[]
  name: string
  count: number
  aspect: AspectRatio
  hookText: string
  /** (0.9.2) nhiều video: một hook chung · mỗi video một hook (+ lời thân) — mỗi hook dựng thành một job */
  hookPer: 'same' | 'each'
  perVideo: PerVideoRow[]
  voice: TtsProvider | null
  emotion: VoiceEmotion
  /** kiểu chữ: Hóng biến (khung tít, chữ tóm ý 2 dòng, phụ đề từng chữ) / Bản tin */
  look: NewsLook
  /** nhãn khung tít: 'auto' = Claude chọn, '' = không nhãn */
  kicker: string
  /** tít trong khung — trống = Claude viết từ lời hook */
  headline: string
  cardSlot: 'lower' | 'top'
  form: 'music' | 'voice' | 'speech'
  /** thân «chỉ nhạc»: tổng thời lượng; thân «giọng của mẫu»: tổng mục tiêu */
  durationSec: number
  narration: string
  /** (0.9.2) thân «giọng AI đọc tiếp»: Claude viết lời thân (ô lời trống) */
  narrAi: boolean
  /** (0.9.4) nhiều video: một lời thân chung · mỗi video một lời thân (gõ / file kịch bản / file giọng thu sẵn) */
  bodyPer: 'same' | 'each'
  /** (0.9.4) file giọng thu sẵn cho lời thân (một lời thân chung) */
  voiceFile: string | null
  /** (0.9.4) màu: giữ màu gốc / tự cân an toàn */
  colorMode: 'original' | 'auto'
  /** (0.9.4) phụ đề nói tới đâu hiện tới đó */
  subWord: boolean
  /** thân «giọng của mẫu»: Claude viết chữ tóm ý từng đoạn */
  captions: boolean
  mood: MoodChoice
  musicPath: string | null
  textsOn: boolean
  texts: string
  ctaOn: boolean
  ctaText: string
  ctaSfx: CtaSfx
  subtitles: boolean
  /** (0.9) cảnh mở đầu: AI chọn / file người dùng chọn (+ giây bắt đầu) */
  hookMode: 'auto' | 'file'
  hookPath: string | null
  hookFrom: number | null
  /** (0.9) tít: AI tự viết / tự ghi — (0.9.5) / giống lời hook (giọng đọc gì, tít ghi y chang) */
  headlineMode: 'ai' | 'manual' | 'hook'
  /** (0.9) box tin tức cố định — nhớ giữa các lần dùng */
  newsboxOn: boolean
  newsboxPos: 'middle' | 'top' | 'lower'
  newsboxSpan: 'video' | 'hook'
  /** (0.9) chữ thân: Claude viết */
  textsAi: boolean
  /** (0.9) kiểu phụ đề — 0.9.1 mặc định đỏ viền trắng như clip mẫu */
  subSize: 'red' | 'small' | 'big'
  /** phiên bản nháp — 2 (0.9.1): đổi mặc định phụ đề đỏ + box ở chỗ «Dưới» đã chốt */
  rev?: number
  /** (0.9) ghi chú khi dựng — AI đọc và làm theo */
  notes: string
  /** (0.9.5) lưu ý chữ & giọng đọc: mỗi dòng «lời đọc → chữ ghi» / «chữ → cách đọc» + 3 nút nhanh cho giá */
  wordText: string
  wordVoice: string
  priceShort: boolean
  priceMask: boolean
  voicePrice: boolean
  exportOn: boolean
  /** (0.9) thumbnail cho nền tảng khi xuất */
  thumbOn: boolean
  thumbNote: string
  quality: 'draft' | 'standard' | 'high'
  outDir: string | null
  brandId: string | null
}

const EMPTY: Draft = {
  folders: [],
  name: 'Thời sự',
  count: 3,
  aspect: '9:16',
  hookText: '',
  hookPer: 'same',
  perVideo: [],
  voice: null,
  emotion: 'auto',
  look: 'gossip',
  kicker: 'auto',
  headline: '',
  cardSlot: 'lower',
  form: 'music',
  durationSec: 20,
  narration: '',
  narrAi: false,
  bodyPer: 'each',
  voiceFile: null,
  colorMode: 'auto',
  subWord: true,
  captions: true,
  mood: 'auto',
  musicPath: null,
  textsOn: false,
  texts: '',
  ctaOn: true,
  ctaText: 'Theo dõi ngay',
  ctaSfx: 'cine-hit',
  subtitles: true,
  hookMode: 'auto',
  hookPath: null,
  hookFrom: null,
  headlineMode: 'ai',
  newsboxOn: false,
  newsboxPos: 'lower',
  newsboxSpan: 'video',
  textsAi: false,
  subSize: 'red',
  rev: 2,
  notes: '',
  wordText: '',
  wordVoice: '',
  priceShort: false,
  priceMask: false,
  // giọng AI hay đọc sai «9k» → mặc định đọc rõ «9 nghìn» (chữ trên màn hình vẫn «9k»)
  voicePrice: true,
  exportOn: true,
  thumbOn: false,
  thumbNote: '',
  quality: 'standard',
  outDir: null,
  brandId: null,
}

function loadDraft(): Draft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Draft>
      const d = { ...EMPTY, ...saved }
      // nháp 0.8: tít đã gõ → «Tự ghi»
      if (!saved.headlineMode) d.headlineMode = d.headline.trim() ? 'manual' : 'ai'
      // nháp trước 0.9.1: chuyển sang kiểu cố định bạn đã chốt (phụ đề đỏ viền trắng, box ở dưới)
      if ((saved.rev ?? 1) < 2) Object.assign(d, { subSize: 'red', newsboxPos: 'lower', rev: 2 })
      return d
    }
    const old = localStorage.getItem(DRAFT_KEY_V1)
    if (!old) return EMPTY
    const { mood: _mood, ...rest } = JSON.parse(old) as Partial<Draft>
    return { ...EMPTY, ...rest }
  } catch {
    return EMPTY
  }
}

const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
const lines = (s: string): string[] =>
  s
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)

/** tên trường dễ hiểu cho thông báo lỗi */
const FIELD: Record<string, string> = {
  sourceFolders: 'Thư mục source',
  'template.params.hook.text': 'Lời hook',
  'template.params.hook.card.kicker': 'Nhãn khung tít',
  'template.params.hook.card.headline': 'Tít',
  'template.params.durationSec': 'Thời lượng',
  'template.params.body.narration': 'Lời đọc tiếp',
  'template.params.texts.lines': 'Chữ',
  'template.params.cta.text': 'Câu CTA',
  'template.params.notes': 'Ghi chú khi dựng',
  name: 'Tên',
}

export function buildJob(d: Draft): TemplateJobInput {
  return {
    name: d.name.trim() || 'Thời sự',
    origin: 'ui',
    sourceFolders: d.folders,
    ...(d.excludeFiles ? { excludeFiles: d.excludeFiles } : {}),
    count: d.count,
    aspect: d.aspect,
    ...(d.brandId ? { brandId: d.brandId } : {}),
    export: { on: d.exportOn, quality: d.quality, hardware: true, ...(d.outDir ? { dir: d.outDir } : {}), ...(d.exportOn && d.thumbOn ? { thumbnail: { on: true, note: d.thumbNote.trim().slice(0, 500) } } : {}) },
    template: {
      id: 'news',
      params: {
        hook: {
          text: d.hookText.trim(),
          emotion: d.emotion,
          ...(d.voice ? { voice: d.voice } : {}),
          card: {
            kicker: d.kicker.trim(),
            ...(d.headlineMode === 'hook' ? { fromHook: true } : d.headlineMode === 'manual' && d.headline.trim() ? { headline: d.headline.trim() } : {}),
            slot: d.cardSlot,
          },
          clip: d.hookMode === 'file' && d.hookPath ? { mode: 'file', path: d.hookPath, ...(d.hookFrom !== null ? { from: d.hookFrom } : {}) } : { mode: 'auto' },
        },
        look: d.look,
        newsbox: { on: d.newsboxOn, position: d.newsboxPos, span: d.newsboxSpan },
        ...(d.form !== 'voice' || d.narrAi ? { durationSec: d.durationSec } : {}),
        body:
          d.form === 'music'
            ? { form: 'music' }
            : d.form === 'speech'
              ? { form: 'speech', captions: d.captions }
              : { form: 'voice', narration: d.narration.trim(), ai: d.narrAi, ...(d.voiceFile ? { voiceFile: d.voiceFile } : {}) },
        mood: d.mood,
        ...(d.musicPath ? { musicPath: d.musicPath } : {}),
        texts: { on: d.textsOn, ai: d.textsOn && d.textsAi, lines: d.textsOn && !d.textsAi ? lines(d.texts) : [] },
        cta: { on: d.ctaOn, sfx: d.ctaSfx, ...(d.ctaOn ? { text: d.ctaText.trim() } : {}) },
        subtitles: d.subtitles ? 'narration' : 'off',
        subtitleSize: d.subSize,
        subtitleWordByWord: d.subWord,
        color: d.colorMode,
        ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
        ...wordingOf(d),
      },
    },
  }
}

/** (0.9.5) lưu ý chữ & giọng đọc → trường `wording` của job (không bật gì → bỏ trống) */
function wordingOf(d: Draft): { wording?: Wording } {
  const w: Wording = {
    text: parseWordRules(d.wordText).rules,
    voice: parseWordRules(d.wordVoice).rules,
    priceShort: d.priceShort,
    priceMask: d.priceMask,
    voicePrice: d.voicePrice,
  }
  return wordingOn(w) ? { wording: w } : {}
}

/** đang ở chế độ «mỗi video một hook» */
export const perVideoOn = (d: Pick<Draft, 'hookPer' | 'count'>): boolean => d.hookPer === 'each' && d.count > 1
/** (0.9.4) đang ở chế độ «mỗi video một lời thân» (thân giọng AI / giọng thu sẵn) */
export const bodyPerOn = (d: Pick<Draft, 'bodyPer' | 'count' | 'form'>): boolean => d.form === 'voice' && d.bodyPer === 'each' && d.count > 1

/**
 * (0.9.2) danh sách job sẽ gửi: một hook chung → 1 job `count` bản; mỗi video một hook (0.9.4: hoặc một lời thân) →
 * `count` job (mỗi job 1 bản, hook / lời thân / file giọng / tít riêng), chung thư mục xuất qua `batch`
 */
export function buildJobs(d: Draft, batchId: string): TemplateJobInput[] {
  const hookEach = perVideoOn(d)
  const bodyEach = bodyPerOn(d)
  if (!hookEach && !bodyEach) return [buildJob(d)]
  const name = d.name.trim() || 'Thời sự'
  return Array.from({ length: d.count }, (_, i) => {
    const row = d.perVideo[i] ?? { hook: '', narration: '' }
    // tít riêng từ file kịch bản — trừ khi chọn «Giống lời hook» (tít = hook của chính video này)
    const head = hookEach && d.headlineMode !== 'hook' ? row.headline?.trim() : undefined
    const j = buildJob({
      ...d,
      count: 1,
      hookText: hookEach ? row.hook : d.hookText,
      narration: bodyEach ? row.narration : d.narration,
      voiceFile: bodyEach ? (row.voiceFile ?? null) : d.voiceFile,
      ...(head ? { headlineMode: 'manual' as const, headline: head } : {}),
    })
    return { ...j, name: `${name} — video ${i + 1}`, batch: { id: batchId, index: i, total: d.count, name } }
  })
}

/** lỗi kiểm tra form → câu tiếng Việt dễ hiểu */
const ISSUE: Record<string, string> = {
  sourceFolders: 'chọn ít nhất một thư mục',
  'template.params.hook.text': 'nhập câu mở đầu',
  'template.params.body.narration': 'nhập lời đọc tiếp sau hook (hoặc chọn «AI viết»)',
  'template.params.cta.text': 'nhập chữ CTA',
}

function issueText(i: { code: string; message: string; minimum?: unknown; maximum?: unknown }): string {
  if (i.code === 'too_small') return i.minimum !== undefined ? `quá ngắn / quá nhỏ (tối thiểu ${String(i.minimum)})` : 'còn trống'
  if (i.code === 'too_big') return i.maximum !== undefined ? `quá dài / quá lớn (tối đa ${String(i.maximum)})` : 'quá dài'
  if (i.code === 'invalid_type') return 'còn trống'
  return i.message
}

export function TemplateDialog({ top, onClose }: { top: ReactNode; onClose(): void }) {
  const [kind, setKind] = useState<'news' | 'beauty' | 'batch'>('news')
  const [d, setD] = useState<Draft>(loadDraft)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]): void => setD((x) => ({ ...x, [k]: v }))
  const [scan, setScan] = useState<Record<string, { video: number; image: number; sec: number; files: SourceScan['files'] } | 'busy' | string>>({})
  const [lib, setLib] = useState<MusicLibInfo | null>(null)
  const [sending, setSending] = useState(false)
  const [sfxStop, setSfxStop] = useState<null | (() => void)>(null)
  const voiceOptions = useVoiceOptions()
  const brands = useLibrary((s) => s.brands)
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const hasWhisper = settings ? settings.providers.asr.type === 'whisper-cpp' && !!settings.providers.asr.binaryPath && !!settings.providers.asr.modelPath : true
  const hasClaude = settings ? settings.secrets.anthropic : true

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(d))
    } catch {
      // không lưu được nháp → bỏ qua
    }
  }, [d])
  useEffect(() => {
    void api.musicLib.list().then(setLib, () => setLib(null))
    void api.settings.get().then(setSettings, () => undefined)
    return () => stopPlayback()
  }, [])
  // tóm tắt từng thư mục source
  useEffect(() => {
    for (const f of d.folders) {
      if (scan[f]) continue
      setScan((s) => ({ ...s, [f]: 'busy' }))
      void api.jobs.scanSource(f).then(
        (r) => setScan((s) => ({ ...s, [f]: { video: r.totals.video, image: r.totals.image, sec: r.totals.durationSec, files: r.files } })),
        (e) => setScan((s) => ({ ...s, [f]: cleanError(e) })),
      )
    }
  }, [d.folders, scan])

  // ước lượng trực tiếp (cùng hàm thuần dùng khi dựng)
  const est = useMemo(() => {
    const rate = d.voice?.type === 'system' ? 4.2 * d.voice.rate : 4.2
    const hookVoiceSec = Math.max(0.8, estimateSpeechSec((perVideoOn(d) ? d.perVideo[0]?.hook : d.hookText) || 'Tin nóng hôm nay', rate))
    const cta = { on: d.ctaOn, text: d.ctaText }
    const timing = sectionTiming({
      hookVoiceSec,
      body:
        d.form === 'music'
          ? { form: 'music', durationSec: d.durationSec }
          : d.form === 'speech'
            ? { form: 'speech', speechSec: speechTarget(d.durationSec, hookVoiceSec, cta) }
            : d.narrAi && !(bodyPerOn(d) ? (d.perVideo[0]?.narration ?? '') : d.narration).trim()
              ? { form: 'voice', narrationSec: Math.max(6, d.durationSec - hookVoiceSec - 0.95 - (d.ctaOn ? 3 : 0)) }
              : { form: 'voice', narrationSec: Math.max(1, estimateSpeechSec((bodyPerOn(d) ? d.perVideo[0]?.narration : d.narration) || 'lời đọc', rate)) },
      cta,
    })
    const tl = lines(d.texts)
    const spread = d.textsOn && !d.textsAi && tl.length ? spreadTexts(tl, timing.body.start, timing.body.end) : null
    return { timing, spread }
  }, [d.hookText, d.hookPer, d.bodyPer, d.count, d.perVideo, d.narrAi, d.voice, d.form, d.durationSec, d.narration, d.ctaOn, d.ctaText, d.textsOn, d.textsAi, d.texts])
  const speechNoWhisper = d.form === 'speech' && !hasWhisper

  const jobs = useMemo(() => buildJobs(d, 'check'), [d])
  const problems = useMemo(() => {
    const out: string[] = []
    jobs.forEach((job, k) => {
      const r = TemplateJobSchema.safeParse(job)
      if (!r.success)
        for (const i of r.error.issues.slice(0, 6)) {
          const path = i.path.map(String).join('.')
          const msg = `${FIELD[path] ?? path}: ${ISSUE[path] ?? issueText(i)}`
          const line = jobs.length > 1 ? `Video ${k + 1} — ${msg}` : msg
          if (!out.includes(line)) out.push(line)
        }
    })
    if (est.timing.error) out.push(est.timing.error)
    if (est.spread?.error) out.push(est.spread.error)
    if (speechNoWhisper) out.push('Thân «Giọng của mẫu» cần nhận lời nói (whisper.cpp) — bấm «Tự cài nhận lời nói» ở mục Thân.')
    if (d.hookMode === 'file' && !d.hookPath) out.push('Cảnh mở đầu: bấm chọn một clip (hoặc để «AI chọn»).')
    if (d.headlineMode === 'manual' && (d.look === 'gossip' || d.newsboxOn) && !d.headline.trim()) out.push('Tít: đang chọn «Tự ghi» nhưng còn trống.')
    return out
  }, [jobs, est, speechNoWhisper, d.hookMode, d.hookPath, d.headlineMode, d.headline, d.look, d.newsboxOn])

  const addFolder = async (): Promise<void> => {
    const f = await api.dialog.openFolder({ title: 'Chọn thư mục source (clip quay, B-roll, ảnh)' })
    if (f && !d.folders.includes(f)) set('folders', [...d.folders, f])
  }
  const playSfx = async (): Promise<void> => {
    if (sfxStop) {
      sfxStop()
      return
    }
    try {
      const p = await api.sfx.ensure(d.ctaSfx)
      const s = playFile(p, () => setSfxStop(null))
      setSfxStop(() => s)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  const submit = async (): Promise<void> => {
    setSending(true)
    try {
      const list = buildJobs(d, `${Date.now().toString(36)}`)
      for (const job of list) useJobs.getState().upsert(await api.jobs.submit(job))
      useJobs.getState().setOpen(true)
      editor().notify(
        list.length > 1
          ? `Đã xếp hàng ${list.length} video «${d.name.trim() || 'Thời sự'}» — mỗi video một hook, chung thư mục xuất. Xem tiến độ ở nút Job trên thanh trên.`
          : `Đã xếp hàng ${d.count} video «${list[0].name}» — xem tiến độ ở nút Job trên thanh trên.`,
        'success',
      )
      onClose()
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setSending(false)
    }
  }

  const textList = lines(d.texts)
  const misfit = est.spread && !est.spread.fits ? textList.length - est.spread.maxLines : 0
  const moodCount = (m: MusicMood): string => {
    const n = lib?.byMood[m] ?? 0
    return n ? `${n} bài` : lib?.online ? 'tìm online' : 'trống'
  }
  const libTotal = lib ? lib.tracks.length : 0
  const musicHint =
    d.mood === 'auto'
      ? hasClaude
        ? `Claude đọc hook, chọn bài hợp không khí (kiểu hóng biến / giật tít) trong ${libTotal} bài của kho${lib?.online ? ' — thiếu thì tự tìm nhạc cho phép dùng thương mại' : ''}, và chọn tiếng mở màn hook.`
        : 'Chưa kết nối Claude → app đoán mood theo từ khoá của hook rồi chọn bài như cũ.'
      : `${hasClaude ? 'Claude xếp hạng các bài hợp hook trong mood này' : 'App tự chọn bài hợp mood'}, đủ dài, kết đúng phách${(lib?.byMood[d.mood] ?? 0) === 0 ? (lib?.online ? ' — kho chưa có bài mood này: tự tìm nhạc cho phép dùng thương mại' : ' — kho chưa có bài mood này (bật tìm online trong Cài đặt → Kho nhạc)') : ''}.`
  const sources = d.folders.flatMap((f) => {
    const s = scan[f]
    return s && typeof s === 'object' ? [{ folder: f, files: s.files }] : []
  })
  const aiSources = aiFootageSources(settings)
  const addNote = (t: string): void => set('notes', d.notes.trim() ? `${d.notes.trim().replace(/[.,;]?$/, '.')} ${t}` : t)
  const subSizePick =
    d.subtitles && d.form !== 'music' ? (
      <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
        <span className="hint" style={{ margin: 0 }}>Kiểu phụ đề</span>
        <Segmented<Draft['subSize']>
          value={d.subSize}
          onChange={(v) => set('subSize', v)}
          options={[
            { value: 'red', label: 'Đỏ viền trắng' },
            { value: 'small', label: 'Nhỏ gọn trắng' },
            { value: 'big', label: 'To từng cụm' },
          ]}
        />
      </span>
    ) : null
  // (0.9.5) «tít giống lời hook» + box tin tức: hook dài → chữ trong box thu nhỏ (báo trước)
  const longHook =
    d.headlineMode === 'hook' &&
    d.newsboxOn &&
    (perVideoOn(d) ? d.perVideo.slice(0, d.count).map((r) => r.hook) : [d.hookText]).some((h) => h.trim() && fitNewsbox(hookHeadline(h), d.aspect).fontSize <= 60)
  const kickerCustom = d.kicker !== 'auto' && d.kicker !== '' && !(KICKER_SUGGESTIONS as readonly string[]).includes(d.kicker)

  return (
    <Modal
      title={AI_TITLE}
      icon={<Sparkles size={16} color="var(--accent)" />}
      onClose={onClose}
      width={AI_WIDTH}
      className={AI_MODAL}
      footer={
        <>
          {problems.length > 0 && (
            <span className="hint qt-problem" title={problems.join('\n')}>
              <AlertTriangle size={12} /> {problems[0]}
              {problems.length > 1 ? ` (+${problems.length - 1})` : ''}
            </span>
          )}
          <button className="btn" onClick={onClose}>
            Đóng
          </button>
          <button className="btn primary" disabled={kind !== 'news' || problems.length > 0 || sending} onClick={() => void submit()}>
            {sending ? <Loader2 size={14} className="spin" /> : <Zap size={14} />} Dựng {d.count} video{d.exportOn ? ' + xuất MP4' : ''}{d.exportOn && d.thumbOn ? ' + thumbnail' : ''}
          </button>
        </>
      }
    >
      {top}
      <div className="qt-kinds">
        {TEMPLATE_KINDS.map((k) => (
          <button key={k.id} className={`qt-kind ${kind === k.id ? 'on' : ''}`} disabled={!k.ready} onClick={() => setKind(k.id)}>
            <b>{k.label}</b>
            <span>{k.ready ? k.hint : 'Sắp có'}</span>
          </button>
        ))}
      </div>

      <div className="step">
        <div className="step-num">1</div>
        <div>
          <h4>Source & số video</h4>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="btn sm primary" disabled={!isDesktop} onClick={() => void addFolder()}>
              {d.folders.length ? <FolderPlus size={13} /> : <FolderOpen size={13} />} {d.folders.length ? 'Thêm thư mục' : 'Chọn thư mục source'}
            </button>
            <input className="input" style={{ width: 200, marginLeft: 'auto' }} value={d.name} onChange={(e) => set('name', e.target.value)} placeholder="Tên (đặt tên file)" />
          </div>
          {d.folders.map((f) => {
            const s = scan[f]
            return (
              <div key={f} className="path-chip" title={f} style={{ marginTop: 6, marginRight: 6 }}>
                <FolderOpen size={12} /> {base(f)}
                <span className="hint" style={{ margin: 0 }}>
                  {s === 'busy' || !s ? '· đang đọc…' : typeof s === 'string' ? `· ${s}` : `· ${s.video} video (${Math.round(s.sec)}s)${s.image ? ` · ${s.image} ảnh` : ''}`}
                </span>
                <button className="icon-btn" title="Bỏ thư mục" onClick={() => set('folders', d.folders.filter((x) => x !== f))}>
                  <X size={11} />
                </button>
              </div>
            )
          })}
          {!d.folders.length && <div className="hint">Thư mục chứa clip quay thô, B-roll, ảnh. App tự xem hiểu từng clip (lần sau dùng lại, không xem lại).</div>}
          {d.folders.length ? (
            <SourceFilter folders={d.folders} hook={perVideoOn(d) ? d.perVideo[0]?.hook : d.hookText} value={d.excludeFiles} onChange={(v) => set('excludeFiles', v)} />
          ) : null}
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
            <span className="hint" style={{ margin: 0 }}>Số video</span>
            <Segmented<string>
              value={String(d.count)}
              onChange={(v) => set('count', Number(v))}
              options={[...new Set([...COUNTS, d.count])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: String(n) }))}
            />
            <span className="hint" style={{ margin: 0 }}>Khung</span>
            <Segmented<AspectRatio> value={d.aspect} onChange={(v) => set('aspect', v)} options={(Object.keys(ASPECT_PRESETS) as AspectRatio[]).map((a) => ({ value: a, label: ASPECT_PRESETS[a].label }))} />
            <span className="hint" style={{ margin: 0 }}>Kiểu chữ</span>
            <Segmented<NewsLook>
              value={d.look}
              onChange={(v) => set('look', v)}
              options={[
                { value: 'gossip', label: 'Hóng biến' },
                { value: 'news', label: 'Bản tin' },
              ]}
            />
            <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
              <span className="hint" style={{ margin: 0 }}>Màu</span>
              <Segmented<Draft['colorMode']>
                value={d.colorMode}
                onChange={(v) => set('colorMode', v)}
                options={[
                  { value: 'original', label: 'Giữ màu gốc' },
                  { value: 'auto', label: 'Tự cân (an toàn)' },
                ]}
              />
            </span>
          </div>
          <div className="hint">
            {d.colorMode === 'original'
              ? 'Giữ nguyên màu clip quay — không lọc màu, không tự cân. Video HDR của điện thoại vẫn được chuyển về màu thường cho đúng (không bị bạc màu).'
              : 'Tự cân sáng / cân trắng từng clip nhưng không đẩy sáng làm cháy vùng sáng (đèn, lửa, trời) + tông màu nhẹ theo mood nhạc.'}
          </div>
          <div className="hint">
            {d.look === 'gossip'
              ? 'Hóng biến: khung tít nhãn đỏ + hộp trắng chữ đỏ ở hook, chữ tóm ý 2 dòng (trắng / đỏ) ở trên.'
              : 'Bản tin: tít chạy theo từng chữ ở hook, chữ dạng thanh tên ở dưới, phụ đề theo style đã chọn.'}
          </div>
          {d.count > 1 && (
            <div className="hint">
              Mỗi bản mở đầu bằng cảnh khác, thứ tự cảnh và bài nhạc khác nhau — đăng nhiều kênh không bị trùng. Muốn mỗi video một hook riêng: chọn «Mỗi video một hook» ở bước 2 (gõ tay hoặc nhập file kịch bản).
            </div>
          )}
        </div>
      </div>

      <div className="step">
        <div className="step-num">2</div>
        <div>
          <h4>Hook — giọng AI đọc</h4>
          {d.count > 1 && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
              <Segmented<Draft['hookPer']>
                value={d.hookPer}
                onChange={(v) => setD((x) => ({ ...x, hookPer: v, perVideo: v === 'each' && !x.perVideo.some((r) => r.hook.trim()) && x.hookText.trim() ? [{ hook: x.hookText, narration: x.narration }] : x.perVideo }))}
                options={[
                  { value: 'same', label: `Một hook cho cả ${d.count} video` },
                  { value: 'each', label: 'Mỗi video một hook' },
                ]}
              />
              <span className="hint" style={{ margin: 0 }}>{d.hookPer === 'each' ? 'Gõ từng hook, dán cả danh sách hoặc nhập file kịch bản (Word / Excel / txt).' : ''}</span>
            </div>
          )}
          {perVideoOn(d) ? (
            <PerVideoScripts
              count={d.count}
              rows={d.perVideo}
              onRows={(r) => set('perVideo', r)}
              onCount={(n) => set('count', Math.max(2, n))}
              maxCount={MAX_COUNT}
              hookLabel="Hook"
              hookPlaceholder="Hook video 1 — VD: Hàng loạt vụ nổ bình ga khiến người dân hoảng sợ!"
              narration="hidden"
            />
          ) : (
            <textarea className="textarea" rows={2} style={{ minHeight: 48 }} value={d.hookText} onChange={(e) => set('hookText', e.target.value)} placeholder="VD: Phạm Thoại đứng hình khi cả kho hàng ướt sũng — quyết định xả hàng như cho không!" />
          )}
          <HookPicker value={{ mode: d.hookMode, path: d.hookPath, from: d.hookFrom }} onChange={(v) => setD((x) => ({ ...x, hookMode: v.mode, hookPath: v.path, hookFrom: v.from }))} sources={sources} hasClaude={hasClaude} />
          <div className={`qt-newsbox ${d.newsboxOn ? 'on' : ''}`}>
            <div className="nb-preview" aria-hidden>
              <span className="nb-kick">{d.kicker === 'auto' || !d.kicker ? 'CHẤN ĐỘNG' : d.kicker}</span>
              <span className="nb-box">TÍT GIẬT 3–4 DÒNG CHỮ ĐỎ IN HOA</span>
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Toggle checked={d.newsboxOn} onChange={(v) => set('newsboxOn', v)} label="Box tin tức cố định" />
              <div className="hint">Nhãn chữ đỏ nền trắng + hộp trắng viền đen, bóng đỏ, tít đỏ in hoa — giữ nguyên kiểu này mọi video. «Dưới» = đúng chỗ bạn đã chốt (tâm hộp 75% chiều cao).</div>
              {d.newsboxOn && (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
                  <span className="hint" style={{ margin: 0 }}>Vị trí</span>
                  <Segmented<Draft['newsboxPos']>
                    value={d.newsboxPos}
                    onChange={(v) => set('newsboxPos', v)}
                    options={[
                      { value: 'top', label: 'Trên' },
                      { value: 'middle', label: 'Giữa' },
                      { value: 'lower', label: 'Dưới' },
                    ]}
                  />
                  <Segmented<Draft['newsboxSpan']>
                    value={d.newsboxSpan}
                    onChange={(v) => set('newsboxSpan', v)}
                    options={[
                      { value: 'video', label: 'Hiện suốt video' },
                      { value: 'hook', label: 'Chỉ đoạn hook' },
                    ]}
                  />
                </div>
              )}
            </div>
          </div>
          {(d.look === 'gossip' || d.newsboxOn) && (
            <div className="qt-card">
              <div className="chip-set">
                <span className="hint" style={{ margin: '0 6px 0 0' }}>Nhãn</span>
                <button className={`chip-toggle ${d.kicker === 'auto' ? 'on' : ''}`} onClick={() => set('kicker', 'auto')} title={hasClaude ? 'Claude chọn nhãn hợp nội dung' : 'Chưa kết nối Claude → dùng «CHẤN ĐỘNG»'}>
                  AI chọn
                </button>
                {KICKER_SUGGESTIONS.map((k) => (
                  <button key={k} className={`chip-toggle ${d.kicker === k ? 'on' : ''}`} onClick={() => set('kicker', k)}>
                    {k}
                  </button>
                ))}
                <button className={`chip-toggle ${d.kicker === '' ? 'on' : ''}`} onClick={() => set('kicker', '')}>
                  Không nhãn
                </button>
                <input
                  className="input"
                  style={{ width: 130 }}
                  maxLength={40}
                  value={kickerCustom ? d.kicker : ''}
                  onChange={(e) => set('kicker', e.target.value.toUpperCase())}
                  placeholder="Nhãn khác…"
                  aria-label="Nhãn tự gõ"
                />
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
                <span className="hint" style={{ margin: 0 }}>Tít</span>
                <Segmented<Draft['headlineMode']>
                  value={d.headlineMode}
                  onChange={(v) => set('headlineMode', v)}
                  options={[
                    { value: 'ai', label: 'AI tự viết' },
                    { value: 'hook', label: 'Giống lời hook' },
                    { value: 'manual', label: 'Tự ghi' },
                  ]}
                />
                {d.headlineMode === 'hook' ? (
                  <span className="hint" style={{ margin: 0, flex: 1 }}>
                    {perVideoOn(d) ? 'Tít mỗi video = đúng lời hook của video đó — giọng đọc gì, tít ghi y chang.' : 'Tít = đúng lời hook — giọng đọc gì, tít ghi y chang.'}
                    {longHook ? ' Hook dài → chữ trong box tự nhỏ lại cho vừa 4 dòng.' : ''}
                  </span>
                ) : d.headlineMode === 'manual' ? (
                  <input className="input" style={{ flex: 1, minWidth: 220 }} maxLength={200} value={d.headline} onChange={(e) => set('headline', e.target.value)} placeholder={d.newsboxOn ? 'Tít trong box, 10–20 chữ (app tự chia 3–4 dòng)' : 'Tít trong khung'} aria-label="Tít" />
                ) : (
                  <span className="hint" style={{ margin: 0, flex: 1 }}>{hasClaude ? 'Claude viết tít giật từ lời hook (và lời nói trong clip).' : 'Chưa kết nối Claude → dùng chính lời hook làm tít.'}</span>
                )}
                {!d.newsboxOn && (
                  <Segmented<Draft['cardSlot']>
                    value={d.cardSlot}
                    onChange={(v) => set('cardSlot', v)}
                    options={[
                      { value: 'lower', label: 'Dưới' },
                      { value: 'top', label: 'Trên' },
                    ]}
                  />
                )}
              </div>
            </div>
          )}
          <VoicePicker value={d.voice} onChange={(v) => set('voice', v)} options={voiceOptions} sample={(perVideoOn(d) ? d.perVideo[0]?.hook : d.hookText) ?? ''} emotion={d.emotion} settingsLink />
          {d.voice?.type === 'elevenlabs' && <ElevenVoices value={d.voice} onChange={(v) => set('voice', v)} />}
          <div className="chip-set" style={{ marginTop: 6 }}>
            <span className="hint" style={{ margin: '0 6px 0 0' }}>Cảm xúc</span>
            <button className={`chip-toggle ${d.emotion === 'auto' ? 'on' : ''}`} onClick={() => set('emotion', 'auto')} title="Theo mood nhạc (Claude chỉnh từng câu khi đã kết nối)">
              Tự động
            </button>
            {EMOTIONS.map((e) => (
              <button key={e.id} className={`chip-toggle ${d.emotion === e.id ? 'on' : ''}`} title={e.hint} onClick={() => set('emotion', e.id)}>
                {e.label}
              </button>
            ))}
          </div>
          <div className="hint">Cảm xúc rõ nhất với ElevenLabs; Vbee / Viettel AI đổi nhẹ tốc độ đọc theo cảm xúc (Hào hứng nhanh hơn).</div>
        </div>
      </div>

      <div className="step">
        <div className="step-num">3</div>
        <div>
          <h4>Thân</h4>
          <Segmented<Draft['form']>
            value={d.form}
            onChange={(v) => set('form', v)}
            accent
            options={[
              { value: 'speech', label: 'Giọng của mẫu (Claude chọn lời)' },
              { value: 'music', label: 'Chỉ nhạc' },
              { value: 'voice', label: 'Nhạc + giọng AI đọc tiếp' },
            ]}
          />
          {d.form === 'speech' && (
            <>
              <div className="hint">
                App nghe lời nói trong từng clip, {hasClaude ? 'Claude chọn các đoạn hay nhất nối tiếp hook' : 'chọn các đoạn lời rõ nhất (kết nối Claude để AI chọn đoạn hay)'} — giữ nguyên tiếng thật, nhạc nền nhỏ dưới lời, hook không lặp cảnh đã dùng.
              </div>
              {speechNoWhisper && (
                <>
                  <div className="hint qt-problem" style={{ marginTop: 4 }}>
                    <AlertTriangle size={12} /> Chưa cài nhận lời nói (whisper.cpp) — bấm nút dưới, app tự tải và cài.
                  </div>
                  <WhisperSetup onInstalled={(s) => setSettings(s)} />
                </>
              )}
            </>
          )}
          {d.form !== 'voice' ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
              <span className="hint" style={{ margin: 0 }}>{d.form === 'speech' ? 'Tổng mục tiêu' : 'Tổng thời lượng'}</span>
              <Segmented<string> value={DURATIONS.includes(d.durationSec) ? String(d.durationSec) : 'custom'} onChange={(v) => v !== 'custom' && set('durationSec', Number(v))} options={[...DURATIONS.map((n) => ({ value: String(n), label: `${n}s` })), { value: 'custom', label: 'Tuỳ' }]} />
              <input className="input" type="number" min={8} max={300} style={{ width: 70 }} value={d.durationSec} onChange={(e) => set('durationSec', Math.max(8, Math.min(300, Number(e.target.value) || 8)))} />
              <span className="hint" style={{ margin: 0 }}>giây{d.form === 'speech' ? ' — độ dài thật theo các đoạn lời được chọn' : ''}</span>
              {d.form === 'speech' && (
                <div style={{ display: 'flex', gap: 14, width: '100%', flexWrap: 'wrap' }}>
                  <Toggle checked={d.captions} onChange={(v) => set('captions', v)} label={`Chữ tóm ý từng đoạn${hasClaude ? ' (Claude viết, VD «NỒI CHIÊN KHÔNG DẦU / 199K RẺ ĐIÊNG»)' : ''}`} />
                  <Toggle checked={d.subtitles} onChange={(v) => set('subtitles', v)} label="Phụ đề lời nói" />
                  {subSizePick}
                  {d.subtitles && <Toggle checked={d.subWord} onChange={(v) => set('subWord', v)} label="Nói tới đâu hiện tới đó (1 dòng ngắn)" />}
                </div>
              )}
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                <span className="hint" style={{ margin: 0 }}>Lời thân</span>
                <Segmented<'ai' | 'manual'>
                  value={d.narrAi ? 'ai' : 'manual'}
                  onChange={(v) => set('narrAi', v === 'ai')}
                  options={[
                    { value: 'ai', label: 'AI viết' },
                    { value: 'manual', label: 'Tự ghi / từ file' },
                  ]}
                />
                {d.narrAi && (
                  <>
                    <span className="hint" style={{ margin: 0 }}>Tổng mục tiêu</span>
                    <Segmented<string> value={DURATIONS.includes(d.durationSec) ? String(d.durationSec) : 'custom'} onChange={(v) => v !== 'custom' && set('durationSec', Number(v))} options={[...DURATIONS.map((n) => ({ value: String(n), label: `${n}s` })), { value: 'custom', label: 'Tuỳ' }]} />
                    <input className="input" type="number" min={8} max={300} style={{ width: 70 }} value={d.durationSec} onChange={(e) => set('durationSec', Math.max(8, Math.min(300, Number(e.target.value) || 8)))} />
                    <span className="hint" style={{ margin: 0 }}>giây</span>
                  </>
                )}
              </div>
              {d.count > 1 && (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                  <Segmented<Draft['bodyPer']>
                    value={d.bodyPer}
                    onChange={(v) => set('bodyPer', v)}
                    options={[
                      { value: 'each', label: `Mỗi video một lời thân (${d.count} ô)` },
                      { value: 'same', label: `Một lời thân cho cả ${d.count} video` },
                    ]}
                  />
                </div>
              )}
              {d.narrAi && (
                <div className="hint">
                  {hasClaude
                    ? `Claude viết lời đọc tiếp theo hook${perVideoOn(d) ? ' của từng video' : ''}, khớp hình trong thư mục và ghi chú khi dựng — không bịa số liệu.${bodyPerOn(d) ? ' Ô nào đã có lời (gõ / file) hoặc giọng thu sẵn thì dùng đúng lời đó.' : ''}`
                    : 'Cần kết nối Claude để AI viết lời thân (Cài đặt → Kết nối Claude) — hoặc chọn «Tự ghi».'}
                </div>
              )}
              {bodyPerOn(d) ? (
                <PerVideoBodies count={d.count} rows={d.perVideo} onRows={(r) => set('perVideo', r)} onCount={(n) => set('count', Math.max(2, n))} maxCount={MAX_COUNT} aiFill={d.narrAi} />
              ) : (
                !d.narrAi && (
                  <>
                    <textarea className="textarea" rows={3} style={{ marginTop: 8 }} value={d.narration} onChange={(e) => set('narration', e.target.value)} placeholder="Lời đọc tiếp sau hook (cùng giọng) — độ dài video theo độ dài lời." />
                    <BodyFileRow voiceFile={d.voiceFile} onVoiceFile={(f) => set('voiceFile', f)} onText={(t) => set('narration', t)} />
                  </>
                )
              )}
              <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
                <Toggle checked={d.subtitles} onChange={(v) => set('subtitles', v)} label="Phụ đề cho lời đọc" />
                {subSizePick}
                {d.subtitles && <Toggle checked={d.subWord} onChange={(v) => set('subWord', v)} label="Nói tới đâu hiện tới đó (1 dòng ngắn)" />}
              </div>
            </>
          )}
          <div className="qt-moods">
            <span className="hint" style={{ margin: '0 6px 0 0' }}>
              <Music size={11} /> Mood nhạc
            </span>
            <button className={`qt-mood ${d.mood === 'auto' ? 'on' : ''}`} title="Claude đọc hook rồi chọn nhạc hợp không khí (drama, bóc phốt, giá sốc…)" onClick={() => set('mood', 'auto')}>
              Tự động
              <span>{hasClaude ? 'Claude chọn theo hook' : 'đoán theo hook'}</span>
            </button>
            {MOODS.map((m) => (
              <button key={m.id} className={`qt-mood ${d.mood === m.id ? 'on' : ''}`} title={m.hint} onClick={() => set('mood', m.id)}>
                {m.label}
                <span>{moodCount(m.id)}</span>
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
            {d.musicPath ? (
              <span className="path-chip" title={d.musicPath}>
                <Music size={12} /> {base(d.musicPath)}
                <button className="icon-btn" title="Bỏ — app tự chọn theo mood" onClick={() => set('musicPath', null)}>
                  <X size={11} />
                </button>
              </span>
            ) : (
              <span className="hint" style={{ margin: 0 }}>{musicHint}</span>
            )}
            <button
              className="btn sm ghost"
              disabled={!isDesktop}
              onClick={async () => {
                const f = await api.dialog.openFiles({ title: 'Chọn bài nhạc', filters: [{ name: 'Nhạc', extensions: MUSIC_EXTS }] })
                if (f[0]) set('musicPath', f[0])
              }}
            >
              Chọn bài cụ thể…
            </button>
          </div>
          {d.subtitles && d.form !== 'music' && (
            <div className="hint">
              {d.subSize === 'red'
                ? 'Chữ đỏ in hoa viền trắng như clip mẫu — đáy sát mép an toàn của TikTok / Reels / Shorts.'
                : d.subSize === 'small'
                  ? 'Phụ đề nhỏ gọn, không nằm giữa khung — đáy sát mép an toàn của TikTok / Reels / Shorts, chừa cột nút bên phải.'
                  : 'Phụ đề to in hoa (kiểu hóng biến 0.8).'}
              {d.subWord ? ' Mỗi lần một dòng ngắn, chữ hiện đúng lúc giọng đọc tới — không hiện cả cụm dài.' : d.subSize === 'small' ? ' Tối đa 2 dòng mỗi lần.' : ' Hiện từng cụm 2–4 chữ.'}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
            <span className="hint" style={{ margin: 0 }}>{d.form === 'speech' ? 'Chữ thêm trong thân' : 'Chữ trên màn hình'}</span>
            <Segmented<'off' | 'ai' | 'manual'>
              value={!d.textsOn ? 'off' : d.textsAi ? 'ai' : 'manual'}
              onChange={(v) => setD((x) => ({ ...x, textsOn: v !== 'off', textsAi: v === 'ai' }))}
              options={[
                { value: 'off', label: 'Tắt' },
                { value: 'ai', label: 'AI viết' },
                { value: 'manual', label: 'Tự ghi' },
              ]}
            />
            {d.textsOn && d.textsAi && <span className="hint" style={{ margin: 0 }}>{hasClaude ? 'Claude viết 3–8 dòng ngắn theo nội dung clip, rải đều trong thân.' : 'Cần kết nối Claude.'}</span>}
          </div>
          <div>
            {d.textsOn && !d.textsAi && (
              <>
                <textarea className="textarea" rows={4} style={{ marginTop: 6 }} value={d.texts} onChange={(e) => set('texts', e.target.value)} placeholder={'Mỗi dòng một câu, VD:\nGiá tăng 3 phiên liên tiếp\nNgười dân đổ xô đi mua\nChuyên gia khuyên thận trọng'} />
                <div className="hint">
                  {textList.length} dòng
                  {est.spread ? ` · vừa tối đa ${est.spread.maxLines} dòng trong ${Math.round(est.timing.body.end - est.timing.body.start)}s thân` : ''}
                  {misfit > 0 ? ` — thừa ${misfit} dòng: bớt chữ hoặc tăng thời lượng` : ''}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="step">
        <div className="step-num">4</div>
        <div>
          <h4>
            <NotebookPen size={13} /> Ghi chú khi dựng <span className="hint" style={{ margin: 0, fontWeight: 400 }}>— AI đọc và làm theo</span>
          </h4>
          <textarea
            className="textarea"
            rows={3}
            maxLength={1000}
            value={d.notes}
            onChange={(e) => set('notes', e.target.value)}
            aria-label="Ghi chú khi dựng"
            placeholder={'VD: Clip nhịp nhanh, bắt mắt. Khúc giữa thiếu cảnh xe cứu hoả, tìm và chèn giúp. Mở đầu bằng cảnh khói bốc cao.'}
          />
          <div className="chip-set" style={{ marginTop: 4 }}>
            {['Nhịp nhanh, bắt mắt', 'Nhịp chậm, cảm xúc', 'Ít hiệu ứng, sạch', 'Khúc giữa thiếu cảnh …, tìm và chèn'].map((t) => (
              <button key={t} className="chip-toggle" onClick={() => addNote(t)}>
                + {t}
              </button>
            ))}
          </div>
          <div className="hint">
            {hasClaude ? 'Claude đọc ghi chú: đổi nhịp cắt, độ mạnh hiệu ứng, cảnh mở đầu, viết chữ; ghi chú yêu cầu chèn cảnh thì tạo cảnh đó bằng AI rồi chèn đúng chỗ. Phần chưa làm được sẽ báo lại.' : 'Chưa kết nối Claude → app hiểu vài từ khoá (nhanh / chậm / bắt mắt / ít hiệu ứng / thiếu cảnh).'}{' '}
            {!notesAskForScenes(d.notes)
              ? 'Ghi chú không yêu cầu chèn cảnh → app KHÔNG tạo cảnh AI (không tốn phí tạo cảnh).'
              : aiSources.length
                ? `Ghi chú có yêu cầu chèn cảnh → tạo bằng: ${aiSources.join(', ')} — tốn phí theo tài khoản của bạn.`
                : 'Ghi chú có yêu cầu chèn cảnh nhưng chưa bật nguồn tạo cảnh AI → app chỉ báo lại.'}
            {!aiSources.length && notesAskForScenes(d.notes) && (
              <button className="btn sm ghost" style={{ marginLeft: 6 }} onClick={() => editor().openSettings('media')}>
                <Settings2 size={12} /> Bật Seedance / ảnh AI
              </button>
            )}
          </div>
          <WordingNotes value={d} onChange={(patch) => setD((x) => ({ ...x, ...patch }))} />
        </div>
      </div>

      <div className="step">
        <div className="step-num">5</div>
        <div>
          <h4>Kết</h4>
          <Toggle checked={d.ctaOn} onChange={(v) => set('ctaOn', v)} label="CTA — chữ chốt mạnh + SFX chốt hạ" />
          {d.ctaOn && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
              <input className="input" style={{ width: 240 }} maxLength={80} value={d.ctaText} onChange={(e) => set('ctaText', e.target.value)} placeholder={d.look === 'gossip' ? 'VD: SĂN NGAY TRÊN LIVE | 10H - 26.11' : 'VD: Theo dõi ngay'} />
              <Segmented<CtaSfx> value={d.ctaSfx} onChange={(v) => set('ctaSfx', v)} options={CTA_SFX} />
              <button className="btn sm ghost" disabled={!isDesktop} onClick={() => void playSfx()} title="Nghe thử SFX">
                {sfxStop ? <Square size={12} /> : <Play size={12} />}
              </button>
            </div>
          )}
          {brands.length > 0 && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
              <span className="hint" style={{ margin: 0 }}>Thương hiệu</span>
              <select className="select" value={d.brandId ?? ''} onChange={(e) => set('brandId', e.target.value || null)}>
                <option value="">Không (màu tin tức mặc định)</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      <div className="step">
        <div className="step-num">6</div>
        <div>
          <h4>Xuất</h4>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <Toggle checked={d.exportOn} onChange={(v) => set('exportOn', v)} label="Tự xuất MP4" />
            {d.exportOn && (
              <>
                <Segmented<Draft['quality']>
                  value={d.quality}
                  onChange={(v) => set('quality', v)}
                  options={[
                    { value: 'draft', label: 'Nháp' },
                    { value: 'standard', label: 'Chuẩn' },
                    { value: 'high', label: 'Cao' },
                  ]}
                />
                <span className="path-chip" title={d.outDir ?? 'Thư mục mặc định: Phim/NSV Edit (đổi trong Cài đặt)'}>
                  <FolderOpen size={12} /> {d.outDir ? base(d.outDir) : 'Phim / NSV Edit'}
                  {d.outDir && (
                    <button className="icon-btn" title="Về thư mục mặc định" onClick={() => set('outDir', null)}>
                      <X size={11} />
                    </button>
                  )}
                </span>
                <button
                  className="btn sm ghost"
                  disabled={!isDesktop}
                  onClick={async () => {
                    const f = await api.dialog.openFolder({ title: 'Thư mục xuất video' })
                    if (f) set('outDir', f)
                  }}
                >
                  Đổi…
                </button>
              </>
            )}
          </div>
          <div className="hint">{d.exportOn ? 'Xuất 2 video cùng lúc bằng phần cứng; dự án vẫn được lưu để mở lại chỉnh hoặc «Sửa bằng lời».' : 'Chỉ lưu dự án — mở từ bảng Job để chỉnh rồi xuất tay.'}</div>
          {d.exportOn && (
            <div style={{ marginTop: 10 }}>
              <Toggle checked={d.thumbOn} onChange={(v) => set('thumbOn', v)} label="Tạo thumbnail cho nền tảng (mỗi bản một ảnh _thumb.jpg, tít = tít hook)" />
              {d.thumbOn && (
                <div style={{ marginTop: 6 }}>
                  <ThumbNote value={d.thumbNote} onChange={(v) => set('thumbNote', v)} />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <EstimateBar timing={est.timing} spread={est.spread} form={d.form} />
    </Modal>
  )
}
