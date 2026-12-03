import { AlertTriangle, Brain, Clapperboard, Eye, FileSpreadsheet, FileText, FolderOpen, FolderPlus, Loader2, Mic, Music, PenLine, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ASPECT_PRESETS } from '@shared/aspect'
import { newId } from '@shared/ids'
import type { AutoEditRequest, EyeProgress, ProgressEvent, ProjectScanResult, QuickScriptInfo, ScriptVariantInfo, TalkingScan, VoiceMode, VoiceSourceInfo } from '@shared/ipc'
import type { PublicSettings, TtsProvider } from '@shared/schema/settings'
import { ttsLabel, ttsProblem } from '@shared/tts-voices'
import type { AspectRatio } from '@shared/schema/project'
import { api, cleanError, isDesktop } from '../api'
import { ClaudeConnect, claudeReady } from './ClaudeConnect'
import { useLibrary } from '../store/library'
import { hydrateStickers } from '../lib/stickerInsert'
import { editor, useEditor, type AutoEditPreset } from '../store/editor'
import { Modal, Segmented, Toggle } from './ui'
import { effectiveTts, useVoiceOptions, VoicePicker } from './VoicePicker'
import { TemplateDialog } from './templates/TemplateDialog'

const STAGE_WEIGHT: Record<string, [number, number]> = {
  ingest: [0, 0.1],
  script: [0.1, 0.2],
  voice: [0.2, 0.4],
  plan: [0.4, 0.45],
  footage: [0.45, 0.85],
  assemble: [0.85, 1],
  done: [1, 1],
}
/** bộ não 0.5 (thư mục dự án / A-roll): quét → kịch bản → hiểu source → bộ não → dựng → kiểm tra */
const BRAIN_WEIGHT: Record<string, [number, number]> = {
  ingest: [0, 0.05],
  script: [0.05, 0.1],
  index: [0.1, 0.5],
  voice: [0.5, 0.58],
  think: [0.58, 0.85],
  assemble: [0.85, 0.96],
  qa: [0.96, 1],
  done: [1, 1],
}
/** ví dụ trong ô «Ghi nhanh» (chế độ thư mục dự án) */
const QUICK_PLACEHOLDER = [
  'Chấn động! Vừa mở hộp quà, cả nhà đứng hình vì thứ bốc khói bên trong.',
  'Chữ: TIÊU ĐỀ: CHẤN ĐỘNG',
  '',
  'Host: Trời ơi, hàu nướng phô mai!',
  'Nồi chiên Magic nướng chín đều chỉ mười phút.',
  'Chữ: NHẤN MẠNH: TRỜI ƠI',
  '',
  'Giá chỉ một triệu hai trăm chín mươi nghìn, chốt đơn ngay!',
  'Chữ: GIÁ: 2.490K → 1.290K',
].join('\n')

/** cảnh báo của lần quét thư mục chỉ đúng với FILE kịch bản — bỏ khi dùng ô «Ghi nhanh» */
const FILE_SCRIPT_WARN = /^(Chưa thấy file kịch bản|Chưa nhận ra file quay host)/

const MONTAGE_WEIGHT: Record<string, [number, number]> = {
  ingest: [0, 0.3],
  plan: [0.3, 0.85],
  assemble: [0.85, 1],
  done: [1, 1],
}
const MONTAGE_LABEL: Record<string, string> = {
  ingest: 'Đọc media & đo chuyển động',
  plan: 'AI xem & hiểu clip',
  assemble: 'Ghép theo nhịp nhạc',
  done: 'Xong',
}
const MUSIC_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus']
const DURATIONS = [0, 15, 30, 45, 60]

const STAGE_LABEL: Record<string, string> = {
  ingest: 'Đọc media',
  script: 'Đọc hiểu kịch bản',
  voice: 'Voice & thời lượng',
  plan: 'Lên kế hoạch shot',
  footage: 'Tạo/chèn footage',
  assemble: 'Dựng timeline',
  index: 'Hiểu source (nghe lời, xem hình)',
  think: 'Bộ não đang dựng',
  qa: 'Kiểm tra bản dựng',
  done: 'Xong',
}

function Chip({ path, onRemove }: { path: string; onRemove: () => void }) {
  return (
    <span className="path-chip" title={path}>
      {/* LRM hai đầu: ô hiển thị cắt chữ từ bên trái (rtl) nhưng dấu "/" vẫn đúng chỗ */}
      <span>{`\u200E${path}\u200E`}</span>
      <X size={12} style={{ cursor: 'pointer', flex: '0 0 auto' }} onClick={onRemove} />
    </span>
  )
}

/** Cột nào của bảng kịch bản dùng vào việc gì — để thấy rõ app KHÔNG đọc cột hình ảnh/diễn xuất thành lời */
function ColumnsHint({ c }: { c: NonNullable<ScriptVariantInfo['columns']> }) {
  const ctx = [c.visual, c.scene, ...c.notes].filter(Boolean) as string[]
  return (
    <div className="hint cols-hint">
      <span>
        <b>{c.narration}</b> → lời người nói (chọn câu, phụ đề)
      </span>
      {ctx.length > 0 && (
        <span>
          <b>{ctx.join(', ')}</b> → gợi ý chèn cảnh
        </span>
      )}
      {c.text && (
        <span>
          <b>{c.text}</b> → chữ trên màn hình
        </span>
      )}
      {c.time && (
        <span>
          <b>{c.time}</b> → nhịp phân cảnh
        </span>
      )}
    </div>
  )
}

const VOICE_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'aiff', 'mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mts']
const mmss = (s: number): string => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

/** File voice kèm kết quả nhận diện (video tự quay → tách giọng; không có giọng nói → cảnh báo) */
function VoiceChip({ path, info, onRemove }: { path: string; info?: VoiceSourceInfo; onRemove: () => void }) {
  const name = path.split(/[\\/]/).pop() ?? path
  const noVoice = info && (!info.hasAudio || info.speechRatio < 0.05)
  return (
    <span className={`path-chip voice-chip ${noVoice ? 'bad' : ''}`} title={path}>
      {info?.isVideo ? <Clapperboard size={12} /> : <Mic size={12} />}
      <span>{name}</span>
      <span className="voice-meta">
        {!info
          ? 'đang nhận diện…'
          : !info.hasAudio
            ? 'không có tiếng'
            : noVoice
              ? 'không thấy giọng nói'
              : `${mmss(info.durationSec)} · giọng nói ${Math.round(info.speechRatio * 100)}%${info.isVideo ? ' · sẽ tách giọng từ video' : ''}`}
      </span>
      <X size={12} style={{ cursor: 'pointer', flex: '0 0 auto' }} onClick={onRemove} />
    </span>
  )
}

const ROLE_LABEL: Record<string, string> = {
  host: 'Host',
  voice: 'Voice',
  broll: 'B-roll',
  product: 'Ảnh SP',
  music: 'Nhạc',
  sfx: 'SFX',
  reference: 'Clip mẫu',
  logo: 'Logo',
  unknown: 'Chưa rõ',
}
const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p

function Stat({ n, label, sub }: { n: number; label: string; sub?: string }) {
  return (
    <div className={`understand-stat ${n ? '' : 'zero'}`}>
      <b>{n}</b>
      <span>{label}</span>
      {sub && <span className="hint">{sub}</span>}
    </div>
  )
}

