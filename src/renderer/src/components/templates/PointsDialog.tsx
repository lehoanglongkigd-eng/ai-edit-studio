/**
 * MẪU NHANH theo ý (0.10) — Kiến thức · Beauty: chọn thư mục + ghi chủ đề → Claude viết kịch bản khớp footage (hoặc tự ghi
 * từng ý), app ghép cảnh cho từng ý, ý thiếu cảnh thì dùng thẻ chữ app vẽ (miễn phí) / cảnh khác / cảnh AI (khi chọn).
 */
import { AlertTriangle, FileText, FolderOpen, FolderPlus, Loader2, Music, NotebookPen, Plus, Settings2, Sparkles, X, Zap } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ASPECT_PRESETS } from '@shared/aspect'
import { MOODS } from '@shared/music-mood'
import type { CapcutStyle } from '@shared/capcut-style'
import type { AspectRatio } from '@shared/schema/project'
import type { PublicSettings } from '@shared/schema/settings'
import { riskyClaims } from '@shared/templates/claims'
import { templateLabel, type PointKind } from '@shared/templates/job'
import { estimateSpeechSec } from '@shared/templates/timing'
import { EMOTIONS } from '@shared/tts-voices'
import { api, cleanError, isDesktop } from '../../api'
import { aiFootageSources } from '@shared/ai-sources'
import { editor } from '../../store/editor'
import { useJobs } from '../../store/jobs'
import { useLibrary } from '../../store/library'
import { AI_MODAL, AI_TITLE, AI_WIDTH } from '../ai/AiTabs'
import { OutputTarget, safeFile } from '../OutputTarget'
import { ThumbNote } from '../ThumbNote'
import { Modal, Segmented, Toggle } from '../ui'
import { stopPlayback, useVoiceOptions } from '../VoicePicker'
import { VoiceSource } from './VoiceSource'
import { ElevenVoices } from './ElevenVoices'
import { SourceFilter } from './SourceFilter'
import { TakeTopics } from './TakeTopics'
import { blankRow, buildPointsJob, emptyPoints, filledRows, pointsProblems, pointsTakesFrom, pointsTopics, type PointRow, type PointsDraft } from './points-form'
import { WordingNotes } from './WordingNotes'

const MUSIC_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus']
const SECS = [20, 30, 40, 60, 90]
const COUNTS = [1, 2, 3, 5]
const MAX_POINTS = 7

const draftKey = (kind: PointKind): string => `nsv.quick.${kind}.v1`

function loadDraft(kind: PointKind): PointsDraft {
  try {
    const raw = localStorage.getItem(draftKey(kind))
    // «tạo bằng AI» tốn phí → không nhớ giữa các lần mở
    if (raw) return { ...emptyPoints(kind), ...(JSON.parse(raw) as Partial<PointsDraft>), missing: 'card' }
  } catch {
    // nháp hỏng → mở form trống
  }
  return emptyPoints(kind)
}

