/**
 * «EDIT THEO MẪU» — 3 bước:
 *  1. Nhập: kéo thả 1–5 clip mẫu (☑ «clip của tôi» → được dùng âm thanh gốc) và/hoặc gõ câu lệnh mô tả kiểu edit.
 *  2. Đang học: tiến độ từng bước (đọc clip → nhịp cắt → màu → nhạc → Claude xem → ghép), huỷ được.
 *  3. Mẫu đã học: xem lại chữ (phông, màu, hiệu ứng), nhịp + chuyển cảnh, nhạc, SFX, màu, tài nguyên cần tải
 *     → đặt tên → «Lưu mẫu» hoặc «Dựng theo mẫu» (mở hộp dựng AI, chọn sẵn mẫu).
 */
import { AlertTriangle, ArrowLeft, Check, Download, Film, FolderOpen, Link2, Loader2, Music2, Palette, Play, Sparkles, Square, Trash2, Type, Upload, Volume2, Wand2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { mediaUrl, type AutoEditRequest, type ProgressEvent, type SampleAssetProgress, type SampleLinkProgress, type SampleProgress, type SampleResult } from '@shared/ipc'
import { COLOR_LOOKS } from '@shared/color'
import { moodLabel, type MusicMood } from '@shared/music-mood'
import type { AspectRatio, TextStyle } from '@shared/schema/project'
import type { PublicSettings } from '@shared/schema/settings'
import { SFX_TRIGGER_LABEL, type AssetNeed, type SampleProfile, type SampleText } from '@shared/schema/sample'
import type { EditingStyle } from '@shared/schema/style'
import { TRANSITION_CATALOG } from '@shared/timeline/transitions'
import { api, cleanError, isDesktop } from '../../api'
import { editor, useEditor } from '../../store/editor'
import { registerGoogleFonts } from '../../store/library'
import { AI_MODAL, AI_TITLE, AI_WIDTH, AiTabs } from '../ai/AiTabs'
import { Modal, Segmented, Select, Toggle } from '../ui'
import { hydrateStickers } from '../../lib/stickerInsert'
import { aiFootageSources } from '../../lib/ai-sources'
import { PerVideoScripts, type PerVideoRow } from '../templates/PerVideoScripts'

const VIDEO_EXTS = ['mp4', 'mov', 'm4v', 'mkv', 'webm']
const MAX_CLIPS = 5
const EXAMPLES = [
  'Review sản phẩm nhịp nhanh kiểu TikTok: phụ đề vàng viền đen 2–3 chữ mỗi lần, whoosh mỗi lần chuyển cảnh, nhạc điện tử sôi động',
  'Vlog nhẹ nhàng: chuyển cảnh hoà tan chậm, chữ trắng mảnh, màu ấm, nhạc acoustic',
  'Tin nhanh kiểu thời sự: tít hộp đỏ, chữ in hoa đậm, ding khi hiện giá, nhạc kịch tính',
]
const STEPS: { id: SampleProgress['step']; label: string }[] = [
  { id: 'probe', label: 'Đọc clip mẫu' },
  { id: 'cuts', label: 'Đo nhịp cắt & chuyển cảnh' },
  { id: 'color', label: 'Đo tông màu' },
  { id: 'audio', label: 'Nghe nhạc & lời nói' },
  { id: 'claude', label: 'Claude xem phông, chữ, hiệu ứng' },
  { id: 'build', label: 'Ghép thành mẫu' },
]
const ROLE: Record<SampleText['role'], string> = { subtitle: 'Phụ đề', title: 'Tít', caption: 'Chú thích' }
const ANIM: Record<string, string> = { none: 'không', fade: 'mờ dần', 'slide-up': 'trượt lên', 'slide-down': 'trượt xuống', pop: 'bật nảy', typewriter: 'đánh máy' }
const FONT_SRC: Record<SampleText['font']['source'], { text: string; cls: string }> = {
  bundled: { text: 'Có sẵn', cls: 'ok' },
  google: { text: 'Tải miễn phí', cls: 'accent' },
  user: { text: 'Phông của bạn', cls: 'ok' },
  missing: { text: 'Phông trả phí → dùng gần nhất', cls: 'warn' },
}
const transLabel = (t: string): string => (t === 'none' ? 'Cắt thẳng' : (TRANSITION_CATALOG.find((x) => x.type === t)?.label ?? t))
const num = (v: number, d = 1): string => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')
const base = (p: string): string => p.split(/[\\/]/).pop() ?? p
const newRunId = (): string => `sample_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`

interface InFile {
  path: string
  own: boolean
  /** tải từ link TikTok / YouTube */
  link?: string
  title?: string
}

export function SampleStudio() {
  const preset = useEditor((s) => s.sampleFiles)
  const styles = useEditor((s) => s.styles)
  const active = useEditor((s) => s.activeStyleId)
  const [phase, setPhase] = useState<'input' | 'run' | 'review' | 'topic' | 'build'>('input')
  /** mẫu (kiểu edit đã lưu) dùng cho bước «Yêu cầu» */
  const [topicStyle, setTopicStyle] = useState<EditingStyle | null>(null)
  const [req, setReq] = useState<TopicDraft>(loadTopicDraft)
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [buildLog, setBuildLog] = useState<ProgressEvent[]>([])
  const [buildErr, setBuildErr] = useState<string | null>(null)
  /** video đang dựng trong lượt nhiều video */
  const [buildIdx, setBuildIdx] = useState(0)
  const buildRun = useRef<string | null>(null)
  const [files, setFiles] = useState<InFile[]>(() => preset.slice(0, MAX_CLIPS).map((path) => ({ path, own: false })))
  const [prompt, setPrompt] = useState('')
  const [baseId, setBaseId] = useState<string>(active ?? styles[0]?.id ?? '')
  const [hasClaude, setHasClaude] = useState<boolean | null>(null)
  const [prog, setProg] = useState<SampleProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<SampleResult | null>(null)
  const [draft, setDraft] = useState<EditingStyle | null>(null)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const runId = useRef<string | null>(null)

  useEffect(() => {
    // bản xem thử trên trình duyệt: Claude giả lập
    void api.settings.get().then((s) => {
      setHasClaude(s.secrets.anthropic || !isDesktop)
      setSettings(s)
    })
  }, [])
  useEffect(
    () =>
      api.ai.onProgress((e) => {
        if (e.runId !== buildRun.current || !e.message) return
        setBuildLog((l) => [...l, e].slice(-60))
      }),
    [],
  )
  useEffect(() => {
    try {
      localStorage.setItem(TOPIC_KEY, JSON.stringify({ ...req, topic: '', details: '', rows: [] }))
    } catch {
      /* bỏ qua */
    }
  }, [req])
  useEffect(() => api.ai.onSampleProgress((p) => p.runId === runId.current && setProg(p)), [])
  // clip tải từ link (không phải clip của bạn) → xoá khi đóng màn này
  const filesRef = useRef(files)
  filesRef.current = files
  useEffect(
    () => () => {
      const drop = filesRef.current.filter((f) => f.link && !f.own).map((f) => f.path)
      if (drop.length) void api.ai.discardSampleLinks(drop)
    },
    [],
  )
  const close = (): void => {
    if (runId.current) void api.ai.cancelSample(runId.current)
    if (buildRun.current) void api.ai.cancel(buildRun.current)
    editor().set('dialog', null)
  }
  /** sang bước «Yêu cầu» với một mẫu đã lưu */
  const toTopic = (st: EditingStyle): void => {
    setTopicStyle(st)
    setReq((r) => ({ ...r, ar: st.format.preferredAspect ?? r.ar, voice: sampleHasVoice(st.sample) }))
    setBuildErr(null)
    setPhase('topic')
  }
  const build = async (): Promise<void> => {
    if (!topicStyle || !req.topic.trim()) return
    // (0.9.2) nhiều video: mỗi video một lượt dựng (hook / nội dung riêng, trống = AI viết góc khác), lần lượt
    const n = Math.max(1, req.count)
    setBuildLog([])
    setBuildErr(null)
    setPhase('build')
    const done: Awaited<ReturnType<typeof api.ai.autoEdit>>[] = []
    const fails: string[] = []
    let stopped = false
    for (let i = 0; i < n && !stopped; i++) {
      const row: PerVideoRow | null = n > 1 ? (req.rows[i] ?? { hook: '', narration: '' }) : null
      const hook = row?.hook.trim() ?? ''
      const script = row?.narration.trim() ?? ''
      const id = newRunId()
      buildRun.current = id
      setBuildIdx(i)
      if (n > 1) setBuildLog((l) => [...l, { runId: id, stage: 'ingest', progress: 0, level: 'info', message: `── Video ${i + 1}/${n}${hook ? ` · hook: ${hook.slice(0, 70)}` : ' · AI viết hook'} ──` } as ProgressEvent])
      const body: AutoEditRequest = {
        runId: id,
        projectName: n > 1 ? `${req.topic.trim().slice(0, 50)} — video ${i + 1}` : req.topic.trim().slice(0, 60),
        mediaFolders: req.folder ? [req.folder] : [],
        mediaFiles: [],
        voicePaths: [],
        voiceMode: req.voice ? 'tts' : 'estimate',
        styleId: topicStyle.id,
        aspectRatio: req.ar,
        generateFootage: true,
        useLlm: true,
        useVision: true,
        smartSegments: true,
        sampleTopic: {
          topic: req.topic.trim(),
          ...(req.details.trim() ? { details: req.details.trim() } : {}),
          ...(req.durationSec ? { durationSec: req.durationSec } : {}),
          voice: req.voice,
          ...(hook ? { hook } : {}),
          ...(script ? { script } : {}),
          ...(n > 1 ? { variant: { index: i, total: n } } : {}),
        },
      }
      try {
        const r = await api.ai.autoEdit(body)
        if (buildRun.current !== id) stopped = true
        else done.push(r)
      } catch (e) {
        const msg = cleanError(e)
        if (buildRun.current !== id || /huỷ/i.test(msg)) stopped = true
        else fails.push(n > 1 ? `Video ${i + 1}: ${msg}` : msg)
      }
    }
    buildRun.current = null
    if (!done.length) {
      setBuildErr(fails.length ? fails.join('\n') : null)
      setPhase('topic')
      return
    }
    const first = done[0]
    await hydrateStickers(first.project, first.file || null).catch(() => 0)
    editor().load(first.project, first.file || null)
    editor().set('activeStyleId', topicStyle.id)
    editor().set('dialog', null)
    const mau = topicStyle.name.replace(/^Mẫu: /, '')
    const warns = done.reduce((a, r) => a + r.warnings.length, 0)
    editor().notify(
      n > 1
        ? `Đã dựng ${done.length}/${n} video theo mẫu «${mau}» · chủ đề «${req.topic.trim()}». Đang mở video 1 — các video còn lại ở Trang chủ → Gần đây.${fails.length ? ` Lỗi: ${fails.join(' · ').slice(0, 220)}` : ''}${warns ? ` · ${warns} lưu ý (xem Chi tiết dự án)` : ''}`
        : `Đã dựng theo mẫu «${mau}» · chủ đề «${req.topic.trim()}»${warns ? ` · ${warns} lưu ý (xem Chi tiết dự án)` : ''}. Sửa tiếp trên timeline nhé!`,
      fails.length ? 'error' : 'success',
    )
  }
  const cancelBuild = (): void => {
    if (buildRun.current) void api.ai.cancel(buildRun.current)
    buildRun.current = null
    setPhase('topic')
  }

  const addPaths = (paths: string[]): void => {
    const ok = paths.filter((p) => VIDEO_EXTS.includes(p.split('.').pop()?.toLowerCase() ?? ''))
    if (!ok.length) return editor().notify('Hãy thả file video (mp4, mov, mkv, webm…)', 'error')
    setFiles((cur) => {
      const next = [...cur, ...ok.filter((p) => !cur.some((c) => c.path === p)).map((path) => ({ path, own: false }))]
      if (next.length > MAX_CLIPS) editor().notify(`Tối đa ${MAX_CLIPS} clip mẫu một lần — đã giữ ${MAX_CLIPS} clip đầu.`, 'info')
      return next.slice(0, MAX_CLIPS)
    })
  }
  const pick = async (): Promise<void> => addPaths(await api.dialog.openFiles({ title: 'Chọn clip mẫu (1–5 video)', filters: [{ name: 'Video', extensions: VIDEO_EXTS }], multi: true }))
  const addLink = (f: InFile): void =>
    setFiles((cur) => {
      if (cur.some((c) => c.path === f.path)) return cur
      if (cur.length >= MAX_CLIPS) {
        editor().notify(`Tối đa ${MAX_CLIPS} clip mẫu một lần.`, 'info')
        void api.ai.discardSampleLinks([f.path])
        return cur
      }
      return [...cur, f]
    })

  const start = async (): Promise<void> => {
    const id = newRunId()
    runId.current = id
    setError(null)
    setProg(null)
    setPhase('run')
    try {
      const r = await api.ai.analyzeSample({ runId: id, files, prompt: prompt.trim() || undefined, baseStyleId: baseId || undefined })
      if (runId.current !== id) return
      setResult(r)
      setDraft(structuredClone(r.style))
      setName(r.style.name.replace(/^Mẫu: /, ''))
      setPhase('review')
    } catch (e) {
      if (runId.current !== id) return
      const msg = cleanError(e)
      setError(/huỷ/i.test(msg) ? null : msg)
      setPhase('input')
    } finally {
      if (runId.current === id) runId.current = null
    }
  }
  const cancel = (): void => {
    if (runId.current) void api.ai.cancelSample(runId.current)
    runId.current = null
    setPhase('input')
  }

  const save = async (thenBuild: boolean): Promise<void> => {
    if (!draft) return
    setSaving(true)
    try {
      const saved = await api.styles.save({ ...draft, name: `Mẫu: ${name.trim() || 'mới'}`.slice(0, 60), updatedAt: new Date().toISOString() })
      editor().set('styles', [...editor().styles.filter((s) => s.id !== saved.id), saved])
      editor().set('activeStyleId', saved.id)
      editor().notify(`Đã lưu mẫu «${saved.name}» và chọn cho lần dựng AI tiếp theo.`, 'success')
      if (thenBuild) toTopic(saved)
      else editor().set('dialog', null)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setSaving(false)
    }
  }

  const canStart = (files.length > 0 || prompt.trim().length > 0) && (files.length > 0 || hasClaude !== false) && isDesktopOrDemo()
  const estUsd = hasClaude ? (files.length ? 0.35 * files.length : 0.08) : 0

  const footer =
    phase === 'input' ? (
      <>
        <span className="hint" style={{ marginRight: 'auto' }}>
          {hasClaude ? `Ước tính ~${num(estUsd, 2)} USD phí Claude` : 'Chưa kết nối Claude — chỉ học nhịp, chuyển cảnh, màu, nhạc'}
        </span>
        <button className="btn ghost" onClick={close}>
          Đóng
        </button>
        <button className="btn primary" disabled={!canStart} onClick={() => void start()}>
          <Sparkles size={14} /> Học mẫu
        </button>
      </>
    ) : phase === 'run' ? (
      <button className="btn" onClick={cancel}>
        <X size={14} /> Huỷ
      </button>
    ) : phase === 'review' ? (
      <>
        <button className="btn ghost" style={{ marginRight: 'auto' }} onClick={() => setPhase('input')}>
          Học lại
        </button>
        <button className="btn" disabled={saving} onClick={() => void save(false)}>
          <Check size={14} /> Lưu mẫu
        </button>
        <button className="btn primary" disabled={saving} onClick={() => void save(true)}>
          Tiếp: nhập yêu cầu →
        </button>
      </>
    ) : phase === 'topic' ? (
      <>
        <button className="btn ghost" style={{ marginRight: 'auto' }} onClick={() => (result && draft ? setPhase('review') : setPhase('input'))}>
          <ArrowLeft size={14} /> {result && draft ? 'Mẫu đã học' : 'Chọn mẫu khác'}
        </button>
        <button className="btn ghost" onClick={close}>
          Đóng
        </button>
        <button className="btn primary" disabled={!req.topic.trim() || hasClaude === false} onClick={() => void build()}>
          <Wand2 size={14} /> {req.count > 1 ? `Dựng ${req.count} video theo mẫu` : 'Dựng theo mẫu'}
        </button>
      </>
    ) : (
      <button className="btn" onClick={cancelBuild}>
        <X size={14} /> Huỷ
      </button>
    )

  return (
    <Modal title={AI_TITLE} icon={<Sparkles size={16} color="var(--accent)" />} onClose={close} width={AI_WIDTH} className={AI_MODAL} footer={footer}>
      <AiTabs locked={phase === 'run' || phase === 'build'} />
      {phase === 'input' && (
        <LearnedPicker styles={styles} onPick={toTopic} />
      )}
      {phase === 'input' && (
        <InputStep
          files={files}
          setFiles={setFiles}
          addPaths={addPaths}
          addLink={addLink}
          pick={pick}
          prompt={prompt}
          setPrompt={setPrompt}
          styles={styles}
          baseId={baseId}
          setBaseId={setBaseId}
          hasClaude={hasClaude}
          error={error}
        />
      )}
      {phase === 'run' && <RunStep prog={prog} clips={files.length} hasClaude={Boolean(hasClaude)} />}
      {phase === 'review' && result && draft && <ReviewStep result={result} draft={draft} setDraft={setDraft} name={name} setName={setName} />}
      {phase === 'topic' && topicStyle && <TopicStep style={topicStyle} req={req} setReq={setReq} settings={settings} hasClaude={hasClaude} error={buildErr} />}
      {phase === 'build' && topicStyle && <BuildStep style={topicStyle} topic={req.count > 1 ? `${req.topic.trim()} · video ${buildIdx + 1}/${req.count}` : req.topic} log={buildLog} />}
    </Modal>
  )
}

// ───────────────────────── Bước 4: yêu cầu (chủ đề) ─────────────────────────

const TOPIC_KEY = 'nsv.sample.topic'
interface TopicDraft {
  topic: string
  details: string
  folder: string | null
  /** 0 = dài như mẫu */
  durationSec: number
  ar: AspectRatio
  voice: boolean
  /** (0.9.2) số video cùng chủ đề + hook / nội dung từng video (trống = AI viết) */
  count: number
  rows: PerVideoRow[]
}
const TOPIC_COUNTS = [1, 2, 3, 5]
function loadTopicDraft(): TopicDraft {
  const d: TopicDraft = { topic: '', details: '', folder: null, durationSec: 0, ar: '9:16', voice: false, count: 1, rows: [] }
  try {
    const raw = JSON.parse(localStorage.getItem(TOPIC_KEY) ?? 'null') as Partial<TopicDraft> | null
    return raw ? { ...d, ...raw, topic: '', details: '', rows: [] } : d
  } catch {
    return d
  }
}
/** mẫu có lời đọc (đo được lời nói / nhạc thấp hơn giọng) */
const sampleHasVoice = (s: SampleProfile | undefined): boolean => Boolean(s && ((s.speechRatio ?? 0) >= 0.3 || (s.speechRatio == null && s.music?.underVoiceDb != null)))
const TOPIC_EXAMPLES = ['Giá vàng hôm nay', 'Tình hình chiến sự', 'Làm bánh bông lan', 'Daily đi chợ cuối tuần']
const DURATIONS: { value: string; label: string }[] = [
  { value: '0', label: 'Như mẫu' },
  { value: '15', label: '15s' },
  { value: '30', label: '30s' },
  { value: '45', label: '45s' },
  { value: '60', label: '60s' },
]

/** Mẫu đã học trước đây → nhập yêu cầu luôn, không cần học lại */
function LearnedPicker({ styles, onPick }: { styles: EditingStyle[]; onPick: (s: EditingStyle) => void }) {
  const learned = styles.filter((s) => s.sample)
  const [id, setId] = useState(learned[0]?.id ?? '')
  if (!learned.length) return null
  const cur = learned.find((s) => s.id === id) ?? learned[0]
  return (
    <div className="sample-learned">
      <span className="hint" style={{ margin: 0 }}>
        Dùng mẫu đã học
      </span>
      <Select value={cur.id} onChange={setId} options={learned.map((s) => ({ value: s.id, label: s.name.replace(/^Mẫu: /, '') }))} />
      <button className="btn sm" onClick={() => onPick(cur)}>
        Nhập yêu cầu →
      </button>
    </div>
  )
}

function TopicStep(p: { style: EditingStyle; req: TopicDraft; setReq: (f: (r: TopicDraft) => TopicDraft) => void; settings: PublicSettings | null; hasClaude: boolean | null; error: string | null }) {
  const s = p.style.sample
  const set = <K extends keyof TopicDraft>(k: K, v: TopicDraft[K]): void => p.setReq((r) => ({ ...r, [k]: v }))
  const ai = aiFootageSources(p.settings)
  const slots = s?.texts ?? []
  const pickFolder = async (): Promise<void> => {
    const f = await api.dialog.openFolder({ title: 'Chọn thư mục footage cho chủ đề này' })
    if (f) set('folder', f)
  }
  return (
    <div className="sample-topic">
      <div className="sample-topic-head">
        <Wand2 size={15} color="var(--accent)" />
        <div style={{ minWidth: 0 }}>
          <b>Dựng y chang «{p.style.name.replace(/^Mẫu: /, '')}» — chỉ đổi chủ đề</b>
          <div className="hint" style={{ margin: 0 }}>
            Giữ nguyên: {[slots.length ? `${slots.length} ô chữ (box, vị trí, hiệu ứng)` : null, s?.music?.present ? 'nhạc nền' : null, s?.sfx?.rules.length ? `${s.sfx.rules.length} luật SFX` : null, 'nhịp cắt', s?.transitions.length ? 'chuyển cảnh' : null, s?.color.stats ? 'tông màu' : null]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
      </div>
      {slots.length > 0 && !slots.some((t) => t.layout) && (
        <div className="callout warn" style={{ margin: 0 }}>
          Mẫu này học bằng bản cũ (0.8) nên chưa có vị trí, viền, bóng và nhãn của box chữ — video vẫn dựng được nhưng chữ đặt theo kiểu mặc định. Muốn chép y chang box: «Chọn mẫu khác» → học lại clip mẫu (tốn một lượt Claude).
        </div>
      )}

      <label className="field">
        <span>Chủ đề *</span>
        <input className="input" autoFocus value={p.req.topic} maxLength={200} placeholder="vd: Giá vàng hôm nay tăng mạnh" onChange={(e) => set('topic', e.target.value)} />
      </label>
      <div className="chip-set">
        {TOPIC_EXAMPLES.map((t) => (
          <button key={t} className="chip-toggle" onClick={() => set('topic', t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="hint">Chủ đề là «chìa khoá»: Claude viết chữ / lời đúng khuôn mẫu theo chủ đề và chỉ chọn cảnh đúng chủ đề.</div>

      <label className="field">
        <span>Chi tiết thêm</span>
        <textarea
          className="input"
          rows={3}
          maxLength={1500}
          value={p.req.details}
          placeholder="Không bắt buộc — số liệu, tên riêng, ý chính, câu kêu gọi… (vd: vàng SJC 152,5 triệu/lượng, tăng 1,2 triệu so với hôm qua)"
          onChange={(e) => set('details', e.target.value)}
        />
      </label>
      <div className="hint">Không có số liệu thật thì app không bịa: để chỗ «[…]» trên timeline và nhắc bạn điền.</div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="hint" style={{ margin: 0 }}>Số video</span>
        <Segmented<string>
          value={String(p.req.count)}
          onChange={(v) => set('count', Number(v))}
          options={[...new Set([...TOPIC_COUNTS, p.req.count])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: String(n) }))}
        />
        <span className="hint" style={{ margin: 0 }}>{p.req.count > 1 ? 'Cùng chủ đề và kiểu mẫu, mỗi video một hook / nội dung — dựng lần lượt, mỗi video một dự án.' : 'Nhiều video: mỗi video một hook (gõ, dán hoặc nhập file kịch bản).'}</span>
      </div>
      {p.req.count > 1 && (
        <PerVideoScripts
          count={p.req.count}
          rows={p.req.rows}
          onRows={(r) => set('rows', r)}
          onCount={(n) => set('count', Math.max(2, n))}
          maxCount={10}
          hookLabel="Hook"
          hookPlaceholder="Hook video 1 — trống = AI viết (mỗi video một góc khác)"
          hookOptional
          narration="optional"
          narrationLabel={p.req.voice ? 'Nội dung / lời đọc' : 'Nội dung'}
        />
      )}

      <div className="sample-topic-grid">
        <div className="field">
          <span>Thư mục footage</span>
          <div className="sample-topic-folder">
            <button className="btn sm" onClick={() => void pickFolder()}>
              <FolderOpen size={13} /> {p.req.folder ? 'Đổi' : 'Chọn thư mục'}
            </button>
            {p.req.folder ? (
              <>
                <span className="sample-topic-path" title={p.req.folder}>
                  {base(p.req.folder)}
                </span>
                <button className="btn sm ghost" title="Bỏ thư mục" onClick={() => set('folder', null)}>
                  <X size={12} />
                </button>
              </>
            ) : (
              <span className="hint" style={{ margin: 0 }}>
                không chọn = tạo toàn bộ bằng AI
              </span>
            )}
          </div>
        </div>
        <div className="field">
          <span>Độ dài</span>
          <Segmented<string> value={String(p.req.durationSec)} onChange={(v) => set('durationSec', Number(v))} options={DURATIONS} />
        </div>
        <div className="field">
          <span>Tỉ lệ</span>
          <Segmented<AspectRatio>
            value={p.req.ar}
            onChange={(v) => set('ar', v)}
            options={[
              { value: '9:16', label: 'Dọc 9:16' },
              { value: '16:9', label: 'Ngang 16:9' },
            ]}
          />
        </div>
        <div className="field">
          <span>Giọng đọc</span>
          <Toggle checked={p.req.voice} onChange={(v) => set('voice', v)} label={p.req.voice ? 'AI đọc lời (giọng trong Cài đặt AI)' : 'Không lời — chỉ nhạc + chữ'} />
        </div>
      </div>

      <div className="hint">
        {ai.length ? `Cảnh thiếu (thư mục không có cảnh đúng chủ đề) tạo bằng: ${ai.join(', ')} — tốn phí theo tài khoản của bạn; chạm giới hạn thì dùng lại cảnh AI đã tạo.` : 'Chưa bật nguồn tạo cảnh AI — cảnh thiếu sẽ dùng lại hình có sẵn.'}
        {!ai.length && (
          <button className="btn sm ghost" style={{ marginLeft: 6 }} onClick={() => editor().openSettings('media')}>
            Bật Seedance / ảnh AI
          </button>
        )}
      </div>
      {p.hasClaude === false && (
        <div className="sample-warn">
          <AlertTriangle size={13} /> Cần kết nối Claude để viết nội dung theo chủ đề (Cài đặt → Kết nối Claude).
        </div>
      )}
      {p.error && <div className="callout warn">{p.error}</div>}
    </div>
  )
}

function BuildStep({ style, topic, log }: { style: EditingStyle; topic: string; log: ProgressEvent[] }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.scrollTo(0, ref.current.scrollHeight)
  }, [log])
  return (
    <div className="sample-topic">
      <div className="sample-topic-head">
        <Loader2 size={15} className="spin" color="var(--accent)" />
        <div>
          <b>Đang dựng «{topic.trim()}» theo mẫu «{style.name.replace(/^Mẫu: /, '')}»…</b>
          <div className="hint" style={{ margin: 0 }}>
            Claude viết nội dung → chọn cảnh đúng chủ đề → tạo cảnh thiếu bằng AI → chép y chang chữ, nhạc, SFX, màu.
          </div>
        </div>
      </div>
      <div className="sample-build-log" ref={ref}>
        {log.map((e, i) => (
          <div key={i} className={e.level === 'warn' ? 'warn' : e.level === 'error' ? 'err' : undefined}>
            {e.message}
          </div>
        ))}
      </div>
    </div>
  )
}

const isDesktopOrDemo = (): boolean => isDesktop || new URLSearchParams(location.search).has('demo')

// ───────────────────────── Bước 1: nhập ─────────────────────────

function InputStep(p: {
  files: InFile[]
  setFiles: (f: InFile[] | ((c: InFile[]) => InFile[])) => void
  addPaths: (p: string[]) => void
  addLink: (f: InFile) => void
  pick: () => Promise<void>
  prompt: string
  setPrompt: (v: string) => void
  styles: EditingStyle[]
  baseId: string
  setBaseId: (v: string) => void
  hasClaude: boolean | null
  error: string | null
}) {
  const [over, setOver] = useState(false)
  return (
    <div className="sample-input">
      {p.error && <div className="callout warn">{p.error}</div>}
      <div
        className={`copy-drop sample-drop ${over ? 'over' : ''}`}
        onClick={() => void p.pick()}
        onDragOver={(e) => {
          if (![...e.dataTransfer.types].includes('Files')) return
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          p.addPaths([...e.dataTransfer.files].map((f) => api.media.pathForFile(f)).filter(Boolean))
        }}
      >
        <Upload size={22} color="var(--accent)" />
        <div>
          <b>Kéo thả 1–5 clip mẫu vào đây</b>
          <div className="hint">hoặc bấm để chọn — app học y chang: nhịp cắt, chuyển cảnh, phông &amp; kiểu chữ, hiệu ứng chữ, nhạc, SFX, màu. Nhiều clip cùng kênh → mẫu ổn định hơn.</div>
        </div>
      </div>
      <LinkBox full={p.files.length >= MAX_CLIPS} onAdd={p.addLink} />
      {p.files.length > 0 && (
        <div className="sample-files">
          {p.files.map((f, i) => (
            <div key={f.path} className="sample-file">
              <Film size={14} color="var(--dim)" />
              <div className="sample-file-name" title={f.link ?? f.path}>
                {f.link && <span className="badge">{/tiktok/i.test(f.link) ? 'TikTok' : 'YouTube'}</span>} {f.title ?? base(f.path)}
              </div>
              <Toggle checked={f.own} onChange={(v) => p.setFiles((c) => c.map((x, k) => (k === i ? { ...x, own: v } : x)))} label="Đây là clip của tôi" />
              <button
                className="icon-btn"
                title="Bỏ clip này"
                onClick={() => {
                  if (f.link) void api.ai.discardSampleLinks([f.path])
                  p.setFiles((c) => c.filter((_, k) => k !== i))
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
          <div className="hint">«Clip của tôi» → được dùng lại âm thanh gốc (nhạc, SFX) của clip. Clip của người khác: app chỉ học kiểu dựng và tìm nhạc / SFX miễn phí bản quyền giống nhất.</div>
        </div>
      )}
      <div className="sample-prompt">
        <div className="sample-label">Câu lệnh {p.files.length ? '(tuỳ chọn — ưu tiên hơn clip mẫu khi khác nhau)' : ''}</div>
        <textarea className="textarea" rows={3} value={p.prompt} placeholder="Mô tả kiểu edit bạn muốn, vd: phụ đề vàng viền đen 2–3 chữ mỗi lần, whoosh khi chuyển cảnh, nhạc sôi động…" onChange={(e) => p.setPrompt(e.target.value)} />
        <div className="chip-set">
          {EXAMPLES.map((x) => (
            <button key={x} className="chip-toggle" title={x} onClick={() => p.setPrompt(x)}>
              {x.split(':')[0]}
            </button>
          ))}
        </div>
        {!p.files.length && p.prompt.trim() && p.hasClaude === false && <div className="hint err-text">Học từ câu lệnh cần kết nối Claude (Cài đặt → Cài đặt AI → Claude).</div>}
      </div>
      <div className="sample-row">
        <span className="sample-label">Phần còn lại lấy theo kiểu edit</span>
        <div style={{ width: 260 }}>
          <Select value={p.baseId} options={p.styles.map((s) => ({ value: s.id, label: s.name }))} onChange={p.setBaseId} />
        </div>
      </div>
      {p.hasClaude === false && p.files.length > 0 && (
        <div className="callout">
          Chưa kết nối Claude → app chỉ học được nhịp cắt, chuyển cảnh, màu và nhạc. Kết nối Claude (<a onClick={() => editor().openSettings('ai')}>Cài đặt AI</a>) để học cả phông, kiểu chữ, hiệu ứng chữ và SFX.
        </div>
      )}
    </div>
  )
}

const LINK_RE = /^(?:https?:\/\/)?(?:www\.|m\.|vm\.|vt\.)?(?:tiktok\.com|youtube\.com|youtu\.be)\/\S+$/i

/**
 * Dán link TikTok / YouTube → tải clip mẫu (yt-dlp). Lần đầu hỏi «cài công cụ tải video ~36 MB?» — chỉ cài khi
 * người dùng bấm đồng ý. Clip tải về chỉ dùng để học, tự xoá khi đóng (trừ clip của bạn).
 */
function LinkBox({ full, onAdd }: { full: boolean; onAdd: (f: InFile) => void }) {
  const [url, setUrl] = useState('')
  const [runId, setRunId] = useState<string | null>(null)
  const [prog, setProg] = useState<SampleLinkProgress | null>(null)
  const [needInstall, setNeedInstall] = useState<number | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!runId) return
    return api.ai.onSampleLinkProgress((p) => p.runId === runId && setProg(p))
  }, [runId])
  const valid = LINK_RE.test(url.trim())
  const go = async (install: boolean): Promise<void> => {
    setErr(null)
    if (!install) {
      const st = await api.ai.sampleLinkStatus().catch(() => null)
      if (st && !st.supported) return setErr('Máy này chưa hỗ trợ tải video từ link — tải video về máy rồi kéo thả vào.')
      if (st && !st.installed) return setNeedInstall(st.sizeMB)
    }
    setNeedInstall(null)
    const id = newRunId()
    setProg(null)
    setRunId(id)
    try {
      const r = await api.ai.fetchSampleLink({ runId: id, url: url.trim(), install })
      onAdd({ path: r.path, own: false, link: r.url, title: r.title })
      setUrl('')
    } catch (e) {
      const msg = cleanError(e)
      if (!/huỷ/i.test(msg)) setErr(msg)
    } finally {
      setRunId(null)
    }
  }
  return (
    <div className="sample-link">
      <div className="sample-link-row">
        <Link2 size={14} color="var(--dim)" />
        <input
          className="input"
          value={url}
          disabled={Boolean(runId) || full}
          placeholder={full ? 'Đã đủ 5 clip mẫu' : 'Hoặc dán link TikTok / YouTube…'}
          onChange={(e) => {
            setUrl(e.target.value)
            setErr(null)
          }}
          onKeyDown={(e) => e.key === 'Enter' && valid && !runId && void go(false)}
        />
        {runId ? (
          <button className="btn" onClick={() => void api.ai.cancelSample(runId)}>
            Huỷ
          </button>
        ) : (
          <button className="btn" disabled={!valid || full || needInstall != null} onClick={() => void go(false)}>
            <Download size={13} /> Tải về
          </button>
        )}
      </div>
      {url.trim() && !valid && !runId && <div className="hint err-text">Chỉ nhận link TikTok hoặc YouTube.</div>}
      {needInstall != null && (
        <div className="callout sample-ask">
          <b>Cần cài công cụ tải video (yt-dlp, mã nguồn mở, ~{needInstall} MB) một lần.</b> Bạn có muốn cài và tải video này không?
          <div className="sample-asset-actions">
            <button className="btn primary" onClick={() => void go(true)}>
              <Download size={13} /> Cài &amp; tải
            </button>
            <button className="btn" onClick={() => setNeedInstall(null)}>
              Không
            </button>
          </div>
        </div>
      )}
      {runId && (
        <div className="sample-link-prog">
          <span className="hint">{prog?.message ?? 'Đang chuẩn bị…'}</span>
          <div className="progress">
            <div style={{ width: `${Math.round((prog?.progress ?? 0) * 100)}%` }} />
          </div>
        </div>
      )}
      {err && <div className="callout warn">{err}</div>}
      <div className="hint">Chỉ học từ clip bạn được phép tham khảo. Clip tải từ link chỉ dùng để học, tự xoá khi đóng màn này (trừ khi bạn tick «Đây là clip của tôi»).</div>
    </div>
  )
}

// ───────────────────────── Bước 2: đang học ─────────────────────────

function RunStep({ prog, clips, hasClaude }: { prog: SampleProgress | null; clips: number; hasClaude: boolean }) {
  const steps = STEPS.filter((s) => (clips ? true : s.id === 'claude' || s.id === 'build')).filter((s) => hasClaude || s.id !== 'claude')
  const at = prog ? steps.findIndex((s) => s.id === prog.step) : 0
  const clipShare = hasClaude ? 0.7 : 0.9
  const overall = !prog ? 0 : prog.step === 'done' ? 1 : prog.step === 'build' ? 0.95 : prog.step === 'claude' ? clipShare + 0.02 : prog.progress * clipShare
  return (
    <div className="sample-run">
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
        <b>{prog?.message ?? 'Đang chuẩn bị…'}</b>
        <span className="timecode">{Math.round(overall * 100)}%</span>
      </div>
      <div className="progress">
        <div style={{ width: `${overall * 100}%` }} />
      </div>
      <div className="sample-steps">
        {steps.map((s, i) => {
          const state = prog?.step === 'done' || (at >= 0 && i < at) ? 'done' : i === Math.max(0, at) ? 'now' : 'todo'
          return (
            <div key={s.id} className={`sample-step ${state}`}>
              {state === 'done' ? <Check size={14} /> : state === 'now' ? <Loader2 size={14} className="spin" /> : <span className="dot" />}
              {s.label}
            </div>
          )
        })}
      </div>
      {hasClaude && <div className="hint">Claude xem khoảng 20 khung hình mỗi clip — mất 30–90 giây. Cùng clip + câu lệnh lần sau không tốn phí (đã lưu kết quả).</div>}
    </div>
  )
}

// ───────────────────────── Bước 3: xem lại ─────────────────────────

function ReviewStep({ result, draft, setDraft, name, setName }: { result: SampleResult; draft: EditingStyle; setDraft: (s: EditingStyle) => void; name: string; setName: (v: string) => void }) {
  const s = draft.sample
  const patch = (f: (p: SampleProfile) => void): void => {
    if (!s) return
    const next = structuredClone(draft)
    f(next.sample!)
    setDraft(next)
  }
  const [showChanges, setShowChanges] = useState(false)
  if (!s) return <div className="callout warn">Không đọc được mẫu.</div>
  const own = s.sources.some((x) => x.own && x.kind !== 'prompt')
  // nhạc gốc: clip của bạn, hoặc clip người khác còn trên máy (file) — kèm cảnh báo bản quyền
  const hasFile = s.sources.some((x) => x.kind === 'file' || (x.kind === 'link' && x.own))
  return (
    <div className="sample-review">
      <div className="sample-head">
        <input className="input sample-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Tên mẫu" />
        <div className="hint">{s.summary}</div>
        <div className="sample-meta">
          {s.sources.map((x, i) => (
            <span key={i} className="badge">
              {x.kind === 'prompt' ? 'Câu lệnh' : `${x.name} · ${num(x.durationSec)}s${x.own ? ' · của tôi' : ''}`}
            </span>
          ))}
          {result.usedClaude ? <span className="badge ai">Claude đã xem · {num(result.costUsd, 2)} USD</span> : <span className="badge warn">Chưa có Claude</span>}
        </div>
      </div>
      {result.warnings.length > 0 && (
        <div className="callout warn">
          {result.warnings.map((w, i) => (
            <div key={i}>{w}</div>
          ))}
        </div>
      )}
      <div className="sample-grid">
        <Card icon={<Type size={14} />} title="Chữ" wide>
          {s.texts.length ? s.texts.map((t, i) => <TextRow key={i} t={t} downloaded={s.assets.some((a) => a.key === `font:${t.font.googleFamily}` && a.status === 'downloaded')} />) : <div className="hint">Chưa học được kiểu chữ (cần Claude) — giữ chữ của kiểu edit gốc.</div>}
        </Card>
        <Card icon={<Film size={14} />} title="Nhịp & chuyển cảnh">
          <Stat k="Mỗi cảnh" v={`${num(s.pacing.medianShotSec)}s`} />
          {s.pacing.hookShotSec != null && <Stat k="3 giây đầu (hook)" v={`${num(s.pacing.hookShotSec)}s / cảnh`} />}
          <Stat k="Số cảnh" v={String(s.pacing.shotCount)} />
          {s.transitions.length ? (
            s.transitions.map((t, i) => <Stat key={i} k={transLabel(t.type)} v={`${Math.round(t.share * 100)}%${t.durationSec ? ` · ${num(t.durationSec, 2)}s` : ''}`} />)
          ) : (
            <Stat k="Chuyển cảnh" v="Cắt thẳng" />
          )}
          <div className="hint">
            {[s.zoom.punchIn && 'đẩy zoom nhanh', s.zoom.slowZoom && 'zoom chậm', s.zoom.shake && 'rung hình nhấn mạnh'].filter(Boolean).join(' · ') || 'Không zoom / rung'}
          </div>
        </Card>
        <Card icon={<Music2 size={14} />} title="Nhạc">
          {s.music?.present ? (
            <>
              {s.music.bpm > 0 && <Stat k="Nhịp" v={`${Math.round(s.music.bpm)} BPM`} />}
              <Stat k="Mood" v={moodLabel(s.music.mood as MusicMood)} />
              <Stat k="Năng lượng" v={`${Math.round(s.music.energy * 100)}%`} />
              {s.music.cutsOnBeat > 0 && <Stat k="Cắt trúng nhịp" v={`${Math.round(s.music.cutsOnBeat * 100)}%`} />}
              {s.music.underVoiceDb != null && <Stat k="Nhạc dưới giọng" v={`−${num(s.music.underVoiceDb)} dB`} />}
              {s.music.dropSec != null && <Stat k="Đoạn bùng nổ" v={`giây ${num(s.music.dropSec)}`} />}
              <div className="sample-choice">
                <Select
                  value={s.music.choice}
                  onChange={(v) => patch((p) => void (p.music!.choice = v))}
                  options={[
                    { value: 'match-free', label: 'Nhạc miễn phí bản quyền giống nhất' },
                    ...(hasFile ? [{ value: 'sample-original' as const, label: 'Nhạc gốc của clip mẫu (y chang)' }] : []),
                    { value: 'library', label: 'Chọn từ kho nhạc của tôi khi dựng' },
                    { value: 'none', label: 'Không dùng nhạc' },
                  ]}
                />
              </div>
              {s.music.choice === 'match-free' &&
                (s.music.track ? (
                  <div className="sample-track">
                    <SfxPlay path={s.music.track.path} />
                    <div style={{ minWidth: 0 }}>
                      <b>{s.music.track.title}</b> <span className="badge">{s.music.track.license}</span>
                      {s.music.track.attribution && <div className="hint">Ghi nguồn khi đăng: {s.music.track.attribution}</div>}
                    </div>
                  </div>
                ) : (
                  <div className="hint">Chưa tải bài — khi dựng app dùng bài gần nhất trong kho nhạc của bạn.</div>
                ))}
              {s.music.choice === 'sample-original' && !own && (
                <div className="sample-warn">
                  <AlertTriangle size={13} /> Nhạc trong clip của người khác thường có bản quyền: TikTok / YouTube có thể tắt tiếng hoặc gắn bản quyền video. Âm thanh gốc gồm cả giọng nói trong mẫu (nếu có).
                </div>
              )}
              {s.music.identified && (
                <div className="hint">
                  Bài nhận ra trong mẫu: «{s.music.identified.title}» — {s.music.identified.artist}. Có bản quyền thì tự thêm vào kho nhạc rồi chọn «kho nhạc của tôi».
                </div>
              )}
              {!hasFile && <div className="hint">Nhạc gốc chỉ dùng được khi clip mẫu còn trên máy (file, hoặc link clip của bạn).</div>}
            </>
          ) : (
            <div className="hint">Mẫu không có nhạc nền.</div>
          )}
        </Card>
        <Card icon={<Volume2 size={14} />} title="SFX">
          {s.sfx?.rules.length ? (
            s.sfx.rules.map((r, i) => (
              <div key={i} className="sample-sfx">
                <Toggle checked={r.enabled} onChange={(v) => patch((p) => void (p.sfx!.rules[i].enabled = v))} />
                <SfxPlay id={r.sfx.kind === 'builtin' ? r.sfx.id : r.sfx.path ? undefined : r.sfx.fallbackId} path={r.sfx.kind === 'openverse' ? r.sfx.path : undefined} />
                <div style={{ minWidth: 0 }}>
                  <div>
                    <b>{r.sfx.name}</b> {SFX_TRIGGER_LABEL[r.trigger]}
                    {r.every > 1 ? ` (mỗi ${r.every} lần)` : ''}
                  </div>
                  {(r.offsetSec !== 0 || r.measured || r.sfx.attribution || (r.sfx.kind === 'openverse' && !r.sfx.path)) && (
                    <div className="hint">
                      {[
                        r.offsetSec < 0 ? `sớm ${num(-r.offsetSec, 2)}s` : r.offsetSec > 0 ? `trễ ${num(r.offsetSec, 2)}s` : '',
                        r.measured ? 'đo từ âm thanh mẫu' : '',
                        r.sfx.kind === 'openverse' && !r.sfx.path ? `chưa tải — tạm dùng «${r.sfx.fallbackId ?? 'âm gần nhất'}»` : '',
                        r.sfx.attribution ? `ghi nguồn: ${r.sfx.attribution}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                </div>
              </div>
            ))
          ) : (
            <div className="hint">Không thấy SFX trong mẫu{result.usedClaude ? '' : ' (cần Claude)'}.</div>
          )}
        </Card>
        <Card icon={<Palette size={14} />} title="Màu">
          <ColorSwatch s={s} />
          <Stat k="Bộ lọc" v={COLOR_LOOKS.find((l) => l.id === s.color.look)?.name ?? 'Không'} />
          {s.loudnessLufs != null && <Stat k="Độ to" v={`${num(s.loudnessLufs)} LUFS`} />}
          {s.color.stats && <div className="hint">Khi dựng, app khớp màu cả video về tông của mẫu.</div>}
        </Card>
        {s.assets.length > 0 && <AssetsCard draft={draft} setDraft={setDraft} />}
      </div>
      <div className="sample-changes">
        <a onClick={() => setShowChanges(!showChanges)}>{showChanges ? 'Ẩn' : 'Xem'} chi tiết thay đổi so với kiểu edit gốc ({result.changes.length})</a>
        {showChanges && (
          <ul className="copy-changes">
            {result.changes.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

const KIND_LABEL: Record<AssetNeed['kind'], string> = { font: 'Phông', sfx: 'SFX', music: 'Nhạc', tool: 'Công cụ' }

/** gộp kết quả tải vào bản nháp HIỆN TẠI (người dùng có thể đã đổi lựa chọn trong lúc tải) */
function mergeFetched(cur: EditingStyle, got: EditingStyle): EditingStyle {
  const next = structuredClone(cur)
  const a = next.sample
  const b = got.sample
  if (!a || !b) return next
  a.assets = b.assets
  if (a.music && b.music?.track && b.music.track.path !== a.music.track?.path) {
    a.music.track = b.music.track
    a.music.choice = b.music.choice
  }
  a.sfx?.rules.forEach((r, i) => {
    const g = b.sfx?.rules[i]
    if (r.sfx.kind === 'openverse' && g?.sfx.kind === 'openverse' && g.sfx.path) r.sfx = g.sfx
  })
  // phông vừa tải: phông Google đứng đầu font-family (bản nháp không sửa phông nên lấy luôn của kết quả)
  a.texts.forEach((t, i) => {
    const g = b.texts[i]
    if (g && g.font.family !== t.font.family && b.assets.some((x) => x.key === `font:${g.font.googleFamily}` && x.status === 'downloaded')) {
      t.font = g.font
      t.style = { ...t.style, fontFamily: g.style.fontFamily }
    }
  })
  next.text.subtitles.style.fontFamily = got.text.subtitles.style.fontFamily
  next.text.titles.style.fontFamily = got.text.titles.style.fontFamily
  return next
}

/**
 * «Bạn có muốn tải không?» — tick từng mục (phông Google, SFX miễn phí, nhạc miễn phí giống mẫu), tải có tiến độ,
 * huỷ được; lỗi từng mục không chặn mục khác. Không tải thì app dùng phông / âm gần nhất có sẵn.
 */
function AssetsCard({ draft, setDraft }: { draft: EditingStyle; setDraft: (s: EditingStyle) => void }) {
  const s = draft.sample!
  const latest = useRef(draft)
  latest.current = draft
  const applies = (a: AssetNeed): boolean => a.kind !== 'music' || s.music?.choice === 'match-free'
  const open = s.assets.filter((a) => a.status !== 'downloaded' && applies(a))
  const [picked, setPicked] = useState<Set<string>>(() => new Set(open.map((a) => a.key)))
  const [skipped, setSkipped] = useState(false)
  const [runId, setRunId] = useState<string | null>(null)
  const [state, setState] = useState<Record<string, { state: SampleAssetProgress['state']; message: string }>>({})
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!runId) return
    return api.ai.onSampleAssetProgress((p) => {
      if (p.runId === runId) setState((m) => ({ ...m, [p.key]: { state: p.state, message: p.message } }))
    })
  }, [runId])
  const chosen = open.filter((a) => picked.has(a.key))
  const busy = runId != null
  const start = async (): Promise<void> => {
    const id = `assets-${Date.now()}`
    setErr(null)
    setState({})
    setRunId(id)
    try {
      const r = await api.ai.fetchSampleAssets({ runId: id, style: latest.current, keys: chosen.map((a) => a.key) })
      if (r.style.sample?.assets.some((a) => a.kind === 'font' && a.status === 'downloaded')) await registerGoogleFonts()
      setDraft(mergeFetched(latest.current, r.style))
      if (r.warnings.length) setErr(`Một số mục chưa tải được (dùng phông / âm gần nhất): ${r.warnings.join(' · ')}`)
    } catch (e) {
      setErr(cleanError(e))
    } finally {
      setRunId(null)
    }
  }
  const toggle = (key: string, on: boolean): void =>
    setPicked((p) => {
      const n = new Set(p)
      if (on) n.add(key)
      else n.delete(key)
      return n
    })
  const credits = s.assets.filter((a) => a.status === 'downloaded' && /BY/.test(a.license ?? '')).length
  return (
    <Card icon={<Upload size={14} />} title="Tài nguyên cần tải" wide>
      {open.length > 0 && !skipped && !busy && (
        <div className="callout sample-ask">
          <b>Bạn có muốn tải không?</b> Mẫu dùng {open.length} thứ chưa có trong máy. Tải bản miễn phí bản quyền để video giống mẫu hơn — không tải thì app dùng phông / âm gần nhất có sẵn.
        </div>
      )}
      {s.assets.map((a) => {
        const st = state[a.key]
        const done = a.status === 'downloaded'
        const ok = applies(a)
        return (
          <label key={a.key} className={`sample-asset${!ok ? ' off' : ''}`}>
            <input type="checkbox" checked={done || (ok && picked.has(a.key))} disabled={done || !ok || busy} onChange={(e) => toggle(a.key, e.target.checked)} />
            <span className="badge">{KIND_LABEL[a.kind]}</span>
            <b>{a.name}</b>
            <span className="hint">
              {a.source}
              {a.license ? ` · ${a.license}` : ''}
              {a.sizeMB ? ` · ~${num(a.sizeMB)} MB` : ''}
              {!ok ? ' · không cần (đã chọn nhạc khác)' : ''}
            </span>
            <span className="sample-asset-state">
              {st?.state === 'start' ? (
                <Loader2 size={13} className="spin" />
              ) : done ? (
                <span className="badge ok">
                  <Check size={11} /> Đã tải
                </span>
              ) : a.status === 'failed' || st?.state === 'failed' ? (
                <span className="badge danger" title={st?.message}>
                  Lỗi
                </span>
              ) : null}
            </span>
          </label>
        )
      })}
      {err && <div className="callout warn">{err}</div>}
      <div className="sample-asset-actions">
        {busy ? (
          <>
            <span className="hint">
              <Loader2 size={12} className="spin" /> {Object.values(state).find((x) => x.state === 'start')?.message ?? 'Đang tìm bản miễn phí…'}
            </span>
            <button className="btn" onClick={() => void api.ai.cancelSample(runId!)}>
              Huỷ
            </button>
          </>
        ) : open.length > 0 ? (
          skipped ? (
            <span className="hint">
              Không tải — dùng phông / âm gần nhất có sẵn. <a onClick={() => setSkipped(false)}>Tải sau</a>
            </span>
          ) : (
            <>
              <button className="btn primary" disabled={!chosen.length} onClick={() => void start()}>
                <Upload size={13} /> Tải {chosen.length === open.length ? 'tất cả' : `${chosen.length} mục đã chọn`}
              </button>
              <button className="btn" onClick={() => setSkipped(true)}>
                Bỏ qua
              </button>
            </>
          )
        ) : (
          <span className="hint">
            <Check size={12} /> Đã có đủ tài nguyên.
          </span>
        )}
      </div>
      {credits > 0 && <div className="hint">Có mục giấy phép CC BY — nhớ ghi nguồn khi đăng video (xem ở thẻ Nhạc / SFX).</div>}
    </Card>
  )
}

function Card({ icon, title, children, wide }: { icon: ReactNode; title: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`sample-card${wide ? ' wide' : ''}`}>
      <div className="sample-card-title">
        {icon} {title}
      </div>
      {children}
    </div>
  )
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="sample-stat">
      <span>{k}</span>
      <b>{v}</b>
    </div>
  )
}

/** Chữ xem trước theo đúng kiểu đã học (thu nhỏ từ khung 1080) */
function textPreviewCss(st: TextStyle): CSSProperties {
  const k = 0.36
  const shadows: string[] = []
  if (st.shadow) shadows.push(`${st.shadow.offsetX * k}px ${st.shadow.offsetY * k}px ${st.shadow.blur * k}px ${st.shadow.color}`)
  return {
    fontFamily: st.fontFamily,
    fontSize: Math.min(st.background ? 22 : 34, Math.max(13, st.fontSize * k)),
    fontWeight: st.fontWeight,
    fontStyle: st.italic ? 'italic' : 'normal',
    color: st.color,
    textTransform: st.uppercase ? 'uppercase' : 'none',
    letterSpacing: st.letterSpacing * k,
    WebkitTextStroke: st.stroke ? `${Math.max(1, st.stroke.width * k * 0.8)}px ${st.stroke.color}` : undefined,
    paintOrder: 'stroke fill',
    textShadow: shadows.join(', ') || undefined,
    background: st.background?.color,
    padding: st.background ? `${Math.max(2, st.background.padding * k)}px ${Math.max(4, st.background.padding * k * 1.4)}px` : undefined,
    borderRadius: st.background ? st.background.radius * k : undefined,
    border: st.background?.border ? `${Math.max(1, st.background.border.width * k)}px solid ${st.background.border.color}` : undefined,
    boxShadow: st.background?.shadow ? `${st.background.shadow.offsetX * k}px ${st.background.shadow.offsetY * k}px ${st.background.shadow.blur * k}px ${st.background.shadow.color}` : undefined,
    display: st.background ? 'inline-block' : undefined,
    lineHeight: 1.15,
  }
}

const TIMING: Record<NonNullable<SampleText['timing']>, string> = { hook: 'chỉ đầu video', video: 'giữ suốt video', scene: 'mỗi đoạn', end: 'cuối video', speech: 'theo lời' }

function TextRow({ t, downloaded }: { t: SampleText; downloaded?: boolean }) {
  const src = downloaded && t.font.source === 'google' ? { text: 'Đã tải', cls: 'ok' } : FONT_SRC[t.font.source]
  const fallback = t.role === 'subtitle' ? 'Mẫu chữ đẹp' : t.role === 'title' ? 'Giảm sốc 50%' : 'Chỉ 299K'
  const words = t.example && t.example.length <= 18 ? t.example : fallback
  return (
    <div className="sample-text">
      <div className="sample-text-preview">
        {t.kicker && (
          <span className="sample-kicker" style={textPreviewCss(t.kicker.style)}>
            {t.kicker.text}
          </span>
        )}
        <span style={textPreviewCss(t.style)}>
          {t.highlight === 'karaoke' && t.style.highlight ? (
            <>
              {words.split(' ')[0]} <span style={{ color: t.style.highlight.color }}>{words.split(' ').slice(1).join(' ')}</span>
            </>
          ) : (
            words
          )}
        </span>
      </div>
      <div className="sample-text-info">
        <div>
          <b>{ROLE[t.role]}</b> · {t.layout ? `cao ${Math.round(t.layout.y * 100)}% khung` : t.position === 'top' ? 'trên' : t.position === 'middle' ? 'giữa' : 'dưới'}
          {t.timing ? ` · ${TIMING[t.timing]}` : ''} · hiện «{ANIM[t.animIn] ?? t.animIn}» {num(t.animInSec, 2)}s
          {t.animOut !== 'none' ? ` · ẩn «${ANIM[t.animOut] ?? t.animOut}»` : ''}
        </div>
        <div className="hint">
          Phông: {t.font.seen || t.font.family.split(',')[0]} <span className={`badge ${src.cls}`}>{src.text}</span>
          {t.font.googleFamily && t.font.source !== 'bundled' ? ` → ${t.font.googleFamily}` : ''}
        </div>
        <div className="hint">
          {[
            t.lines && t.role !== 'subtitle' ? `${t.lines} dòng${t.wordsPerLine ? ` × ~${t.wordsPerLine} chữ` : ''}` : null,
            t.style.background?.border ? `box viền ${t.style.background.border.width}px` : null,
            t.style.background?.shadow ? `bóng box lệch ${t.style.background.shadow.offsetY}px` : null,
            t.wordsPerChunk && `${t.wordsPerChunk.min}–${t.wordsPerChunk.max} chữ mỗi lần`,
            t.highlight === 'karaoke' ? 'tô từng từ theo lời' : t.highlight === 'keywords' ? 'tô từ khoá' : null, t.holdSec ? `hiện ${num(t.holdSec)}s` : null, t.note]
            .filter(Boolean)
            .join(' · ')}
        </div>
      </div>
    </div>
  )
}

function ColorSwatch({ s }: { s: SampleProfile }) {
  const c = s.color.stats
  const bg = useMemo(() => {
    if (!c) return 'var(--panel-3)'
    const to = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 255)
    const mid = `rgb(${to(c.r)}, ${to(c.g)}, ${to(c.b)})`
    const lo = `rgb(${to(c.r - c.contrast)}, ${to(c.g - c.contrast)}, ${to(c.b - c.contrast)})`
    const hi = `rgb(${to(c.r + c.contrast)}, ${to(c.g + c.contrast)}, ${to(c.b + c.contrast)})`
    return `linear-gradient(90deg, ${lo}, ${mid}, ${hi})`
  }, [c])
  return <div className="sample-swatch" style={{ background: bg }} title={c ? 'Tông màu trung bình của mẫu (tối → sáng)' : 'Không đo được màu'} />
}

/** Nghe thử SFX có sẵn (id) hoặc file đã tải (path) */
let audioEl: HTMLAudioElement | null = null
function SfxPlay({ id, path }: { id?: string | null; path?: string }) {
  const [on, setOn] = useState(false)
  if (!id && !path) return <span className="sfx-play" style={{ visibility: 'hidden' }} />
  const play = async (): Promise<void> => {
    if (on) {
      audioEl?.pause()
      setOn(false)
      return
    }
    try {
      audioEl?.pause()
      audioEl = new Audio(mediaUrl(path ?? (await api.sfx.ensure(id!))))
      audioEl.onended = () => setOn(false)
      setOn(true)
      await audioEl.play()
    } catch {
      setOn(false)
    }
  }
  return (
    <button className={`sfx-play${on ? ' on' : ''}`} title="Nghe thử" disabled={!isDesktop} onClick={() => void play()}>
      {on ? <Square size={11} /> : <Play size={11} />}
    </button>
  )
}
