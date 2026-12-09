/**
 * «EDIT THEO MẪU» — 3 bước:
 *  1. Nhập: kéo thả 1–5 clip mẫu (☑ «clip của tôi» → được dùng âm thanh gốc) và/hoặc gõ câu lệnh mô tả kiểu edit.
 *  2. Đang học: tiến độ từng bước (đọc clip → nhịp cắt → màu → nhạc → Claude xem → ghép), huỷ được.
 *  3. Mẫu đã học: xem lại chữ (phông, màu, hiệu ứng), nhịp + chuyển cảnh, nhạc, SFX, màu, tài nguyên cần tải
 *     → đặt tên → «Lưu mẫu» hoặc «Dựng theo mẫu» (mở hộp dựng AI, chọn sẵn mẫu).
 */
import { Check, Clapperboard, Download, Film, Link2, Loader2, Music2, Palette, Play, Sparkles, Square, Trash2, Type, Upload, Volume2, Wand2, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { mediaUrl, type SampleAssetProgress, type SampleLinkProgress, type SampleProgress, type SampleResult } from '@shared/ipc'
import { COLOR_LOOKS } from '@shared/color'
import { moodLabel, type MusicMood } from '@shared/music-mood'
import type { TextStyle } from '@shared/schema/project'
import { SFX_TRIGGER_LABEL, type AssetNeed, type SampleProfile, type SampleText } from '@shared/schema/sample'
import type { EditingStyle } from '@shared/schema/style'
import { TRANSITION_CATALOG } from '@shared/timeline/transitions'
import { api, cleanError, isDesktop } from '../../api'
import { editor, useEditor } from '../../store/editor'
import { registerGoogleFonts } from '../../store/library'
import { openAutoEditWithStyle } from '../AutoEditDialog'
import { Modal, Select, Toggle } from '../ui'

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
  const [phase, setPhase] = useState<'input' | 'run' | 'review'>('input')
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
    void api.settings.get().then((s) => setHasClaude(s.secrets.anthropic || !isDesktop))
  }, [])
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
    editor().set('dialog', null)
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
      if (thenBuild) openAutoEditWithStyle()
      else editor().set('dialog', null)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setSaving(false)
    }
  }

  const canStart = (files.length > 0 || prompt.trim().length > 0) && (files.length > 0 || hasClaude !== false) && isDesktopOrDemo()
  const estUsd = hasClaude ? (files.length ? 0.22 * files.length : 0.05) : 0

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
    ) : (
      <>
        <button className="btn ghost" style={{ marginRight: 'auto' }} onClick={() => setPhase('input')}>
          Học lại
        </button>
        <button className="btn" disabled={saving} onClick={() => void save(false)}>
          <Check size={14} /> Lưu mẫu
        </button>
        <button className="btn primary" disabled={saving} onClick={() => void save(true)}>
          <Wand2 size={14} /> Dựng theo mẫu
        </button>
      </>
    )

  return (
    <Modal title="Edit theo mẫu" icon={<Clapperboard size={16} color="var(--accent)" />} onClose={close} width={860} footer={footer}>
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
    </Modal>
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
                    ...(own ? [{ value: 'sample-original' as const, label: 'Dùng âm thanh gốc của clip mẫu' }] : []),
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
              {!own && <div className="hint">Âm thanh gốc chỉ dùng được khi clip mẫu là của bạn (tick «Đây là clip của tôi»).</div>}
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
    fontSize: Math.min(34, Math.max(13, st.fontSize * k)),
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
    lineHeight: 1.15,
  }
}

function TextRow({ t, downloaded }: { t: SampleText; downloaded?: boolean }) {
  const src = downloaded && t.font.source === 'google' ? { text: 'Đã tải', cls: 'ok' } : FONT_SRC[t.font.source]
  const words = t.role === 'subtitle' ? 'Mẫu chữ đẹp' : t.role === 'title' ? 'Giảm sốc 50%' : 'Chỉ 299K'
  return (
    <div className="sample-text">
      <div className="sample-text-preview">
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
          <b>{ROLE[t.role]}</b> · {t.position === 'top' ? 'trên' : t.position === 'middle' ? 'giữa' : 'dưới'} · hiện «{ANIM[t.animIn] ?? t.animIn}» {num(t.animInSec, 2)}s
          {t.animOut !== 'none' ? ` · ẩn «${ANIM[t.animOut] ?? t.animOut}»` : ''}
        </div>
        <div className="hint">
          Phông: {t.font.seen || t.font.family.split(',')[0]} <span className={`badge ${src.cls}`}>{src.text}</span>
          {t.font.googleFamily && t.font.source !== 'bundled' ? ` → ${t.font.googleFamily}` : ''}
        </div>
        <div className="hint">
          {[t.wordsPerChunk && `${t.wordsPerChunk.min}–${t.wordsPerChunk.max} chữ mỗi lần`, t.highlight === 'karaoke' ? 'tô từng từ theo lời' : t.highlight === 'keywords' ? 'tô từ khoá' : null, t.holdSec ? `hiện ${num(t.holdSec)}s` : null, t.note]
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
