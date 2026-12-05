/**
 * MẪU NHANH ⚡ — chọn kiểu edit (Thời sự / Beauty / Hàng loạt), điền vài ô, app tự dựng + xuất MP4 hàng loạt.
 * Thời sự: Hook (giọng AI + khung tít) → Thân (giọng của mẫu — Claude chọn lời / chỉ nhạc / nhạc + giọng AI)
 * → CTA (chữ chốt + SFX). Nhạc: Claude chọn theo hook (mood «Tự động») hoặc theo mood người dùng chọn.
 */
import { AlertTriangle, FolderOpen, FolderPlus, Loader2, Music, Play, Square, X, Zap } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ASPECT_PRESETS } from '@shared/aspect'
import type { MusicLibInfo } from '@shared/ipc'
import { MOODS, type MusicMood } from '@shared/music-mood'
import type { AspectRatio } from '@shared/schema/project'
import type { PublicSettings, TtsProvider } from '@shared/schema/settings'
import { KICKER_SUGGESTIONS, TEMPLATE_KINDS, TemplateJobSchema, type CtaSfx, type MoodChoice, type NewsLook, type TemplateJobInput } from '@shared/templates/job'
import { spreadTexts } from '@shared/templates/spread'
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

const MUSIC_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus']
const DURATIONS = [15, 20, 30, 45, 60]
const COUNTS = [1, 2, 3, 5, 10]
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
  name: string
  count: number
  aspect: AspectRatio
  hookText: string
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
  exportOn: boolean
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
  voice: null,
  emotion: 'auto',
  look: 'gossip',
  kicker: 'auto',
  headline: '',
  cardSlot: 'lower',
  form: 'music',
  durationSec: 20,
  narration: '',
  captions: true,
  mood: 'auto',
  musicPath: null,
  textsOn: false,
  texts: '',
  ctaOn: true,
  ctaText: 'Theo dõi ngay',
  ctaSfx: 'cine-hit',
  subtitles: true,
  exportOn: true,
  quality: 'standard',
  outDir: null,
  brandId: null,
}

function loadDraft(): Draft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (raw) return { ...EMPTY, ...(JSON.parse(raw) as Partial<Draft>) }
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
  name: 'Tên',
}

export function buildJob(d: Draft): TemplateJobInput {
  return {
    name: d.name.trim() || 'Thời sự',
    origin: 'ui',
    sourceFolders: d.folders,
    count: d.count,
    aspect: d.aspect,
    ...(d.brandId ? { brandId: d.brandId } : {}),
    export: { on: d.exportOn, quality: d.quality, hardware: true, ...(d.outDir ? { dir: d.outDir } : {}) },
    template: {
      id: 'news',
      params: {
        hook: {
          text: d.hookText.trim(),
          emotion: d.emotion,
          ...(d.voice ? { voice: d.voice } : {}),
          card: { kicker: d.kicker.trim(), ...(d.headline.trim() ? { headline: d.headline.trim() } : {}), slot: d.cardSlot },
        },
        look: d.look,
        ...(d.form !== 'voice' ? { durationSec: d.durationSec } : {}),
        body: d.form === 'music' ? { form: 'music' } : d.form === 'speech' ? { form: 'speech', captions: d.captions } : { form: 'voice', narration: d.narration.trim() },
        mood: d.mood,
        ...(d.musicPath ? { musicPath: d.musicPath } : {}),
        texts: { on: d.textsOn, lines: d.textsOn ? lines(d.texts) : [] },
        cta: { on: d.ctaOn, sfx: d.ctaSfx, ...(d.ctaOn ? { text: d.ctaText.trim() } : {}) },
        subtitles: d.subtitles ? 'narration' : 'off',
      },
    },
  }
}