/** Thẻ "AI hiểu được": trước khi dựng, cho thấy app đã đọc ra gì từ thư mục dự án */
function UnderstandCard({ scan, scriptPick, onScriptPick, onRescan, claude }: { scan: ProjectScanResult; scriptPick: string; onScriptPick(p: string): void; onRescan(): void; claude: boolean }) {
  const [showFiles, setShowFiles] = useState(false)
  const count = (r: string): number => scan.files.filter((f) => f.role === r).length
  const hostSec = scan.files.filter((f) => f.role === 'host').reduce((n, f) => n + (f.durationSec ?? 0), 0)
  const voiceSec = scan.files.filter((f) => f.role === 'voice').reduce((n, f) => n + (f.durationSec ?? 0), 0)
  const sp = scan.speech
  const lint = scan.script?.lint.filter((l) => l.severity !== 'info') ?? []
  return (
    <div className="understand">
      <div className="understand-head">
        <Brain size={15} color="var(--accent)" />
        <b>AI hiểu được</b>
        {scan.standard && <span className="badge ok">Cây thư mục chuẩn NSV</span>}
        <button className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={onRescan}>
          <RefreshCw size={12} /> Quét lại
        </button>
      </div>
      <div className="understand-grid">
        <Stat n={scan.script?.scenes ?? 0} label="cảnh" />
        <Stat n={scan.script?.lines ?? 0} label="câu thoại" />
        <Stat n={count('host')} label="file quay host" sub={hostSec ? mmss(hostSec) : undefined} />
        <Stat n={count('voice')} label="file voice" sub={voiceSec ? mmss(voiceSec) : undefined} />
        <Stat n={count('broll')} label="B-roll" />
        <Stat n={count('product') + count('logo')} label="ảnh SP / logo" />
        <Stat n={count('music')} label="nhạc" />
        <Stat n={count('reference')} label="clip mẫu" />
      </div>
      {sp && sp.host + sp.vo + sp.auto > 0 && (
        <div className="understand-speech">
          <Mic size={12} />
          <span>
            <b>Nguồn tiếng:</b> {[sp.host && `${sp.host} câu host (lấy từ lần quay)`, sp.vo && `${sp.vo} câu voice (file thu sẵn${sp.aiReady ? ', voice AI đã tạo' : ''} hoặc AI đọc)`, sp.auto && `${sp.auto} câu chung (tự chọn host / voice)`].filter(Boolean).join(' · ')}
            {sp.aiReady > 0 && <span className="hint"> · {sp.aiReady} câu đã có voice AI ở 03_Voice/AI</span>}
          </span>
        </div>
      )}
      {scan.script?.quick && <div className="hint">Kịch bản: <b>ghi nhanh</b> ở ô bên dưới · {scan.script.screenTexts} chữ trên màn hình</div>}
      {scan.script && !scan.script.quick && (
        <div className="hint">
          Kịch bản <b>{baseName(scan.script.path)}</b>
          {scan.script.variants > 1 ? ` · ${scan.script.variants} phương án — app tự chọn phương án khớp lời đã quay` : ''} · {scan.script.screenTexts} chữ trên màn hình
        </div>
      )}
      {scan.scriptCandidates.length > 1 && (
        <select className="select" style={{ marginTop: 6 }} value={scriptPick} onChange={(e) => onScriptPick(e.target.value)}>
          <option value="">Kịch bản: tự chọn theo lời đã quay</option>
          {scan.scriptCandidates.map((p) => (
            <option key={p} value={p}>
              {baseName(p)}
            </option>
          ))}
        </select>
      )}
      {lint.length > 0 && (
        <div className="understand-lint">
          <b>Kịch bản cần xem lại ({lint.length})</b>
          {lint.slice(0, 5).map((l, i) => (
            <div key={i} className="hint">
              • {l.message}
            </div>
          ))}
        </div>
      )}
      {scan.warnings.map((w, i) => (
        <div key={i} className="understand-warn">
          <AlertTriangle size={12} /> {w}
        </div>
      ))}
      {count('unknown') > 0 && <div className="hint">{count('unknown')} file chưa rõ vai trò — đặt vào đúng thư mục (02_Quay-Host, 03_Voice, 04_B-roll…) để AI dùng đúng chỗ.</div>}
      <div className="hint" style={{ marginTop: 6 }}>
        {claude && scan.estimateUsd != null
          ? `Claude đạo diễn: đọc kịch bản, nghe từng lần quay, nhìn hình thật rồi tự dựng · ước tính ~$${scan.estimateUsd.toFixed(2)} (trần trong Cài đặt AI)`
          : 'Dựng bằng bộ não offline: vẫn tự chọn lần quay tốt nhất, B-roll, chữ đồ hoạ, nhạc, màu. Kết nối Claude để AI nhìn hình & tư duy như đạo diễn.'}
      </div>
      <button className="btn ghost sm" onClick={() => setShowFiles(!showFiles)}>
        {showFiles ? 'Ẩn' : 'Xem'} danh sách file ({scan.files.length} dùng · {scan.ignored.length} bỏ qua)
      </button>
      {showFiles && (
        <div className="understand-files">
          {scan.files.map((f) => (
            <div key={f.path} title={`${f.path}\n${f.why}`}>
              <span className={`badge ${f.role === 'unknown' ? 'warn' : f.role === 'host' || f.role === 'voice' ? 'accent' : ''}`}>{ROLE_LABEL[f.role] ?? f.role}</span> {f.name}
              {f.durationSec ? <span className="hint"> · {mmss(f.durationSec)}</span> : null}
              {f.why && <span className="hint"> — {f.why}</span>}
            </div>
          ))}
          {scan.ignored.map((f) => (
            <div key={f.path} className="ignored" title={f.path}>
              ⊘ {baseName(f.path)} <span className="hint">— {f.reason}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

type DialogMode = 'quick' | 'project' | 'script' | 'montage'
const MODE_KEY = 'nsv.autoedit.mode'
const savedMode = (): DialogMode => {
  try {
    const m = localStorage.getItem(MODE_KEY)
    return m === 'quick' || m === 'script' || m === 'montage' ? m : 'project'
  } catch {
    return 'project'
  }
}
/** mở hộp Dựng ở chế độ Mẫu nhanh */
export function openQuickTemplate(): void {
  try {
    localStorage.setItem(MODE_KEY, 'quick')
  } catch {
    // không nhớ được → vẫn mở
  }
  editor().set('dialog', 'autoEdit')
}

export function AutoEditDialog() {
  const [mode, setModeState] = useState<DialogMode>(savedMode)
  const setMode = (m: DialogMode): void => {
    setModeState(m)
    try {
      localStorage.setItem(MODE_KEY, m)
    } catch {
      // bỏ qua
    }
  }
  const weightRef = useRef<Record<string, [number, number]>>(BRAIN_WEIGHT)
  // chế độ Thư mục dự án (0.5)
  const [projectFolder, setProjectFolder] = useState<string | null>(null)
  const [projScan, setProjScan] = useState<ProjectScanResult | null>(null)
  const [projScanning, setProjScanning] = useState(false)
  const [projScanMsg, setProjScanMsg] = useState('')
  const [projErr, setProjErr] = useState('')
  const [scriptPick, setScriptPick] = useState('')
  // 0.5.1 — kịch bản: file trong thư mục, hoặc ghi nhanh lời voice ngay trong hộp này; kèm lời dặn cách edit
  const [scriptSrc, setScriptSrc] = useState<'file' | 'quick'>('file')
  const [quickText, setQuickText] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [quickInfo, setQuickInfo] = useState<QuickScriptInfo | null>(null)
  const quickSeq = useRef(0)
  const [brainClaude, setBrainClaude] = useState(true)
  // câu chưa có tiếng (không lần quay host, không file voice) → AI đọc bằng giọng chọn tại chỗ
  const [aiVoice, setAiVoice] = useState(true)
  const [aiTts, setAiTts] = useState<TtsProvider | null>(null)
  const aiTtsTouched = useRef(false)
  const voiceOpts = useVoiceOptions()
  // mở từ trang Kịch bản & Voice: thư mục dự án + kịch bản (đúng phương án) chọn sẵn
  const presetRef = useRef<AutoEditPreset | null>(null)
  useEffect(() => {
    const p = editor().autoEditPreset
    if (!p) return
    editor().set('autoEditPreset', null)
    presetRef.current = p
    setMode('project')
    setProjectFolder(p.projectFolder)
    if (p.scriptPath) setScriptPick(p.scriptPath)
    if (p.name) setName(p.name)
    void scanProject(p.projectFolder, p.scriptPath)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [musicPath, setMusicPath] = useState<string | null>(null)
  const [montageSec, setMontageSec] = useState(0)
  const [topic, setTopic] = useState('')
  const [montageClaude, setMontageClaude] = useState(true)
  const [montageTitle, setMontageTitle] = useState(true)
  const [montageSfx, setMontageSfx] = useState(true)
  const [keepAudio, setKeepAudio] = useState(false)
  const styles = useEditor((s) => s.styles)
  const activeStyleId = useEditor((s) => s.activeStyleId)
  const [name, setName] = useState('Video mới')
  const [scriptPath, setScriptPath] = useState<string | null>(null)
  const [pasteMode, setPasteMode] = useState(!isDesktop)
  const [scriptText, setScriptText] = useState('')
  const [variants, setVariants] = useState<ScriptVariantInfo[]>([])
  const [variant, setVariant] = useState(0)
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [whisper, setWhisper] = useState<{ binaryPath: string; modelPath: string } | null | undefined>(undefined)
  const progressRef = useRef<HTMLDivElement>(null)
  const [folders, setFolders] = useState<string[]>([])
  const [files, setFiles] = useState<string[]>([])
  const [voices, setVoices] = useState<string[]>([])
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('tts')
  const [voiceInfo, setVoiceInfo] = useState<Record<string, VoiceSourceInfo>>({})
  const [cleanVoice, setCleanVoice] = useState(true)
  const [compactPauses, setCompactPauses] = useState(true)
  // Mắt Thần quét media: clip người nói → dùng làm voice + hình (không đọc TTS)
  const [scan, setScan] = useState<TalkingScan | null>(null)
  const [scanProg, setScanProg] = useState<EyeProgress | null>(null)
  const [autoVoices, setAutoVoices] = useState<string[]>([])
  const voiceTouched = useRef(false)
  const [arollOn, setArollOn] = useState(true)
  const hasVideoVoice = voices.some((v) => voiceInfo[v]?.isVideo && voiceInfo[v]?.hasAudio)
  const [styleId, setStyleId] = useState(activeStyleId)
  const style = styles.find((s) => s.id === styleId) ?? styles[0]
  const [ar, setAr] = useState<AspectRatio>(style?.format.preferredAspect ?? '16:9')
  // ô «Ghi nhanh»: đếm cảnh / câu / nguồn tiếng / thời lượng ngay khi gõ (cùng bộ đọc với lúc dựng)
  const speakingRate = style?.audio.speakingRate ?? 4
  useEffect(() => {
    if (mode !== 'project' || scriptSrc !== 'quick' || !quickText.trim()) {
      setQuickInfo(null)
      return
    }
    const seq = ++quickSeq.current
    const t = setTimeout(() => {
      const voiceFiles = projScan?.files.filter((f) => f.role === 'voice').length ?? 0
      void api.ai.quickScript(quickText, projScan?.root ?? projectFolder, voiceFiles, speakingRate).then(
        (r) => seq === quickSeq.current && setQuickInfo(r),
        () => seq === quickSeq.current && setQuickInfo(null),
      )
    }, 300)
    return () => clearTimeout(t)
  }, [mode, scriptSrc, quickText, projScan, projectFolder, speakingRate])
  // nháp ô ghi nhanh + lời dặn nhớ theo từng thư mục dự án (chỉ trên máy này)
  const draftKey = projectFolder ? `nsv.quickDraft:${projectFolder}` : null
  const draftLoaded = useRef<string | null>(null)
  useEffect(() => {
    if (!draftKey) return
    try {
      const d = JSON.parse(localStorage.getItem(draftKey) ?? 'null') as { src?: 'file' | 'quick'; text?: string; notes?: string } | null
      if (d) {
        // đã gõ trước khi chọn thư mục → giữ nội dung đang gõ
        if (d.text) setQuickText((cur) => (cur.trim() ? cur : d.text!))
        if (d.notes) setEditNotes((cur) => (cur.trim() ? cur : d.notes!))
        // mở từ trang Kịch bản & Voice (đã chọn sẵn file kịch bản) → giữ file, không tự chuyển sang ghi nhanh
        if (d.src === 'quick' && !presetRef.current) setScriptSrc('quick')
      }
    } catch {
      /* bộ nhớ trình duyệt không dùng được — bỏ qua */
    }
  }, [draftKey])
  useEffect(() => {
    if (!draftKey) return
    // lần đầu đổi thư mục: chờ nạp nháp của thư mục đó, không ghi đè bằng nội dung cũ
    if (draftLoaded.current !== draftKey) {
      draftLoaded.current = draftKey
      return
    }
    try {
      if (quickText.trim() || editNotes.trim()) localStorage.setItem(draftKey, JSON.stringify({ src: scriptSrc, text: quickText, notes: editNotes }))
      else localStorage.removeItem(draftKey)
    } catch {
      /* bỏ qua */
    }
  }, [draftKey, scriptSrc, quickText, editNotes])
  const [genFootage, setGenFootage] = useState(true)
  const [useLlm, setUseLlm] = useState(true)
  const [useVision, setUseVision] = useState(true)
  const [smartSegments, setSmartSegments] = useState(true)
  const brands = useLibrary((x) => x.brands)
  const [brandId, setBrandId] = useState<string>(editor().project?.settings.brandId ?? '')
  const [direct, setDirect] = useState(true)
  const [running, setRunning] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [log, setLog] = useState<ProgressEvent[]>([])
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (style?.format.preferredAspect) setAr(style.format.preferredAspect)
  }, [style?.id, style?.format.preferredAspect])
  useEffect(() => {
    if (voices.length) setVoiceMode('files')
    // tự nhận diện file voice mới thêm: video hay âm thanh, có giọng nói không
    const todo = voices.filter((v) => !voiceInfo[v])
    if (todo.length && isDesktop)
      void api.media.inspectVoice(todo).then((list) => setVoiceInfo((cur) => ({ ...cur, ...Object.fromEntries(list.map((x) => [x.path, x])) })), () => undefined)
  }, [voices]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    return api.ai.onProgress((e) => {
      if (e.runId === 'scan') {
        if (e.message) setProjScanMsg(e.message)
        return
      }
      setLog((l) => (e.progress >= 0 && l.length && l[l.length - 1].stage === e.stage && l[l.length - 1].level === 'info' && e.level === 'info' ? [...l.slice(0, -1), e] : [...l, e]).slice(-300))
      if (e.progress >= 0) {
        const [a, b] = weightRef.current[e.stage] ?? [0, 1]
        setProgress((cur) => Math.max(cur, a + (b - a) * e.progress))
      }
    })
  }, [])
  useEffect(() => {
    logRef.current?.scrollTo(0, logRef.current.scrollHeight)
  }, [log])
  // bấm "Bắt đầu dựng" → cuộn tới thanh tiến trình (nằm cuối hộp thoại)
  useEffect(() => {
    if (running) progressRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [running])
  useEffect(() => {
    if (!isDesktop) return
    void api.settings.get().then(setSettings, () => undefined)
  }, [])
  useEffect(() => {
    if (!isDesktop || mode !== 'script' || (!folders.length && !files.length)) {
      setScan(null)
      setScanProg(null)
      return
    }
    let alive = true
    setScanProg({ done: 0, total: 0, label: '' })
    const off = api.media.onEyeProgress((p) => alive && setScanProg(p))
    void api.media
      .findTalking(folders, files)
      .then((r) => {
        if (!alive) return
        setScan(r)
        const add = r.talking.map((x) => x.path)
        if (add.length && !voiceTouched.current) {
          setVoices((cur) => [...new Set([...cur, ...add])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))
          setAutoVoices(add)
          setVoiceMode('files')
        }
      })
      .catch(() => undefined)
      .finally(() => {
        off()
        if (alive) setScanProg(null)
      })
    return () => {
      alive = false
      off()
    }
  }, [folders, files, mode])
  useEffect(() => {
    // kịch bản bảng có thể chứa nhiều phương án → cho chọn
    setVariants([])
    setVariant(0)
    if (scriptPath && isDesktop) void api.ai.scriptVariants(scriptPath).then(setVariants, () => undefined)
  }, [scriptPath])

  const close = (): void => {
    if (running) return
    editor().set('dialog', null)
  }
  const pickScript = async (): Promise<void> => {
    const f = await api.dialog.openFiles({ title: 'Chọn file kịch bản', filters: [{ name: 'Kịch bản', extensions: ['txt', 'md', 'docx', 'xlsx', 'srt', 'vtt'] }] })
    if (f[0]) {
      setScriptPath(f[0])
      setPasteMode(false)
      if (name === 'Video mới') setName(f[0].split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ''))
    }
  }
  const scanProject = async (folder: string, scriptPath?: string): Promise<void> => {
    setProjScanning(true)
    setProjScanMsg('')
    setProjErr('')
    try {
      const pv = presetRef.current
      const r = await api.ai.projectScan(folder, scriptPath, pv && scriptPath === pv.scriptPath ? pv.scriptVariant : undefined)
      setProjScan(r)
      if (!r.script) setScriptSrc('quick')
      // giọng AI lần trước của dự án (trang Kịch bản & Voice) → chọn sẵn để voice mới cùng giọng
      if (!aiTtsTouched.current) setAiTts(r.speech?.aiTts ?? null)
    } catch (e) {
      setProjScan(null)
      setProjErr(cleanError(e))
    } finally {
      setProjScanning(false)
    }
  }
  const pickProject = async (): Promise<void> => {
    const d = await api.dialog.openFolder({ title: 'Chọn thư mục dự án' })
    if (!d) return
    setProjectFolder(d)
    setScriptPick('')
    if (name === 'Video mới') setName(d.split(/[\\/]/).filter(Boolean).pop() ?? name)
    await scanProject(d)
  }
  const newStandard = async (): Promise<void> => {
    const parent = await api.dialog.openFolder({ title: 'Chọn nơi tạo dự án chuẩn NSV' })
    if (!parent) return
    const nm = name.trim() && name !== 'Video mới' ? name.trim() : `Du-an-${new Date().toLocaleDateString('vi-VN').replace(/\//g, '-')}`
    try {
      const root = await api.ai.createStandardProject(parent, nm)
      setProjectFolder(root)
      setScriptPick('')
      void api.render.reveal(root).catch(() => undefined)
      editor().notify(`Đã tạo dự án chuẩn «${nm}» — chép file quay vào 02_Quay-Host, voice thu sẵn vào 03_Voice, B-roll vào 04_B-roll…, điền kịch bản mẫu trong 01_Kich-ban rồi bấm Quét lại.`, 'success')
      await scanProject(root)
    } catch (e) {
      setProjErr(cleanError(e))
    }
  }
  const saveTemplate = async (): Promise<void> => {
    try {
      const out = await api.ai.saveScriptTemplate()
      if (out) editor().notify(`Đã lưu kịch bản mẫu: ${out}`, 'success')
    } catch (e) {
      setProjErr(cleanError(e))
    }
  }
  const run = async (): Promise<void> => {
    const runId = newId('run')
    setRunning(runId)
    setLog([])
    setProgress(0)
    const montage = mode === 'montage'
    const brainOn = brainClaude && claudeReady(settings)
    const req: AutoEditRequest = mode === 'project'
      ? {
          runId,
          projectName: name.trim() || 'Video mới',
          projectFolder: projectFolder!,
          ...(scriptSrc === 'quick'
            ? { quickScript: quickText }
            : {
                ...(scriptPick ? { scriptPath: scriptPick } : {}),
                ...(scriptPick && presetRef.current?.scriptPath === scriptPick && presetRef.current.scriptVariant != null ? { scriptVariant: presetRef.current.scriptVariant } : {}),
              }),
          ...(editNotes.trim() ? { editNotes: editNotes.trim() } : {}),
          mediaFolders: [],
          mediaFiles: [],
          voicePaths: [],
          voiceMode: 'files',
          styleId: style.id,
          aspectRatio: ar,
          generateFootage: false,
          useLlm: brainOn,
          offlineBrain: !brainOn,
          missingVoice: aiVoice ? 'tts' : 'silent',
          ...(aiVoice && aiTts ? { tts: aiTts } : {}),
          ...(brandId ? { brandId } : {}),
        }
      : montage
      ? {
          runId,
          mode: 'montage',
          projectName: name.trim() || 'Montage mới',
          mediaFolders: folders,
          mediaFiles: files,
          voicePaths: [],
          voiceMode: 'estimate',
          styleId: style.id,
          aspectRatio: ar,
          generateFootage: false,
          useLlm: false,
          ...(brandId ? { brandId } : {}),
          montage: {
            ...(musicPath ? { musicPath } : {}),
            durationSec: montageSec,
            ...(topic.trim() ? { topic: topic.trim() } : {}),
            useClaude: montageClaude && claudeReady(settings),
            title: montageTitle,
            sfx: montageSfx,
            keepOriginalAudio: keepAudio,
          },
        }
      : {
      runId,
      projectName: name.trim() || 'Video mới',
      scriptPath: pasteMode ? undefined : scriptPath ?? undefined,
      scriptVariant: pasteMode ? undefined : variant,
      scriptText: pasteMode ? scriptText : undefined,
      mediaFolders: folders,
      mediaFiles: files,
      voicePaths: voiceMode === 'files' ? voices : [],
      voiceMode,
      styleId: style.id,
      aspectRatio: ar,
      generateFootage: genFootage,
      useLlm,
      useVision,
      smartSegments,
      voicePrep: { clean: cleanVoice, compactPauses },
      aroll: voiceMode === 'files' && hasVideoVoice && arollOn,
      ...(brandId ? { brandId } : {}),
      direct: direct && claudeReady(settings),
    }
    weightRef.current = montage ? MONTAGE_WEIGHT : req.projectFolder || req.aroll ? BRAIN_WEIGHT : STAGE_WEIGHT
    try {
      const r = await api.ai.autoEdit(req)
      // sticker do Claude chọn: vẽ file PNG trước khi mở dự án
      await hydrateStickers(r.project, r.file || null).catch(() => 0)
      editor().load(r.project, r.file || null)
      editor().set('activeStyleId', style.id)
      editor().set('dialog', null)
      const note = r.warnings.length ? ` · ${r.warnings.length} lưu ý (xem Chi tiết dự án)` : ''
      if (r.report) editor().set('panel', 'ai')
      editor().notify(
        r.report
          ? `AI đã dựng xong ${r.report.scenes.length} cảnh · ${r.report.summary}${note}. Báo cáo & sửa nhanh ở tab AI dựng.`
          : montage
          ? `Đã dựng montage ${r.project.generation?.stats.shots ?? 0} cảnh theo nhịp nhạc${r.project.generation?.topic ? ` · chủ đề "${r.project.generation.topic}"` : ''}${note}. Sửa tiếp trên timeline nhé!`
          : `AI đã dựng xong ${r.project.scenes.length} phân cảnh${note}. Sửa tiếp trên timeline nhé!`,
        'success',
      )
    } catch (e) {
      setLog((l) => [...l, { runId, stage: 'done', progress: -1, message: cleanError(e), level: 'error' }])
    } finally {
      setRunning(null)
    }
  }
  const hasScript = pasteMode ? scriptText.trim().length > 0 : Boolean(scriptPath)
  const quickLines = quickInfo?.script?.lines ?? 0
  const canRun =
    mode === 'project'
      ? Boolean(projectFolder && projScan && !projScanning && (scriptSrc === 'quick' ? quickLines > 0 : projScan.script))
      : mode === 'montage'
        ? folders.length + files.length > 0
        : hasScript
  // thẻ «AI hiểu được» theo nguồn kịch bản đang chọn (ô ghi nhanh: số câu / nguồn tiếng lấy từ ô đó)
  const hostFiles = projScan?.files.filter((f) => f.role === 'host').length ?? 0
  const shownScan: ProjectScanResult | null =
    projScan && scriptSrc === 'quick'
      ? {
          ...projScan,
          script: quickInfo?.script ?? null,
          speech: quickInfo?.speech ?? null,
          scriptCandidates: [],
          warnings: [
            ...projScan.warnings.filter((w) => !FILE_SCRIPT_WARN.test(w)),
            ...((quickInfo?.speech?.host ?? 0) > 0 && !hostFiles ? ['Có câu «Host:» nhưng chưa nhận ra file quay host nào — những câu đó AI sẽ đọc thay và đánh dấu «nên quay bổ sung».'] : []),
          ],
        }
      : projScan
  const stageLabel = mode === 'montage' ? MONTAGE_LABEL : STAGE_LABEL
  // nhiều clip quay có lời mà chưa bật nhận dạng giọng nói → AI không biết câu nào ở clip nào
  const talkingClips = voices.filter((v) => voiceInfo[v]?.isVideo && voiceInfo[v]?.hasAudio && (voiceInfo[v]?.speechRatio ?? 0) >= 0.05).length
  const needAsr = voiceMode === 'files' && arollOn && talkingClips >= 2 && settings?.providers.asr.type === 'none'
  useEffect(() => {
    if (needAsr && whisper === undefined) void api.ai.detectWhisper().then(setWhisper, () => setWhisper(null))
  }, [needAsr, whisper])
  const enableWhisper = async (): Promise<void> => {
    if (!settings || !whisper) return
    const { secrets: _has, ...cur } = settings
    void _has
    const r = await api.settings.update({ settings: { ...cur, providers: { ...cur.providers, asr: { type: 'whisper-cpp', binaryPath: whisper.binaryPath, modelPath: whisper.modelPath, language: 'vi' } } } })
    setSettings(r)
    editor().notify('Đã bật nhận dạng giọng nói (whisper.cpp) — AI sẽ chọn đúng câu, đúng lần quay theo kịch bản', 'success')
  }

  const modeBar = (
    <>
      <ClaudeConnect settings={settings} onChange={setSettings} compact={claudeReady(settings)} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '4px 0 10px' }}>
        <Segmented<DialogMode>
          value={mode}
          onChange={setMode}
          accent
          options={[
            { value: 'quick', label: 'Mẫu nhanh ⚡' },
            { value: 'project', label: 'Thư mục dự án' },
            { value: 'script', label: 'Kịch bản + media (nâng cao)' },
            { value: 'montage', label: 'Chỉ nhạc + video (montage)' },
          ]}
        />
        <span className="hint" style={{ margin: 0 }}>
          {mode === 'quick'
            ? 'Chọn kiểu edit, điền vài ô — app tự dựng và xuất hàng loạt.'
            : mode === 'montage'
              ? 'AI xem hiểu từng clip, chỉ giữ đúng giây đáng giá, cắt theo nhịp nhạc.'
              : mode === 'project'
                ? 'Chọn một thư mục — AI tự đọc kịch bản, nghe từng lần quay, nhìn hình và dựng 100%.'
                : 'Tự chọn kịch bản, media, voice từng thứ một.'}
        </span>
      </div>
    </>
  )
  if (mode === 'quick' && !running) return <TemplateDialog top={modeBar} onClose={close} />

  return (
    <Modal
      title="Dựng video bằng AI"
      icon={<Sparkles size={16} color="var(--accent)" />}
      onClose={close}
      width={820}
      footer={
        <>
          {running ? (
            <button className="btn" onClick={() => void api.ai.cancel(running)}>
              Huỷ
            </button>
          ) : (
            <button className="btn" onClick={close}>
              Đóng
            </button>
          )}
          <button className="btn primary" disabled={!canRun || Boolean(running) || Boolean(scanProg)} onClick={() => void run()}>
            <Sparkles size={14} /> {running ? 'Đang dựng…' : projScanning ? 'AI đang xem thư mục…' : scanProg ? 'Mắt Thần đang xem…' : mode === 'project' ? 'Dựng tự động' : 'Bắt đầu dựng'}
          </button>
        </>
      }
    >
      {modeBar}
      {mode === 'montage' && (
        <div className="step">
          <div className="step-num">1</div>
          <div>
            <h4>Nhạc & độ dài</h4>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                className="btn sm"
                disabled={!isDesktop}
                onClick={async () => {
                  const f = await api.dialog.openFiles({ title: 'Chọn file nhạc', filters: [{ name: 'Nhạc', extensions: MUSIC_EXTS }] })
                  if (f[0]) setMusicPath(f[0])
                }}
              >
                <Music size={13} /> Chọn file nhạc
              </button>
              <input className="input" style={{ width: 220, marginLeft: 'auto' }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Tên dự án" />
            </div>
            {musicPath ? <Chip path={musicPath} onRemove={() => setMusicPath(null)} /> : <div className="hint">Bỏ trống: tự lấy file nhạc trong thư mục media. Nhạc có giấy phép: tab Âm thanh → YouTube Audio Library / Pixabay.</div>}
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
              <span className="hint" style={{ margin: 0 }}>Độ dài</span>
              <Segmented<string> value={String(montageSec)} onChange={(v) => setMontageSec(Number(v))} options={DURATIONS.map((d) => ({ value: String(d), label: d ? `${d}s` : 'Tự động' }))} />
            </div>
            <input className="input" style={{ marginTop: 8 }} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Chủ đề (tuỳ chọn) — vd: nấu bò kho, review nồi chiên, du lịch Đà Lạt" />
            <div className="hint">Không cần ghi: AI tự xem clip để hiểu chủ đề. Ghi thêm giúp AI chọn đúng khoảnh khắc hơn.</div>
          </div>
        </div>
      )}
      {mode === 'project' && (
        <div className="step">
          <div className="step-num">1</div>
          <div>
            <h4>Thư mục dự án</h4>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button className="btn sm primary" disabled={projScanning} onClick={() => void pickProject()}>
                <FolderOpen size={13} /> Chọn thư mục dự án
              </button>
              <button className="btn sm" disabled={!isDesktop} onClick={() => void newStandard()} title="Tạo sẵn cây thư mục chuẩn NSV + kịch bản mẫu">
                <FolderPlus size={13} /> Tạo dự án chuẩn…
              </button>
              <button className="btn sm" disabled={!isDesktop} onClick={() => void saveTemplate()}>
                <FileSpreadsheet size={13} /> Tải kịch bản mẫu
              </button>
              <input className="input" style={{ width: 200, marginLeft: 'auto' }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Tên video" />
            </div>
            {projectFolder ? (
              <Chip
                path={projectFolder}
                onRemove={() => {
                  setProjectFolder(null)
                  setProjScan(null)
                  setScriptPick('')
                }}
              />
            ) : (
              <div className="hint">
                Một thư mục chứa: kịch bản (.xlsx/.docx), các file quay host, B-roll, ảnh sản phẩm, nhạc, clip mẫu. Thư mục lộn xộn (cả dự án Premiere) vẫn được — app tự bỏ qua file không phải source. Theo cây chuẩn NSV thì chắc chắn hơn: bấm «Tạo dự án chuẩn».
              </div>
            )}
            {projScanning && (
              <div className="aroll-box eye">
                <Loader2 size={13} className="spin" /> AI đang xem thư mục… <span className="hint">{projScanMsg}</span>
              </div>
            )}
            {projErr && <div className="aroll-box warn">{projErr}</div>}
            {shownScan && !projScanning && (
              <UnderstandCard
                scan={shownScan}
                scriptPick={scriptPick}
                claude={brainClaude && claudeReady(settings)}
                onScriptPick={(p) => {
                  setScriptPick(p)
                  void scanProject(shownScan.root, p || undefined)
                }}
                onRescan={() => void scanProject(shownScan.root, scriptPick || undefined)}
              />
            )}
            <div className="quick-box">
              <div className="quick-head">
                <PenLine size={14} color="var(--accent)" />
                <b>Kịch bản</b>
                <Segmented<'file' | 'quick'>
                  value={scriptSrc}
                  onChange={setScriptSrc}
                  options={[
                    { value: 'file', label: projScan?.script ? `File: ${baseName(projScan.script.path)}` : 'File trong thư mục' },
                    { value: 'quick', label: 'Ghi nhanh (không cần file)' },
                  ]}
                />
              </div>
              {scriptSrc === 'quick' ? (
                <>
                  <textarea className="input quick-text" rows={8} spellCheck={false} value={quickText} onChange={(e) => setQuickText(e.target.value)} placeholder={QUICK_PLACEHOLDER} />
                  <div className="hint">
                    {quickInfo?.script
                      ? [
                          `${quickInfo.script.scenes} cảnh`,
                          quickInfo.speech ? `${quickInfo.speech.vo} câu voice (AI đọc${quickInfo.speech.voiceFiles ? ' / file voice khớp' : ''})` : `${quickInfo.script.lines} câu`,
                          quickInfo.speech?.host ? `${quickInfo.speech.host} câu host` : '',
                          quickInfo.script.screenTexts ? `${quickInfo.script.screenTexts} chữ trên màn hình` : '',
                          quickInfo.estSec ? `~${Math.round(quickInfo.estSec)}s đọc` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : quickText.trim()
                        ? 'Chưa có câu nào để đọc — dòng «Chữ:» / «Hình:» chỉ là ghi chú, cần ít nhất một dòng lời.'
                        : 'Gõ lời voice: mỗi dòng một câu, AI đọc bằng giọng chọn bên dưới, hình lấy từ B-roll / ảnh sản phẩm trong thư mục.'}
                  </div>
                  <details className="quick-help">
                    <summary>Cách ghi</summary>
                    <div className="hint">
                      • Mỗi dòng = một câu <b>voice</b> (AI đọc; có file thu sẵn ở 03_Voice khớp lời thì dùng file đó).
                      <br />• Dòng trống = sang <b>cảnh mới</b>.
                      <br />• <b>Host:</b> ở đầu dòng = câu host nói trước máy (lấy từ file quay host; chưa quay thì AI đọc thay).
                      <br />• <b>Chữ:</b> = chữ trên màn hình của cảnh — <i>TIÊU ĐỀ: …</i>, <i>NHẤN MẠNH: …</i>, <i>GIÁ: 2.490K → 1.290K</i>, <i>MÃ: A-105</i>, <i>CTA: …</i>
                      <br />• <b>Hình:</b> = gợi ý hình cho cảnh (VD «cận sản phẩm, khói bốc lên») để AI chọn B-roll.
                    </div>
                  </details>
                  {!projectFolder && <div className="hint">Chọn thư mục dự án ở trên để AI lấy hình (B-roll, ảnh sản phẩm, file quay host) — nội dung đang gõ vẫn giữ nguyên.</div>}
                </>
              ) : !projectFolder ? (
                <div className="hint">App tự tìm file kịch bản (.xlsx/.docx) trong thư mục dự án. Chưa có file thì bấm «Ghi nhanh» để gõ lời voice ngay tại đây.</div>
              ) : (
                projScan && !projScan.script && !projScanning && <div className="hint">Thư mục chưa có file kịch bản — chọn «Ghi nhanh» để gõ lời voice ngay tại đây.</div>
              )}
              <div className="quick-label">
                Dặn AI cách edit <span className="hint">(không bắt buộc)</span>
              </div>
              <textarea
                className="input"
                rows={3}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="VD: kiểu tin nóng giật tít — mở bằng tít CHẤN ĐỘNG, nhạc sôi động, zoom vào sản phẩm khi nói giá, kết bằng logo."
              />
              <div className="hint">
                {brainClaude && claudeReady(settings)
                  ? 'Claude đạo diễn đọc và làm theo lời dặn (ưu tiên hơn quy tắc của kiểu edit); «Sửa bằng lời» sau khi dựng vẫn nhớ lời dặn này.'
                  : 'Lời dặn chỉ Claude đạo diễn làm theo — kết nối Claude để dùng (bộ não offline bỏ qua).'}
              </div>
            </div>
            {shownScan?.speech && !projScanning && (
              <div className="voice-ai-box">
                <Toggle checked={aiVoice} onChange={setAiVoice} label="Câu chưa có tiếng → AI đọc" />
                <div className="hint">
                  {aiVoice
                    ? 'Câu không có trong lần quay host hay file voice nào: AI đọc đúng chữ trong kịch bản, hình là B-roll. Câu host phải để AI đọc thay sẽ được đánh dấu «nên quay bổ sung». Voice đã tạo ở trang Kịch bản & Voice được dùng lại.'
                    : 'Tắt: câu chưa có tiếng chỉ có B-roll + chữ (tính thời lượng theo tốc độ đọc).'}
                </div>
                {aiVoice && (
                  <>
                    <VoicePicker
                      value={aiTts}
                      onChange={(v) => {
                        aiTtsTouched.current = true
                        setAiTts(v)
                      }}
                      options={voiceOpts}
                      compact
                    />
                    {shownScan.speech.aiTts && aiTts === shownScan.speech.aiTts && <div className="hint">Đã chọn sẵn giọng dùng lần trước của dự án: {ttsLabel(shownScan.speech.aiTts)}.</div>}
                    {voiceOpts && ttsProblem(effectiveTts(aiTts, voiceOpts), voiceOpts.keys, voiceOpts.system.length) && shownScan.speech.aiReady === 0 && (
                      <div className="hint">Chưa có giọng AI dùng được: câu thiếu tiếng sẽ chỉ có B-roll + chữ. Chọn «Giọng của máy» để dùng giọng miễn phí trên máy.</div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {mode === 'script' && (
      <div className="step">
        <div className="step-num">1</div>
        <div>
          <h4>Kịch bản</h4>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="btn sm" onClick={() => void pickScript()} disabled={!isDesktop}>
              <FileText size={13} /> Chọn file (.docx .xlsx .txt .md .srt)
            </button>
            <Toggle checked={pasteMode} onChange={setPasteMode} label="Dán nội dung" />
            <input className="input" style={{ width: 220, marginLeft: 'auto' }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Tên dự án" />
          </div>
          {!pasteMode && scriptPath && <Chip path={scriptPath} onRemove={() => setScriptPath(null)} />}
          {!pasteMode && variants.length > 1 && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
              <span className="hint" style={{ margin: 0 }}>File có {variants.length} kịch bản — dựng:</span>
              <select className="select" style={{ flex: 1 }} value={variant} onChange={(e) => setVariant(Number(e.target.value))}>
                {variants.map((v, i) => (
                  <option key={i} value={i}>
                    {v.title} · {v.scenes} phân cảnh
                  </option>
                ))}
              </select>
            </div>
          )}
          {!pasteMode && variants.length === 1 && <div className="hint">Kịch bản dạng bảng · {variants[0].scenes} phân cảnh</div>}
          {!pasteMode && variants[variant]?.columns && <ColumnsHint c={variants[variant].columns!} />}
          {pasteMode && (
            <textarea
              className="textarea"
              rows={6}
              style={{ marginTop: 8 }}
              value={scriptText}
              onChange={(e) => setScriptText(e.target.value)}
              placeholder={'# Mở đầu\n[FOOTAGE: drone bay qua biển lúc bình minh]\nChào mừng các bạn đến với…\n\n# Phần 2\nLời thoại tiếp theo… [TEXT: Chữ trên màn hình]'}
            />
          )}
        </div>
      </div>
      )}
      {mode !== 'project' && (
      <div className="step">
        <div className="step-num">2</div>
        <div>
          <h4>Media có sẵn trên máy</h4>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn sm"
              disabled={!isDesktop}
              onClick={async () => {
                const d = await api.dialog.openFolder({ title: 'Chọn thư mục media' })
                if (d && !folders.includes(d)) setFolders([...folders, d])
              }}
            >
              <FolderPlus size={13} /> Thêm thư mục
            </button>
            <button
              className="btn sm"
              disabled={!isDesktop}
              onClick={async () => {
                const f = await api.dialog.openFiles({ title: 'Chọn file media', multi: true, filters: [{ name: 'Media', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'jpg', 'jpeg', 'png', 'webp', 'mp3', 'wav', 'm4a'] }] })
                setFiles([...new Set([...files, ...f])])
              }}
            >
              <Plus size={13} /> Thêm file
            </button>
          </div>
          <div style={{ marginTop: 6 }}>
            {folders.map((f) => (
              <Chip key={f} path={f} onRemove={() => setFolders(folders.filter((x) => x !== f))} />
            ))}
            {files.map((f) => (
              <Chip key={f} path={f} onRemove={() => setFiles(files.filter((x) => x !== f))} />
            ))}
          </div>
          <div className="hint">
            {mode === 'montage'
              ? 'Thêm các clip quay thô (quay dư thoải mái) — AI chỉ lấy đúng giây có hành động, ví dụ lúc thả đồ ăn vào nồi, phần còn lại tự cắt bỏ.'
              : 'Đặt tên file/thư mục có nghĩa (vd: "bien-hoang-hon.mp4", "nhac-nen/…") để AI khớp hình với kịch bản tốt hơn. Nhạc nền: file audio trong thư mục media.'}
          </div>
        </div>
      </div>
      )}
      {mode === 'script' && (
      <div className="step">
        <div className="step-num">3</div>
        <div>
          <h4>Voice</h4>
          <Segmented<VoiceMode>
            value={voiceMode}
            onChange={(m) => {
              voiceTouched.current = true
              setVoiceMode(m)
            }}
            options={[
              { value: 'files', label: 'Có file voice' },
              { value: 'tts', label: 'AI đọc (TTS)' },
              { value: 'estimate', label: 'Chưa có — ước lượng' },
            ]}
          />
          {scanProg && (
            <div className="aroll-box eye">
              <Loader2 size={13} className="spin" /> Mắt Thần đang xem clip trong media{scanProg.total ? ` ${scanProg.done}/${scanProg.total}` : '…'} — tìm clip người nói để dùng làm voice + hình
              <button
                className="btn sm"
                style={{ marginLeft: 8 }}
                onClick={() => {
                  voiceTouched.current = true
                  setScanProg(null)
                }}
              >
                Bỏ qua
              </button>
            </div>
          )}
          {!scanProg && scan && (scan.talking.length > 0 || scan.edited.length > 0) && (
            <div className="aroll-box eye">
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <Eye size={15} color="var(--accent)" style={{ flex: '0 0 auto', marginTop: 2 }} />
                <div style={{ flex: 1 }}>
                  {scan.talking.length > 0 ? (
                    <>
                      <b>Mắt Thần thấy {scan.talking.length} clip người nói trong media</b>
                      <div className="hint" style={{ marginTop: 2 }}>
                        {autoVoices.length
                          ? 'Đã dùng làm voice + hình người nói (A-roll): AI nghe lời trong clip, chọn đúng câu theo cột lời thoại — không dùng giọng AI đọc kịch bản.'
                          : 'Bấm "Dùng làm voice" để lấy lời nói và hình người nói trong các clip này thay cho giọng AI đọc.'}
                        {scan.edited.length > 0 && ` Bỏ qua ${scan.edited.length} video đã dựng sẵn (nhiều điểm cắt).`}
                        {!scan.native && ' Máy này chỉ nghe tiếng nói — Mắt Thần nhìn hình (mặt người, chữ) có trên macOS.'}
                      </div>
                    </>
                  ) : (
                    <div className="hint" style={{ margin: 0 }}>Mắt Thần: không thấy clip người nói; bỏ qua {scan.edited.length} video đã dựng sẵn.</div>
                  )}
                </div>
                {scan.talking.length > 0 &&
                  (autoVoices.length ? (
                    <button
                      className="btn sm"
                      onClick={() => {
                        voiceTouched.current = true
                        setVoices((cur) => cur.filter((v) => !autoVoices.includes(v)))
                        setAutoVoices([])
                      }}
                    >
                      Không dùng
                    </button>
                  ) : (
                    <button
                      className="btn sm primary"
                      onClick={() => {
                        const add = scan.talking.map((x) => x.path)
                        setVoices((cur) => [...new Set([...cur, ...add])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))
                        setAutoVoices(add)
                        setVoiceMode('files')
                      }}
                    >
                      Dùng làm voice
                    </button>
                  ))}
              </div>
            </div>
          )}
          {voiceMode === 'files' && (
            <div style={{ marginTop: 8 }}>
              <button
                className="btn sm"
                disabled={!isDesktop}
                onClick={async () => {
                  const f = await api.dialog.openFiles({ title: 'Chọn file voice hoặc video có giọng nói', multi: true, filters: [{ name: 'Âm thanh / video có giọng', extensions: VOICE_EXTS }] })
                  if (f.length) voiceTouched.current = true
                  setVoices([...new Set([...voices, ...f])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))
                }}
              >
                <Mic size={13} /> Chọn file voice / video có giọng
              </button>
              <div>
                {voices.map((f) => (
                  <VoiceChip key={f} path={f} info={voiceInfo[f]} onRemove={() => {
                      voiceTouched.current = true
                      setVoices(voices.filter((x) => x !== f))
                    }} />
                ))}
              </div>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 6 }}>
                <Toggle checked={cleanVoice} onChange={setCleanVoice} label="Làm sạch giọng (lọc ồn, cân âm lượng)" />
                <Toggle checked={compactPauses} onChange={setCompactPauses} label="Rút gọn khoảng lặng dài" />
              </div>
              {needAsr && (
                <div className="aroll-box warn">
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                    <AlertTriangle size={15} color="var(--warn)" style={{ flex: '0 0 auto', marginTop: 2 }} />
                    <div>
                      <b>Nên bật nhận dạng giọng nói</b>
                      <div className="hint" style={{ marginTop: 2 }}>
                        Bạn thêm {talkingClips} clip có lời nhưng chưa bật nhận dạng giọng nói, nên AI không biết câu nào nằm ở clip nào và sẽ ghép các clip theo thứ tự tên file (kể cả lần quay hỏng, quay lại). Bật để AI chọn đúng câu, đúng lần quay tốt nhất theo kịch bản.
                      </div>
                      {whisper ? (
                        <button className="btn sm primary" style={{ marginTop: 6 }} onClick={() => void enableWhisper()}>
                          Bật whisper.cpp (đã có trên máy)
                        </button>
                      ) : whisper === null ? (
                        <div className="hint">Chưa thấy whisper.cpp trên máy — cài rồi chọn trong Cài đặt AI → Nhận dạng giọng nói.</div>
                      ) : null}
                    </div>
                  </div>
                </div>
              )}
              {hasVideoVoice && (
                <div className="aroll-box">
                  <Toggle checked={arollOn} onChange={setArollOn} label="Dùng luôn HÌNH người nói làm cảnh chính (A-roll)" />
                  <div className="hint">
                    {arollOn
                      ? 'AI cắt các khoảng lặng ở cả hình lẫn tiếng (luôn khớp miệng), zoom xen kẽ ở chỗ cắt cho đỡ giật, rồi chèn B-roll minh hoạ đè lên đúng chỗ kịch bản nhắc tới. Mỗi đoạn nói là một clip trên track chính — sửa tay như CapCut.'
                      : 'Chỉ lấy giọng từ video; hình ảnh do AI chọn từ thư mục media / footage.'}
                  </div>
                </div>
              )}
            </div>
          )}
          <div className="hint" style={{ marginTop: 6 }}>
            {voiceMode === 'files' && 'Thêm file ghi âm hoặc VIDEO bạn tự quay — app tự nhận diện và tách giọng. Cột lời thoại của kịch bản chỉ dùng để chọn đúng câu nói và làm phụ đề, không đọc thành giọng AI.'}
            {voiceMode === 'tts' && 'AI đọc cột lời thoại thành giọng nói (TTS trong Cài đặt AI). Chỉ chọn khi KHÔNG có clip người nói — các cột hình ảnh/diễn xuất/text không bao giờ bị đọc.'}
            {voiceMode === 'estimate' && 'Thời lượng ước theo tốc độ đọc; thêm voice sau, timeline tự căn nhịp lại.'} Thời lượng video luôn theo voice/kịch bản — không giới hạn cứng.
          </div>
        </div>
      </div>
      )}
      <div className="step">
        <div className="step-num">{mode === 'project' ? 2 : mode === 'montage' ? 3 : 4}</div>
        <div>
          <h4>Kiểu edit & định dạng</h4>
          <div className="cols-2">
            <select className="select" value={style?.id} onChange={(e) => setStyleId(e.target.value)}>
              {styles.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (v{s.version})
                </option>
              ))}
            </select>
            <Segmented<AspectRatio>
              value={ar}
              onChange={setAr}
              accent
              options={(Object.keys(ASPECT_PRESETS) as AspectRatio[]).map((a) => ({ value: a, label: `${a} · ${ASPECT_PRESETS[a].platform.split(' ')[0]}` }))}
            />
          </div>
          <div className="hint" style={{ margin: '6px 0' }}>{style?.description}</div>
          <div className="cols-2" style={{ margin: '8px 0' }}>
            <select className="select" value={brandId} onChange={(e) => setBrandId(e.target.value)} title="Bộ nhận diện: phông, màu, logo, hotline, quy tắc guideline">
              <option value="">Không dùng bộ nhận diện thương hiệu</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  Thương hiệu: {b.name}
                </option>
              ))}
            </select>
            {mode === 'project' ? (
              <Toggle
                checked={brainClaude && claudeReady(settings)}
                disabled={!claudeReady(settings)}
                onChange={setBrainClaude}
                label={claudeReady(settings) ? 'Claude đạo diễn (đọc hiểu, nhìn hình thật, tự kiểm tra bản dựng)' : 'Kết nối Claude để AI nhìn hình & tư duy (không có: bộ não offline)'}
              />
            ) : mode === 'script' ? (
              <Toggle
                checked={direct && claudeReady(settings)}
                disabled={!claudeReady(settings)}
                onChange={setDirect}
                label="Claude đạo diễn toàn bộ (chữ, sticker, chuyển cảnh, màu, lời kêu gọi)"
              />
            ) : (
              <Toggle
                checked={montageClaude && claudeReady(settings)}
                disabled={!claudeReady(settings)}
                onChange={setMontageClaude}
                label={claudeReady(settings) ? 'Claude xem & hiểu từng clip, chọn khoảnh khắc, lên mạch kể' : 'Kết nối Claude để AI xem hiểu clip (không có: chọn theo chuyển động)'}
              />
            )}
          </div>
          {mode === 'montage' && (
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
              <Toggle checked={montageTitle} onChange={setMontageTitle} label="Chữ mở đầu & lời kêu gọi cuối" />
              <Toggle checked={montageSfx} onChange={setMontageSfx} label="Whoosh ở chuyển cảnh" />
              <Toggle checked={keepAudio} onChange={setKeepAudio} label="Giữ tiếng gốc của clip (nhỏ dưới nhạc)" />
            </div>
          )}
          {mode === 'script' && (
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            <Toggle checked={useLlm} onChange={setUseLlm} label="AI đọc hiểu kịch bản (LLM)" />
            <Toggle checked={genFootage} onChange={setGenFootage} label="Tự tạo/tìm footage khi thiếu hoặc kịch bản yêu cầu" />
            <Toggle checked={useVision} onChange={setUseVision} label="AI thị giác xem nội dung media" />
            <Toggle checked={smartSegments} onChange={setSmartSegments} label="Chọn đoạn đẹp trong video dài" />
          </div>
          )}
          {mode === 'script' && style?.pacing.beatSync && <div className="hint" style={{ marginTop: 6 }}>Kiểu edit này cắt cảnh theo nhịp nhạc nền (nếu có file nhạc trong thư mục media).</div>}
        </div>
      </div>
      {(running || log.length > 0) && (
        <div ref={progressRef}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
            <b>{running ? stageLabel[log[log.length - 1]?.stage ?? 'ingest'] ?? 'Đang xử lý' : 'Nhật ký'}</b>
            <span className="timecode">{Math.round(progress * 100)}%</span>
          </div>
          <div className="progress">
            <div style={{ width: `${progress * 100}%` }} />
          </div>
          <div className="log" ref={logRef} style={{ marginTop: 8 }}>
            {log.map((l, i) => (
              <div key={i} className={l.level}>
                <span className="stage">[{stageLabel[l.stage] ?? l.stage}]</span> {l.message}
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  )
}