const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
export function PointsDialog({ kind, top, kinds, onClose }: { kind: PointKind; top: ReactNode; kinds: ReactNode; onClose(): void }) {
  const [d, setD] = useState<PointsDraft>(() => loadDraft(kind))
  const set = <K extends keyof PointsDraft>(k: K, v: PointsDraft[K]): void => setD((x) => ({ ...x, [k]: v }))
  const setRow = (i: number, patch: Partial<PointRow>): void => set('rows', d.rows.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  const [scan, setScan] = useState<Record<string, string>>({})
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [sending, setSending] = useState(false)
  const voiceOptions = useVoiceOptions()
  const brands = useLibrary((s) => s.brands)
  const [styles, setStyles] = useState<CapcutStyle[]>([])
  const hasClaude = settings ? settings.secrets.anthropic : true
  const aiSources = aiFootageSources(settings)
  const label = templateLabel(kind)
  const beauty = kind === 'beauty'

  useEffect(() => {
    try {
      localStorage.setItem(draftKey(kind), JSON.stringify(d))
    } catch {
      // không lưu được nháp → bỏ qua
    }
  }, [kind, d])
  useEffect(() => {
    void api.settings.get().then(setSettings, () => undefined)
    void api.capcut.styles().then(setStyles, () => undefined)
    return () => stopPlayback()
  }, [])
  useEffect(() => {
    for (const f of d.folders) {
      if (scan[f] !== undefined) continue
      setScan((s) => ({ ...s, [f]: 'đang đọc…' }))
      void api.jobs.scanSource(f).then(
        (r) => setScan((s) => ({ ...s, [f]: `${r.totals.video} video (${Math.round(r.totals.durationSec)}s)${r.totals.image ? ` · ${r.totals.image} ảnh` : ''}` })),
        (e) => setScan((s) => ({ ...s, [f]: cleanError(e) })),
      )
    }
  }, [d.folders, scan])

  const topicsFrom = pointsTakesFrom(d, hasClaude)
  const problems = useMemo(() => pointsProblems(kind, d, hasClaude), [kind, d, hasClaude])
  const spoken = [d.hook, ...filledRows(d.rows).map((r) => r.say), d.ending].join(' ').trim()
  const risky = beauty && d.mode === 'manual' ? riskyClaims([spoken, d.hookTitle, ...d.rows.map((r) => r.title)].join('\n')) : []

  const addFolder = async (): Promise<void> => {
    const f = await api.dialog.openFolder({ title: 'Chọn thư mục source (clip quay, B-roll, ảnh, nhạc)' })
    if (f && !d.folders.includes(f)) set('folders', [...d.folders, f])
  }
  const factsFromFile = async (): Promise<void> => {
    try {
      const [f] = await api.dialog.openFiles({ title: 'Chọn file thông tin sản phẩm', filters: [{ name: 'Văn bản', extensions: ['docx', 'xlsx', 'txt', 'md', 'csv'] }] })
      if (!f) return
      const text = (await api.jobs.readText(f)).trim()
      setD((x) => ({ ...x, facts: [x.facts.trim(), text].filter(Boolean).join('\n').slice(0, 6000) }))
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  const submit = async (): Promise<void> => {
    setSending(true)
    try {
      const job = buildPointsJob(kind, d)
      useJobs.getState().upsert(await api.jobs.submit(job))
      useJobs.getState().setOpen(true)
      editor().notify(`Đã xếp hàng ${d.count} video «${job.name}» — xem tiến độ ở nút Job trên thanh trên.`, 'success')
      onClose()
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setSending(false)
    }
  }
  const file = safeFile(d.name.trim() || label)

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
          <button className="btn primary" disabled={problems.length > 0 || sending} onClick={() => void submit()}>
            {sending ? <Loader2 size={14} className="spin" /> : <Zap size={14} />} Dựng {d.count} video{d.exportOn ? ' + xuất MP4' : ''}
          </button>
        </>
      }
    >
      {top}
      {kinds}

      <OutputTarget
        name={d.name}
        onName={(v) => set('name', v)}
        dir={d.outDir}
        onDir={(v) => set('outDir', v)}
        placeholder={label}
        defaultLabel="Phim / NSV Edit"
        defaultTitle="Thư mục mặc định: Phim/NSV Edit (đổi trong Cài đặt)"
        result={d.exportOn ? `→ ${d.outDir ? base(d.outDir) : 'Phim / NSV Edit'} / ${file}-<ngày giờ> / ${file}_v1${d.count > 1 ? `…_v${d.count}` : ''}.mp4` : 'Đang tắt «Tự xuất MP4» (bước 5) → chỉ lưu dự án, xuất tay sau.'}
      />

      <div className="step">
        <div className="step-num">1</div>
        <div>
          <h4>Source & số video</h4>
          <button className="btn sm primary" disabled={!isDesktop} onClick={() => void addFolder()}>
            {d.folders.length ? <FolderPlus size={13} /> : <FolderOpen size={13} />} {d.folders.length ? 'Thêm thư mục' : 'Chọn thư mục source'}
          </button>
          {d.folders.map((f) => (
            <div key={f} className="path-chip" title={f} style={{ marginTop: 6, marginRight: 6 }}>
              <FolderOpen size={12} /> {base(f)}
              <span className="hint" style={{ margin: 0 }}>· {scan[f] ?? 'đang đọc…'}</span>
              <button className="icon-btn" title="Bỏ thư mục" onClick={() => set('folders', d.folders.filter((x) => x !== f))}>
                <X size={11} />
              </button>
            </div>
          ))}
          <div className="hint">App tự xem hiểu từng clip rồi ghép vào đúng ý. Có sẵn file nhạc trong thư mục thì dùng luôn bài đó.</div>
          {d.folders.length ? <SourceFilter folders={d.folders} hook={[d.topic || d.hook, ...pointsTopics(d)].filter(Boolean).join('. ')} value={d.excludeFiles} onChange={(v) => set('excludeFiles', v)} /> : null}
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
            <span className="hint" style={{ margin: 0 }}>Số video</span>
            <Segmented<string> value={String(d.count)} onChange={(v) => set('count', Number(v))} options={[...new Set([...COUNTS, d.count])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: String(n) }))} />
            <span className="hint" style={{ margin: 0 }}>Khung</span>
            <Segmented<AspectRatio> value={d.aspect} onChange={(v) => set('aspect', v)} options={(Object.keys(ASPECT_PRESETS) as AspectRatio[]).map((a) => ({ value: a, label: ASPECT_PRESETS[a].label }))} />
            <span className="hint" style={{ margin: 0 }}>Màu</span>
            <Segmented<PointsDraft['colorMode']>
              value={d.colorMode}
              onChange={(v) => set('colorMode', v)}
              options={[
                { value: 'original', label: 'Giữ màu gốc' },
                { value: 'auto', label: 'Tự cân (an toàn)' },
              ]}
            />
          </div>
          {d.count > 1 && d.mode === 'manual' && (
            <div style={{ marginTop: 8 }}>
              <Segmented<'vary' | 'same'>
                value={d.same ? 'same' : 'vary'}
                onChange={(v) => set('same', v === 'same')}
                options={[
                  { value: 'vary', label: 'Mỗi video một bài khác' },
                  { value: 'same', label: 'Cùng đọc bài tự ghi' },
                ]}
              />
            </div>
          )}
          {d.count > 1 && (
            <div className="hint">
              {d.mode === 'ai'
                ? 'Mỗi video một kịch bản riêng: góc kể, câu mở đầu, lời đọc và tít đều khác nhau.'
                : d.same
                  ? `Cả ${d.count} video đọc y nguyên bài bạn ghi, chỉ khác cảnh và nhạc.`
                  : hasClaude
                    ? 'Video 1 đọc đúng bài bạn ghi. Từ video 2, Claude viết bài khác hẳn: câu mở đầu, lời đọc, tít.'
                    : `Chưa kết nối Claude nên cả ${d.count} video đọc chung bài bạn ghi.`}
              {!(d.mode === 'manual' && d.same) && ' Mỗi bài một lượt tạo giọng.'}
            </div>
          )}
        </div>
      </div>

      <div className="step">
        <div className="step-num">2</div>
        <div>
          <h4>Chủ đề & kịch bản</h4>
          <input
            className="input"
            style={{ width: '100%' }}
            maxLength={400}
            value={d.topic}
            onChange={(e) => set('topic', e.target.value)}
            aria-label="Chủ đề"
            placeholder={`${topicsFrom === null ? 'Chủ đề' : 'Chủ đề chung của các video'} — VD: ${beauty ? 'Sấy tóc 3 bước cho tóc bồng tự nhiên' : '3 lỗi khiến đồ chiên bị khô'}`}
          />
          {topicsFrom !== null && <TakeTopics kind={kind} count={d.count} from={topicsFrom} value={d.takes} onChange={(v) => set('takes', v)} />}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
            <span className="hint" style={{ margin: 0, flex: 1 }}>
              <b>Thông tin thật</b> — thông số, công dụng của sản phẩm. Claude chỉ dùng con số có ở đây.
            </span>
            <button className="btn sm ghost" disabled={!isDesktop} onClick={() => void factsFromFile()} title="Word, Excel hoặc txt — lấy tối đa 4000 ký tự mỗi file">
              <FileText size={12} /> Lấy từ file…
            </button>
          </div>
          <textarea className="textarea" rows={3} maxLength={6000} value={d.facts} onChange={(e) => set('facts', e.target.value)} aria-label="Thông tin thật" placeholder={beauty ? 'VD: Máy sấy tóc A-033, 1600W, 3 mức nhiệt, có đầu sấy tạo kiểu' : 'VD: Nồi chiên không dầu dung tích 6 lít, hẹn giờ tối đa 60 phút'} />
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
            <Segmented<PointsDraft['mode']>
              value={d.mode}
              onChange={(v) => set('mode', v)}
              accent
              options={[
                { value: 'ai', label: 'Claude viết kịch bản' },
                { value: 'manual', label: 'Tự ghi' },
              ]}
            />
            {d.mode === 'ai' && (
              <>
                <span className="hint" style={{ margin: 0 }}>Dài khoảng</span>
                <Segmented<string> value={String(d.durationSec)} onChange={(v) => set('durationSec', Number(v))} options={[...new Set([...SECS, d.durationSec])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: `${n}s` }))} />
              </>
            )}
          </div>
          {d.mode === 'ai' ? (
            <div className="hint">
              {hasClaude ? 'Claude xem footage rồi viết lời mở đầu, 3–5 ý (mỗi ý một tít) và lời kết, ưu tiên ý nào có cảnh quay đúng việc đó.' : 'Chưa kết nối Claude → chọn «Tự ghi», hoặc kết nối trong Cài đặt.'}
              {!hasClaude && (
                <button className="btn sm ghost" style={{ marginLeft: 6 }} onClick={() => editor().openSettings('ai')}>
                  <Settings2 size={12} /> Kết nối Claude
                </button>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 220px', gap: 8 }}>
                <textarea className="textarea" rows={2} maxLength={400} value={d.hook} onChange={(e) => set('hook', e.target.value)} aria-label="Lời mở đầu" placeholder="Lời mở đầu — VD: Đồ chiên lúc nào cũng khô? Bạn đang mắc ba lỗi này." />
                <input className="input" maxLength={60} value={d.hookTitle} onChange={(e) => set('hookTitle', e.target.value)} aria-label="Tít mở đầu" placeholder="Tít mở đầu (trống = tự rút)" />
              </div>
              {d.rows.map((r, i) => (
                <div key={i} className="qt-point">
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <b style={{ width: 34 }}>Ý {i + 1}</b>
                    <input className="input" style={{ width: 120 }} maxLength={24} value={r.label} onChange={(e) => setRow(i, { label: e.target.value })} aria-label={`Nhãn ý ${i + 1}`} placeholder={beauty ? `Bước ${i + 1}` : `Lỗi ${i + 1}`} />
                    <input className="input" style={{ flex: 1 }} maxLength={60} value={r.title} onChange={(e) => setRow(i, { title: e.target.value })} aria-label={`Tít ý ${i + 1}`} placeholder="Tít ngắn trên hình" />
                    <button className="icon-btn" title="Bỏ ý này" disabled={d.rows.length <= 1} onClick={() => set('rows', d.rows.filter((_, k) => k !== i))}>
                      <X size={12} />
                    </button>
                  </div>
                  <textarea className="textarea" rows={2} maxLength={700} value={r.say} onChange={(e) => setRow(i, { say: e.target.value })} aria-label={`Lời đọc ý ${i + 1}`} placeholder="Lời đọc của ý này" />
                </div>
              ))}
              {d.rows.length < MAX_POINTS && (
                <button className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => set('rows', [...d.rows, blankRow()])}>
                  <Plus size={12} /> Thêm ý
                </button>
              )}
              <input className="input" maxLength={400} value={d.ending} onChange={(e) => set('ending', e.target.value)} aria-label="Lời kết" placeholder="Lời kết (bỏ trống = không có)" />
              <div className="hint" style={{ margin: 0 }}>{spoken ? `Đọc khoảng ${Math.round(estimateSpeechSec(spoken))} giây. ` : ''}Lời giữ nguyên chữ bạn ghi; {hasClaude ? 'Claude chỉ ghép cảnh cho từng ý.' : 'cảnh ghép theo tên file.'}</div>
            </div>
          )}
          {risky.length > 0 && (
            <div className="hint qt-problem">
              <AlertTriangle size={12} /> Chữ dễ bị coi là quảng cáo quá mức: {risky.map((x) => `«${x}»`).join(', ')} — nên đổi.
            </div>
          )}
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' }}>
            <span className="hint" style={{ margin: 0 }}>Ý không có cảnh</span>
            <Segmented<PointsDraft['missing']>
              value={d.missing}
              onChange={(v) => set('missing', v)}
              options={[
                { value: 'card', label: 'Thẻ chữ' },
                { value: 'reuse', label: 'Dùng cảnh khác' },
                { value: 'ai', label: 'Tạo bằng AI (tốn phí)' },
              ]}
            />
          </div>
          <div className="hint">
            {d.missing === 'card' && 'App tự vẽ nền màu, tít nằm giữa, không tốn phí. Thiếu cảnh từ hai ý trở lên thì lấy cảnh gần nhất cùng câu chuyện.'}
            {d.missing === 'reuse' && 'Lấy cảnh gần nhất trong thư mục, có thể không đúng việc đang nói.'}
            {d.missing === 'ai' && (aiSources.length ? `Tạo bằng: ${aiSources.join(', ')} — tính tiền vào tài khoản của bạn. Lỗi thì dùng thẻ chữ.` : 'Chưa bật nguồn tạo cảnh nào → sẽ dùng thẻ chữ.')}
            {d.missing === 'ai' && !aiSources.length && (
              <button className="btn sm ghost" style={{ marginLeft: 6 }} onClick={() => editor().openSettings('media')}>
                <Settings2 size={12} /> Bật Seedance / ảnh AI
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="step">
        <div className="step-num">3</div>
        <div>
          <h4>Giọng đọc & nhạc</h4>
          <VoiceSource value={d.voice} onChange={(v) => set('voice', v)} options={voiceOptions} sample={d.hook || d.topic} emotion={d.emotion} ask />
          {d.voice?.type === 'elevenlabs' && <ElevenVoices value={d.voice} onChange={(v) => set('voice', v)} />}
          <div className="chip-set" style={{ marginTop: 6 }}>
            <span className="hint" style={{ margin: '0 6px 0 0' }}>Cảm xúc</span>
            <button className={`chip-toggle ${d.emotion === 'auto' ? 'on' : ''}`} onClick={() => set('emotion', 'auto')}>
              Tự động
            </button>
            {EMOTIONS.map((e) => (
              <button key={e.id} className={`chip-toggle ${d.emotion === e.id ? 'on' : ''}`} title={e.hint} onClick={() => set('emotion', e.id)}>
                {e.label}
              </button>
            ))}
          </div>
          <div style={{ marginTop: 8 }}>
            <Toggle checked={d.subtitles} onChange={(v) => set('subtitles', v)} label="Phụ đề cho lời đọc" />
            <Toggle checked={d.transitions} onChange={(v) => set('transitions', v)} label="Chuyển cảnh khi sang ý mới (sang CapCut thành chuyển cảnh bạn hay dùng)" />
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
            <span className="hint" style={{ margin: 0 }}>Chữ trên hình</span>
            <Segmented<PointsDraft['textLook']>
              value={d.textLook === 'sample' && !d.styleId ? 'auto' : d.textLook}
              onChange={(v) => set('textLook', v)}
              options={[
                { value: 'auto', label: 'Tự chọn' },
                { value: 'box', label: 'Hộp chữ' },
                { value: 'slim', label: 'Chữ gọn' },
                ...(d.styleId ? [{ value: 'sample' as const, label: 'Như mẫu' }] : []),
              ]}
            />
          </div>
          <div className="qt-moods">
            <span className="hint" style={{ margin: '0 6px 0 0' }}>
              <Music size={11} /> Mood nhạc
            </span>
            <button className={`qt-mood ${d.mood === 'auto' ? 'on' : ''}`} onClick={() => set('mood', 'auto')}>
              Tự động
              <span>{hasClaude ? 'Claude chọn' : 'đoán theo lời'}</span>
            </button>
            {MOODS.map((m) => (
              <button key={m.id} className={`qt-mood ${d.mood === m.id ? 'on' : ''}`} title={m.hint} onClick={() => set('mood', m.id)}>
                {m.label}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}>
            {d.musicPath && (
              <span className="path-chip" title={d.musicPath}>
                <Music size={12} /> {base(d.musicPath)}
                <button className="icon-btn" title="Bỏ — app tự chọn" onClick={() => set('musicPath', null)}>
                  <X size={11} />
                </button>
              </span>
            )}
            <button
              className="btn sm ghost"
              disabled={!isDesktop}
              onClick={async () => {
                const [f] = await api.dialog.openFiles({ title: 'Chọn bài nhạc', filters: [{ name: 'Nhạc', extensions: MUSIC_EXTS }] })
                if (f) set('musicPath', f)
              }}
            >
              Chọn bài cụ thể…
            </button>
          </div>
        </div>
      </div>

      <div className="step">
        <div className="step-num">4</div>
        <div>
          <h4>
            <NotebookPen size={13} /> Ghi chú khi dựng
          </h4>
          <textarea className="textarea" rows={2} maxLength={1000} value={d.notes} onChange={(e) => set('notes', e.target.value)} aria-label="Ghi chú khi dựng" placeholder="VD: Nhịp chậm, ít hiệu ứng. Nhấn vào phần vệ sinh máy." />
          <WordingNotes value={d} onChange={(patch) => setD((x) => ({ ...x, ...patch }))} />
        </div>
      </div>

      <div className="step">
        <div className="step-num">5</div>
        <div>
          <h4>Kết & xuất</h4>
          <Toggle checked={d.ctaOn} onChange={(v) => set('ctaOn', v)} label="Thêm câu chốt trên hình" />
          {d.ctaOn && <input className="input" style={{ width: 260, marginTop: 6, display: 'block' }} maxLength={80} value={d.ctaText} onChange={(e) => set('ctaText', e.target.value)} aria-label="Câu chốt" />}
          {brands.length > 0 && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
              <span className="hint" style={{ margin: 0 }}>Thương hiệu</span>
              <select className="select" value={d.brandId ?? ''} onChange={(e) => set('brandId', e.target.value || null)}>
                <option value="">Không</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {styles.length > 0 && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
              <span className="hint" style={{ margin: 0 }}>Mẫu của tôi</span>
              <select className="select" aria-label="Mẫu của tôi" value={d.styleId ?? ''} onChange={(e) => set('styleId', e.target.value || null)}>
                <option value="">Không dùng</option>
                {styles.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div style={{ marginTop: 10 }}>
            <Toggle checked={d.capcutOn} onChange={(v) => set('capcutOn', v)} label="Dựng xong tự đưa sang CapCut" />
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}>
            <Toggle checked={d.exportOn} onChange={(v) => set('exportOn', v)} label="Tự xuất MP4" />
            {d.exportOn && (
              <Segmented<PointsDraft['quality']>
                value={d.quality}
                onChange={(v) => set('quality', v)}
                options={[
                  { value: 'draft', label: 'Nháp' },
                  { value: 'standard', label: 'Chuẩn' },
                  { value: 'high', label: 'Cao' },
                ]}
              />
            )}
          </div>
          {d.exportOn && (
            <div style={{ marginTop: 10 }}>
              <Toggle checked={d.thumbOn} onChange={(v) => set('thumbOn', v)} label="Tạo thumbnail (mỗi bản một ảnh)" />
              {d.thumbOn && (
                <div style={{ marginTop: 6 }}>
                  <ThumbNote value={d.thumbNote} onChange={(v) => set('thumbNote', v)} />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