/** lỗi kiểm tra form → câu tiếng Việt dễ hiểu */
const ISSUE: Record<string, string> = {
  sourceFolders: 'chọn ít nhất một thư mục',
  'template.params.hook.text': 'nhập câu mở đầu',
  'template.params.body.narration': 'nhập lời đọc tiếp sau hook',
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
  const [scan, setScan] = useState<Record<string, { video: number; image: number; sec: number } | 'busy' | string>>({})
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
        (r) => setScan((s) => ({ ...s, [f]: { video: r.totals.video, image: r.totals.image, sec: r.totals.durationSec } })),
        (e) => setScan((s) => ({ ...s, [f]: cleanError(e) })),
      )
    }
  }, [d.folders, scan])

  // ước lượng trực tiếp (cùng hàm thuần dùng khi dựng)
  const est = useMemo(() => {
    const rate = d.voice?.type === 'system' ? 4.2 * d.voice.rate : 4.2
    const hookVoiceSec = Math.max(0.8, estimateSpeechSec(d.hookText || 'Tin nóng hôm nay', rate))
    const cta = { on: d.ctaOn, text: d.ctaText }
    const timing = sectionTiming({
      hookVoiceSec,
      body:
        d.form === 'music'
          ? { form: 'music', durationSec: d.durationSec }
          : d.form === 'speech'
            ? { form: 'speech', speechSec: speechTarget(d.durationSec, hookVoiceSec, cta) }
            : { form: 'voice', narrationSec: Math.max(1, estimateSpeechSec(d.narration || 'lời đọc', rate)) },
      cta,
    })
    const tl = lines(d.texts)
    const spread = d.textsOn && tl.length ? spreadTexts(tl, timing.body.start, timing.body.end) : null
    return { timing, spread }
  }, [d.hookText, d.voice, d.form, d.durationSec, d.narration, d.ctaOn, d.ctaText, d.textsOn, d.texts])
  const speechNoWhisper = d.form === 'speech' && !hasWhisper

  const job = useMemo(() => buildJob(d), [d])
  const problems = useMemo(() => {
    const out: string[] = []
    const r = TemplateJobSchema.safeParse(job)
    if (!r.success)
      for (const i of r.error.issues.slice(0, 6)) {
        const path = i.path.map(String).join('.')
        out.push(`${FIELD[path] ?? path}: ${ISSUE[path] ?? issueText(i)}`)
      }
    if (est.timing.error) out.push(est.timing.error)
    if (est.spread?.error) out.push(est.spread.error)
    if (speechNoWhisper) out.push('Thân «Giọng của mẫu» cần nhận lời nói (whisper.cpp) — bấm «Tự cài nhận lời nói» ở mục Thân.')
    return out
  }, [job, est, speechNoWhisper])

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
      const s = await api.jobs.submit(job)
      useJobs.getState().upsert(s)
      useJobs.getState().setOpen(true)
      editor().notify(`Đã xếp hàng ${s.job.count} video «${s.job.name}» — xem tiến độ ở nút Job trên thanh trên.`, 'success')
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
  const kickerCustom = d.kicker !== 'auto' && d.kicker !== '' && !(KICKER_SUGGESTIONS as readonly string[]).includes(d.kicker)

  return (
    <Modal
      title="Dựng video bằng AI"
      icon={<Zap size={16} color="var(--accent)" />}
      onClose={onClose}
      width={860}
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
            {sending ? <Loader2 size={14} className="spin" /> : <Zap size={14} />} Dựng {d.count} video{d.exportOn ? ' + xuất MP4' : ''}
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
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
            <span className="hint" style={{ margin: 0 }}>Số video</span>
            <Segmented<string> value={String(d.count)} onChange={(v) => set('count', Number(v))} options={COUNTS.map((n) => ({ value: String(n), label: String(n) }))} />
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
          </div>
          <div className="hint">
            {d.look === 'gossip'
              ? 'Hóng biến: khung tít nhãn đỏ + hộp trắng chữ đỏ ở hook, chữ tóm ý 2 dòng (trắng / đỏ) ở trên, phụ đề hiện từng cụm chữ to in hoa.'
              : 'Bản tin: tít chạy theo từng chữ ở hook, chữ dạng thanh tên ở dưới, phụ đề theo style đã chọn.'}
          </div>
          {d.count > 1 && <div className="hint">Mỗi bản mở đầu bằng cảnh khác, thứ tự cảnh và bài nhạc khác nhau — đăng nhiều kênh không bị trùng.</div>}
        </div>
      </div>

      <div className="step">
        <div className="step-num">2</div>
        <div>
          <h4>Hook — giọng AI đọc</h4>
          <textarea className="textarea" rows={2} style={{ minHeight: 48 }} value={d.hookText} onChange={(e) => set('hookText', e.target.value)} placeholder="VD: Phạm Thoại đứng hình khi cả kho hàng ướt sũng — quyết định xả hàng như cho không!" />
          {d.look === 'gossip' && (
            <div className="qt-card">
              <div className="chip-set">
                <span className="hint" style={{ margin: '0 6px 0 0' }}>Nhãn</span>
                <button className={`chip-toggle ${d.kicker === 'auto' ? 'on' : ''}`} onClick={() => set('kicker', 'auto')} title={hasClaude ? 'Claude chọn nhãn hợp nội dung' : 'Chưa kết nối Claude → dùng «CHẤN ĐỘNG»'}>
                  Claude chọn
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
                />
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
                <input
                  className="input"
                  style={{ flex: 1 }}
                  maxLength={200}
                  value={d.headline}
                  onChange={(e) => set('headline', e.target.value)}
                  placeholder={hasClaude ? 'Tít trong khung — để trống: Claude viết từ lời hook (và lời nói trong clip)' : 'Tít trong khung — để trống: dùng chính lời hook'}
                />
                <Segmented<Draft['cardSlot']>
                  value={d.cardSlot}
                  onChange={(v) => set('cardSlot', v)}
                  options={[
                    { value: 'lower', label: 'Dưới' },
                    { value: 'top', label: 'Trên' },
                  ]}
                />
              </div>
            </div>
          )}
          <VoicePicker value={d.voice} onChange={(v) => set('voice', v)} options={voiceOptions} sample={d.hookText} emotion={d.emotion} settingsLink />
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
                </div>
              )}
            </div>
          ) : (
            <>
              <textarea className="textarea" rows={3} style={{ marginTop: 8 }} value={d.narration} onChange={(e) => set('narration', e.target.value)} placeholder="Lời đọc tiếp sau hook (cùng giọng) — độ dài video theo độ dài lời." />
              <Toggle checked={d.subtitles} onChange={(v) => set('subtitles', v)} label="Phụ đề cho lời đọc" />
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
          <div style={{ marginTop: 8 }}>
            <Toggle checked={d.textsOn} onChange={(v) => set('textsOn', v)} label={d.form === 'speech' ? 'Chữ thêm của bạn (ngoài chữ tóm ý, rải đều trong thân)' : 'Chữ trên màn hình (rải đều tới gần cuối, mỗi dòng một lần)'} />
            {d.textsOn && (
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
        <div className="step-num">5</div>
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
        </div>
      </div>

      <EstimateBar timing={est.timing} spread={est.spread} form={d.form} />
    </Modal>
  )
}
