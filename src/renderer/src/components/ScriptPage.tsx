/**
 * TRANG "KỊCH BẢN & VOICE" (0.5):
 *  A. Thông tin video → Claude viết 1–3 phương án (đúng cột kịch bản mẫu NSV, Host / Voice tách riêng)
 *  B. Bảng kịch bản sửa trực tiếp · ước thời lượng · bắt lỗi · sửa bằng lời · lưu .xlsx
 *  C. Voice: chọn giọng AI, tạo / nghe / tạo lại từng câu → <dự án>/03_Voice/AI (bộ não dùng lại khi dựng)
 *  D. Dựng video từ kịch bản này → hộp Dựng (thư mục dự án + kịch bản chọn sẵn)
 */
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Clapperboard,
  Copy,
  FileUp,
  FolderOpen,
  FolderPlus,
  Loader2,
  Mic,
  Play,
  Plus,
  RefreshCw,
  Save,
  ScrollText,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { newId } from '@shared/ids'
import { docLines, type ScriptBrief, type ScriptDocField, type ScriptDocScene } from '@shared/brain/script-doc'
import { voiceKey, type VoiceAiItem } from '@shared/brain/voice-ai'
import type { ProgressEvent, ScriptCheck } from '@shared/ipc'
import type { PublicSettings } from '@shared/schema/settings'
import { ttsIdentity, ttsLabel } from '@shared/tts-voices'
import { api, cleanError, isDesktop } from '../api'
import { editor } from '../store/editor'
import { newScene, scriptStore, useScript } from '../store/script'
import { ClaudeConnect, claudeReady } from './ClaudeConnect'
import { Segmented, Toggle } from './ui'
import { effectiveTts, playFile, stopPlayback, useVoiceOptions, VoicePicker } from './VoicePicker'

const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p
const dirName = (p: string): string => p.replace(/[\\/][^\\/]*$/, '')
const joinPath = (dir: string, f: string): string => `${dir}${dir.includes('\\') && !dir.includes('/') ? '\\' : '/'}${f}`
const sec1 = (s: number): string => `${s.toFixed(1).replace(/\.0$/, '')}s`

/** ô chữ tự giãn theo nội dung */
function Cell({ value, onChange, placeholder, className }: { value: string; onChange(v: string): void; placeholder?: string; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    // ô trống: cao một dòng (không giãn theo chữ gợi ý)
    el.style.height = '0px'
    el.style.height = value ? `${Math.max(30, el.scrollHeight + 2)}px` : '30px'
  }, [value])
  return <textarea ref={ref} className={`sp-cell ${className ?? ''}`} value={value} placeholder={placeholder} rows={1} onChange={(e) => onChange(e.target.value)} />
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={`sp-field ${wide ? 'wide' : ''}`}>
      <span>{label}</span>
      {children}
    </label>
  )
}

// ───────────────────────── A. Thông tin ─────────────────────────

function BriefCard({ settings, onSettings, open, setOpen }: { settings: PublicSettings | null; onSettings(s: PublicSettings): void; open: boolean; setOpen(v: boolean): void }) {
  const brief = useScript((s) => s.brief)
  const setBrief = useScript((s) => s.setBrief)
  const hasDocs = useScript((s) => s.docs.length > 0)
  const [run, setRun] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!run) return
    return api.ai.onProgress((e: ProgressEvent) => e.runId === run && e.message && setMsg(e.message))
  }, [run])
  const t = (k: keyof ScriptBrief) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setBrief({ [k]: e.target.value } as Partial<ScriptBrief>)
  const ready = claudeReady(settings)
  const write = async (): Promise<void> => {
    const st = scriptStore()
    if (st.docs.length && st.dirty && !window.confirm('Thay kịch bản đang sửa bằng kịch bản Claude viết mới? (Bản cũ chưa lưu sẽ mất)')) return
    const runId = newId('script')
    setRun(runId)
    setMsg('')
    setErr('')
    try {
      const r = await api.script.write({ runId, brief: st.brief })
      st.setDocs(r.docs, { notes: r.notes })
      scriptStore().set('path', null)
      setOpen(false)
      editor().notify(`Claude đã viết ${r.docs.length} phương án${r.costUsd > 0 ? ` · ~$${r.costUsd.toFixed(3)}` : ''} — sửa trực tiếp trên bảng.`, 'success')
    } catch (e) {
      setErr(cleanError(e))
    } finally {
      setRun(null)
    }
  }
  const pickDocs = async (): Promise<void> => {
    const f = await api.dialog.openFiles({ title: 'Chọn tài liệu (sale kit, thông số…)', filters: [{ name: 'Tài liệu', extensions: ['pdf', 'docx', 'xlsx', 'txt', 'md'] }] })
    if (f.length) setBrief({ docPaths: [...new Set([...(brief.docPaths ?? []), ...f])].slice(0, 6) })
  }
  return (
    <div className="sp-card">
      <div className="sp-card-head" onClick={() => hasDocs && setOpen(!open)} style={{ cursor: hasDocs ? 'pointer' : undefined }}>
        <span className="sp-step">A</span>
        <b>Thông tin video</b>
        <span className="hint" style={{ margin: 0 }}>
          {open
            ? 'Claude viết kịch bản đúng mẫu NSV: câu host nói trước máy, câu voice đọc phủ B-roll, chữ giá / mã / ngày / CTA.'
            : `${brief.product || 'Chưa nhập sản phẩm'} · ${brief.durationSec}s · ${brief.style === 'host' ? 'Host nói' : brief.style === 'vo' ? 'Voice đọc' : 'Kết hợp'}`}
        </span>
        {hasDocs && <span className="sp-toggle">{open ? 'Thu gọn' : 'Mở'}</span>}
      </div>
      {open && (
        <>
          <div className="sp-grid">
            <Field label="Sản phẩm *">
              <input className="input" value={brief.product} onChange={t('product')} placeholder="Máy làm sữa hạt Magic A-100" />
            </Field>
            <Field label="Mã SP">
              <input className="input" value={brief.code ?? ''} onChange={t('code')} placeholder="A-100" />
            </Field>
            <Field label="Giá cũ → giá mới">
              <div className="sp-inline">
                <input className="input" value={brief.priceOld ?? ''} onChange={t('priceOld')} placeholder="1.590.000" />
                <span>→</span>
                <input className="input" value={brief.priceNew ?? ''} onChange={t('priceNew')} placeholder="900.000" />
              </div>
            </Field>
            <Field label="Ưu đãi / voucher / quà">
              <input className="input" value={brief.offer ?? ''} onChange={t('offer')} placeholder="Voucher 50K, 100K · tặng bình thuỷ tinh" />
            </Field>
            <Field label="Ngày giờ live / hạn ưu đãi">
              <input className="input" value={brief.when ?? ''} onChange={t('when')} placeholder="27/11, 9h–22h" />
            </Field>
            <Field label="Khách hàng">
              <input className="input" value={brief.audience ?? ''} onChange={t('audience')} placeholder="Mẹ bỉm, dân văn phòng thích healthy" />
            </Field>
            <Field label="Điểm nổi bật (mỗi dòng một ý)" wide>
              <textarea className="textarea" rows={3} value={brief.highlights ?? ''} onChange={t('highlights')} placeholder={'Lưỡi dao 8 cánh, xay mịn 90 giây\nTự vệ sinh\nBảo hành 2 năm'} />
            </Field>
            <Field label="Kênh · khung hình">
              <div className="sp-inline">
                <select className="select" value={brief.channel ?? 'TikTok'} onChange={t('channel')}>
                  {['TikTok', 'Facebook Reels', 'YouTube Shorts', 'Shopee Video', 'Livestream teaser', 'YouTube'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <select className="select" value={brief.aspect ?? '9:16'} onChange={t('aspect')}>
                  {['9:16', '16:9', '1:1', '4:5'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
            </Field>
            <Field label="Độ dài">
              <Segmented<string> value={String(brief.durationSec)} onChange={(v) => setBrief({ durationSec: Number(v) })} options={[15, 30, 45, 60, 90].map((d) => ({ value: String(d), label: `${d}s` }))} />
            </Field>
            <Field label="Kiểu video">
              <Segmented<ScriptBrief['style']>
                value={brief.style}
                onChange={(v) => setBrief({ style: v })}
                options={[
                  { value: 'host', label: 'Host nói' },
                  { value: 'vo', label: 'Voice đọc' },
                  { value: 'mix', label: 'Kết hợp' },
                ]}
              />
            </Field>
            <Field label="Số phương án">
              <Segmented<string> value={String(brief.variants)} onChange={(v) => setBrief({ variants: Number(v) })} options={[1, 2, 3].map((d) => ({ value: String(d), label: String(d) }))} />
            </Field>
            <Field label="Giọng điệu">
              <input className="input" value={brief.tone ?? ''} onChange={t('tone')} placeholder="Hào hứng, gần gũi, nói như bạn bè" />
            </Field>
            <Field label="Lời kêu gọi">
              <input className="input" value={brief.cta ?? ''} onChange={t('cta')} placeholder="Vào live Magic săn deal" />
            </Field>
            <Field label="Tài liệu tham khảo (dán sale kit, thông số…)" wide>
              <textarea className="textarea" rows={3} value={brief.docs ?? ''} onChange={t('docs')} placeholder="Dán nội dung sale kit / thông số / USP… Claude chỉ dùng thông tin có ở đây, không bịa." />
              <div className="sp-inline" style={{ marginTop: 6, flexWrap: 'wrap' }}>
                <button className="btn sm" disabled={!isDesktop} onClick={() => void pickDocs()}>
                  <FileUp size={13} /> Chọn file (.pdf .docx .xlsx .txt)
                </button>
                {(brief.docPaths ?? []).map((p) => (
                  <span key={p} className="path-chip" title={p}>
                    <span>{baseName(p)}</span>
                    <X size={12} style={{ cursor: 'pointer' }} onClick={() => setBrief({ docPaths: (brief.docPaths ?? []).filter((x) => x !== p) })} />
                  </span>
                ))}
              </div>
            </Field>
            <Field label="Yêu cầu thêm" wide>
              <input className="input" value={brief.notes ?? ''} onChange={t('notes')} placeholder="VD: mở đầu bằng câu hỏi, có cảnh so sánh trước–sau, không nhắc đối thủ" />
            </Field>
          </div>
          {!ready && <ClaudeConnect settings={settings} onChange={onSettings} />}
          <div className="sp-actions">
            <button className="btn primary" disabled={!ready || Boolean(run) || !isDesktop} onClick={() => void write()}>
              {run ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} {run ? 'Claude đang viết…' : 'Viết kịch bản'}
            </button>
            {run && (
              <>
                <span className="hint" style={{ margin: 0 }}>
                  {msg}
                </span>
                <button className="btn sm" onClick={() => void api.ai.cancel(run)}>
                  Huỷ
                </button>
              </>
            )}
            {!run && (
              <span className="hint" style={{ margin: 0 }}>
                Chi phí Claude hiện sau khi viết xong. Có kịch bản rồi? Bấm «Mở kịch bản có sẵn» ở trên.
              </span>
            )}
          </div>
          {err && <div className="rep-problem block">{err}</div>}
        </>
      )}
    </div>
  )
}

// ───────────────────────── B. Bảng kịch bản ─────────────────────────

const COLS: { key: ScriptDocField; label: string; ph?: string; cls?: string }[] = [
  { key: 'scene', label: 'Cảnh', ph: 'Hook giá sốc' },
  { key: 'time', label: 'Thời lượng', ph: '0–4s' },
  { key: 'host', label: 'Lời thoại Host (nói trước máy)', ph: 'Mỗi câu một dòng', cls: 'host' },
  { key: 'vo', label: 'Voice (đọc thuyết minh)', ph: 'Mỗi câu một dòng', cls: 'vo' },
  { key: 'screenText', label: 'Chữ trên màn hình', ph: 'GIÁ: 1.590.000 → 900.000' },
  { key: 'visual', label: 'Hình ảnh / Diễn xuất', ph: 'Cận SP #zoom-sp' },
  { key: 'code', label: 'Mã SP', ph: 'A-100' },
  { key: 'note', label: 'Ghi chú quay' },
]

function ScriptTable({ check }: { check: ScriptCheck | null }) {
  const docs = useScript((s) => s.docs)
  const active = useScript((s) => s.active)
  const edit = useScript((s) => s.edit)
  const doc = docs[active]
  if (!doc) return null
  const setCell = (i: number, k: ScriptDocField, v: string): void => edit((d) => ({ ...d, scenes: d.scenes.map((s, j) => (j === i ? { ...s, [k]: v } : s)) }))
  const move = (i: number, dir: -1 | 1): void =>
    edit((d) => {
      const sc = d.scenes.slice()
      const j = i + dir
      if (j < 0 || j >= sc.length) return d
      ;[sc[i], sc[j]] = [sc[j], sc[i]]
      return { ...d, scenes: sc }
    })
  const dup = (i: number): void => edit((d) => ({ ...d, scenes: [...d.scenes.slice(0, i + 1), newScene({ ...d.scenes[i], id: undefined }), ...d.scenes.slice(i + 1)] }))
  const del = (i: number): void => edit((d) => ({ ...d, scenes: d.scenes.filter((_, j) => j !== i) }))
  const lintBy = new Map<number, string[]>()
  for (const l of check?.lint ?? []) {
    const m = l.sceneId ? /^s(\d+)$/.exec(l.sceneId) : null
    if (m && l.severity !== 'info') lintBy.set(Number(m[1]) - 1, [...(lintBy.get(Number(m[1]) - 1) ?? []), l.message])
  }
  return (
    <div className="sp-table-wrap">
      <table className="sp-table">
        <colgroup>
          <col style={{ width: 46 }} />
          <col style={{ width: '9%' }} />
          <col style={{ width: 70 }} />
          <col style={{ width: '19%' }} />
          <col style={{ width: '19%' }} />
          <col style={{ width: '13%' }} />
          <col style={{ width: '15%' }} />
          <col style={{ width: 70 }} />
          <col style={{ width: '9%' }} />
          <col style={{ width: 54 }} />
        </colgroup>
        <thead>
          <tr>
            <th>#</th>
            {COLS.map((c) => (
              <th key={c.key} className={c.cls}>
                {c.label}
              </th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {doc.scenes.map((s: ScriptDocScene, i) => {
            const est = check?.scenes[i]
            const issues = lintBy.get(i)
            // chữ gợi ý chỉ ở dòng đầu còn trống (bảng mới) — không lẫn với dữ liệu thật
            const hint = i === 0 && COLS.every((c) => !(s[c.key] ?? '').trim())
            return (
              <tr key={s.id ?? i} className={issues ? 'has-lint' : undefined}>
                <td className="sp-num" title={est ? `Ước đọc: host ${sec1(est.hostSec)} · voice ${sec1(est.voSec)}` : undefined}>
                  <b>{i + 1}</b>
                  {est && est.sec > 0 && <span>≈{sec1(est.sec)}</span>}
                  {issues && (
                    <span title={issues.join('\n')}>
                      <AlertTriangle size={11} color="var(--warn)" />
                    </span>
                  )}
                </td>
                {COLS.map((c) => (
                  <td key={c.key} className={c.cls}>
                    <Cell value={s[c.key] ?? ''} placeholder={hint ? c.ph : undefined} onChange={(v) => setCell(i, c.key, v)} />
                  </td>
                ))}
                <td>
                  <div className="sp-row-actions">
                    <button className="icon-btn sm" title="Lên" disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp size={12} />
                    </button>
                    <button className="icon-btn sm" title="Xuống" disabled={i === doc.scenes.length - 1} onClick={() => move(i, 1)}>
                      <ArrowDown size={12} />
                    </button>
                    <button className="icon-btn sm" title="Nhân đôi cảnh" onClick={() => dup(i)}>
                      <Copy size={12} />
                    </button>
                    <button className="icon-btn sm" title="Xoá cảnh" onClick={() => del(i)}>
                      <Trash2 size={12} />
                    </button>
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <button className="btn sm ghost" style={{ marginTop: 6 }} onClick={() => edit((d) => ({ ...d, scenes: [...d.scenes, newScene()] }))}>
        <Plus size={13} /> Thêm cảnh
      </button>
    </div>
  )
}

function ScriptCard({ check, settings }: { check: ScriptCheck | null; settings: PublicSettings | null }) {
  const st = useScript()
  const doc = st.docs[st.active]
  const [instr, setInstr] = useState('')
  const [run, setRun] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!run) return
    return api.ai.onProgress((e: ProgressEvent) => e.runId === run && e.message && setMsg(e.message))
  }, [run])
  if (!doc) return null
  const target = st.brief.durationSec
  const total = check?.totalSec ?? 0
  const off = target ? (total - target) / target : 0
  const revise = async (): Promise<void> => {
    const text = instr.trim()
    if (!text) return
    const runId = newId('script')
    setRun(runId)
    setErr('')
    setMsg('')
    try {
      const r = await api.script.revise({ runId, doc, instruction: text, brief: st.brief.product ? st.brief : undefined })
      const next = st.docs.slice()
      next[st.active] = r.docs[0]
      scriptStore().setDocs(next, { notes: r.notes, active: st.active })
      setInstr('')
      editor().notify(`Đã sửa kịch bản${r.costUsd > 0 ? ` · ~$${r.costUsd.toFixed(3)}` : ''}`, 'success')
    } catch (e) {
      setErr(cleanError(e))
    } finally {
      setRun(null)
    }
  }
  const save = async (as: boolean): Promise<void> => {
    try {
      const p = await api.script.saveXlsx(st.docs, { ...(st.path && !as ? { path: st.path } : {}), projectFolder: st.folder ?? undefined, name: doc.title })
      if (p) {
        scriptStore().saved(p)
        editor().notify(`Đã lưu ${baseName(p)}`, 'success')
      }
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  const lint = (check?.lint ?? []).filter((l) => l.severity !== 'info')
  return (
    <div className="sp-card">
      <div className="sp-card-head">
        <span className="sp-step">B</span>
        <b>Kịch bản</b>
        <div className="sp-tabs">
          {st.docs.map((d, i) => (
            <button key={i} className={`sp-tab ${i === st.active ? 'on' : ''}`} onClick={() => st.set('active', i)} title={d.title}>
              {d.title || `Phương án ${i + 1}`}
            </button>
          ))}
          <button
            className="sp-tab add"
            title="Thêm phương án trống"
            onClick={() => scriptStore().setDocs([...st.docs, { title: `Phương án ${st.docs.length + 1}`, scenes: [newScene()] }], { active: st.docs.length, path: st.path, notes: st.notes })}
          >
            <Plus size={12} />
          </button>
        </div>
      </div>
      <div className="sp-inline" style={{ gap: 8 }}>
        <input className="input" style={{ flex: 1 }} value={doc.title} onChange={(e) => st.edit((d) => ({ ...d, title: e.target.value }))} placeholder="Tên phương án / video" />
        {st.docs.length > 1 && (
          <button
            className="btn sm ghost"
            title="Xoá phương án này"
            onClick={() => window.confirm(`Xoá «${doc.title}»?`) && scriptStore().setDocs(st.docs.filter((_, i) => i !== st.active), { active: Math.max(0, st.active - 1), notes: st.notes })}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
      {st.notes && <div className="callout ai sp-notes">{st.notes}</div>}
      <div className="sp-stats">
        <span className={`badge ${Math.abs(off) <= 0.2 ? 'ok' : 'warn'}`} title="Ước theo tốc độ đọc ~4,8 âm tiết / giây (chưa tính khoảng nghỉ giữa cảnh)">
          Ước đọc {sec1(total)} / mục tiêu {target}s
        </span>
        <span className="badge">{doc.scenes.length} cảnh</span>
        <span className="badge accent">{check?.lines.host ?? 0} câu host</span>
        <span className="badge accent">{check?.lines.vo ?? 0} câu voice</span>
        {st.path ? (
          <span className="hint" style={{ margin: 0 }} title={st.path}>
            {st.dirty ? '● chưa lưu · ' : '✓ đã lưu · '}
            {baseName(st.path)}
          </span>
        ) : (
          <span className="hint" style={{ margin: 0 }}>
            chưa lưu file
          </span>
        )}
      </div>
      <ScriptTable check={check} />
      {lint.length > 0 && (
        <div className="understand-lint">
          <b>Kịch bản cần xem lại ({lint.length})</b>
          {lint.slice(0, 8).map((l, i) => (
            <div key={i} className="hint">
              • {l.message}
            </div>
          ))}
        </div>
      )}
      <div className="sp-revise">
        <Wand2 size={14} color="var(--accent)" />
        <input
          className="input"
          value={instr}
          disabled={!claudeReady(settings) || Boolean(run)}
          onChange={(e) => setInstr(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void revise()}
          placeholder={claudeReady(settings) ? 'Sửa bằng lời: "cảnh 2 ngắn lại", "thêm cảnh voucher", "hook thành câu hỏi", "chuyển cảnh 3 sang voice"…' : 'Kết nối Claude để sửa bằng lời (sửa tay trên bảng vẫn được)'}
        />
        <button className="btn sm" disabled={!claudeReady(settings) || Boolean(run) || !instr.trim()} onClick={() => void revise()}>
          {run ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />} Sửa
        </button>
        {run && (
          <button className="btn sm ghost" onClick={() => void api.ai.cancel(run)}>
            Huỷ
          </button>
        )}
      </div>
      {run && msg && <div className="hint">{msg}</div>}
      {err && <div className="rep-problem block">{err}</div>}
      <div className="sp-actions">
        <button className="btn" disabled={!isDesktop} onClick={() => void save(false)}>
          <Save size={14} /> {st.path ? 'Lưu' : 'Lưu .xlsx'}
        </button>
        {st.path && (
          <>
            <button className="btn ghost" disabled={!isDesktop} onClick={() => void save(true)}>
              Lưu thành file khác…
            </button>
            <button className="btn ghost" onClick={() => void api.render.reveal(st.path!)}>
              <FolderOpen size={14} /> Mở thư mục
            </button>
          </>
        )}
        <span className="hint" style={{ margin: 0 }}>
          File .xlsx đúng mẫu NSV (mọi phương án, mỗi phương án một bảng) + sheet Luật quay.
        </span>
      </div>
    </div>
  )
}

// ───────────────────────── C. Voice ─────────────────────────

interface VLine {
  key: string
  lineId: string
  scene: string
  sceneIndex: number
  delivery: 'host' | 'vo'
  text: string
}

function VoiceCard() {
  const st = useScript()
  const opts = useVoiceOptions()
  const doc = st.docs[st.active]
  const [gen, setGen] = useState<{ runId: string; keys: Set<string>; force: boolean; started: string } | null>(null)
  const [msg, setMsg] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [playing, setPlaying] = useState<string | null>(null)
  const [playingAll, setPlayingAll] = useState(false)
  const stopAll = useRef<(() => void) | null>(null)
  const reload = useRef<ReturnType<typeof setTimeout> | null>(null)
  const loadManifest = (): void => {
    const f = scriptStore().folder
    if (f) void api.voice.manifest(f).then((m) => scriptStore().set('manifest', m), () => undefined)
  }
  useEffect(() => {
    if (!gen) return
    return api.ai.onProgress((e: ProgressEvent) => {
      if (e.runId !== gen.runId) return
      if (e.message) setMsg(e.message)
      if (e.level === 'warn') setErrors((x) => [...x, e.message].slice(-6))
      if (reload.current) clearTimeout(reload.current)
      reload.current = setTimeout(loadManifest, 250)
    })
  }, [gen])
  useEffect(() => () => stopPlayback(), [])

  const lines: VLine[] = useMemo(() => {
    if (!doc) return []
    const k = new Map<number, number>()
    return docLines(doc)
      .map((l) => {
        const n = (k.get(l.sceneIndex) ?? 0) + 1
        k.set(l.sceneIndex, n)
        return { key: voiceKey(l.text), lineId: `s${l.sceneIndex + 1}.l${n}`, scene: l.scene, sceneIndex: l.sceneIndex, delivery: l.delivery, text: l.text }
      })
      .filter((l) => l.key && (l.delivery === 'vo' || st.withHost))
  }, [doc, st.withHost])
  if (!doc) return null

  const byKey = new Map<string, VoiceAiItem>((st.manifest?.items ?? []).map((it) => [it.key, it]))
  const eff = effectiveTts(st.tts, opts)
  const want = ttsIdentity(eff, opts?.system ?? [])
  const sameVoice = (it: VoiceAiItem): boolean => !want || (it.engine === want.engine && it.voice === want.voice)
  const pathOf = (it: VoiceAiItem): string => joinPath(st.manifest!.dir, it.file)
  const missing = lines.filter((l) => !byKey.has(l.key) || !sameVoice(byKey.get(l.key)!))
  const ready = lines.filter((l) => byKey.has(l.key))
  const totalSec = ready.reduce((n, l) => {
    const it = byKey.get(l.key)!
    return n + (it.speech ? it.speech[1] - it.speech[0] : it.durationSec)
  }, 0)

  const generate = async (targets: VLine[], force: boolean): Promise<void> => {
    if (!st.folder || !targets.length) return
    stopAll.current?.()
    stopPlayback()
    const runId = newId('voice')
    setGen({ runId, keys: new Set(targets.map((l) => l.key)), force, started: new Date().toISOString() })
    setMsg('')
    setErrors([])
    try {
      const r = await api.voice.generate({ runId, projectFolder: st.folder, tts: st.tts, lines: targets.map((l) => ({ text: l.text, lineId: l.lineId, scene: l.scene })), force })
      editor().notify(`Voice: ${r.created} câu mới${r.reused ? `, ${r.reused} dùng lại` : ''}${r.errors.length ? ` · ${r.errors.length} lỗi` : ''}`, r.errors.length ? 'error' : 'success')
      setErrors(r.errors)
    } catch (e) {
      const m = cleanError(e)
      if (!/huỷ/i.test(m)) editor().notify(m, 'error')
    } finally {
      setGen(null)
      loadManifest()
    }
  }
  const play = (l: VLine): void => {
    const it = byKey.get(l.key)
    if (!it || !st.manifest) return
    stopAll.current?.()
    if (playing === l.key) {
      stopPlayback()
      setPlaying(null)
      return
    }
    setPlaying(l.key)
    playFile(pathOf(it), () => setPlaying((p) => (p === l.key ? null : p)))
  }
  const playAll = (): void => {
    if (stopAll.current) {
      stopAll.current()
      return
    }
    const queue = ready.map((l) => [l.key, pathOf(byKey.get(l.key)!)] as const)
    let i = 0
    let dead = false
    const done = (): void => {
      stopAll.current = null
      setPlayingAll(false)
      setPlaying(null)
    }
    const next = (): void => {
      if (dead || i >= queue.length) return done()
      const [k, p] = queue[i++]
      setPlaying(k)
      playFile(p, () => setTimeout(next, 120))
    }
    stopAll.current = () => {
      dead = true
      stopPlayback()
      done()
    }
    setPlayingAll(true)
    next()
  }
  const busyLine = (l: VLine): boolean => {
    if (!gen?.keys.has(l.key)) return false
    const it = byKey.get(l.key)
    return !it || (gen.force ? it.createdAt < gen.started : !sameVoice(it))
  }

  return (
    <div className="sp-card">
      <div className="sp-card-head">
        <span className="sp-step">C</span>
        <b>Voice</b>
        <span className="hint" style={{ margin: 0 }}>
          Giọng AI đọc từng câu theo kịch bản, lưu vào <code>03_Voice/AI</code> của dự án. Khi dựng, câu đã tạo được dùng lại (không tạo lại), câu host vẫn ưu tiên lần quay thật.
        </span>
      </div>
      <VoicePicker value={st.tts} onChange={(v) => st.set('tts', v)} options={opts} sample={lines[0]?.text} settingsLink />
      <Toggle checked={st.withHost} onChange={(v) => st.set('withHost', v)} label="Tạo cả câu Host (dự phòng: AI đọc thay khi chưa quay được)" />
      {!st.folder ? (
        <div className="callout warn">Chọn thư mục dự án (nút ở đầu trang) để lưu voice vào 03_Voice/AI — bộ não sẽ tự dùng lại khi dựng.</div>
      ) : !lines.length ? (
        <div className="hint">Kịch bản chưa có câu Voice nào{st.withHost ? '' : ' (bật «Tạo cả câu Host» nếu muốn AI đọc câu host)'}.</div>
      ) : (
        <div className="sp-voice-list">
          {lines.map((l) => {
            const it = byKey.get(l.key)
            const busy = busyLine(l)
            const other = it && !sameVoice(it)
            return (
              <div key={`${l.lineId}-${l.key}`} className={`sp-vline ${playing === l.key ? 'playing' : ''}`}>
                <span className="sp-vscene" title={l.scene}>
                  {l.sceneIndex + 1}
                </span>
                <span className={`badge ${l.delivery === 'vo' ? 'accent' : ''}`}>{l.delivery === 'vo' ? 'Voice' : 'Host'}</span>
                <span className="sp-vtext">{l.text}</span>
                <span className="sp-vstate">
                  {busy ? (
                    <Loader2 size={12} className="spin" />
                  ) : it ? (
                    other ? (
                      <span className="badge warn" title={`Đã tạo bằng ${it.voice} (${it.engine}) — khác giọng đang chọn`}>
                        giọng khác
                      </span>
                    ) : (
                      <span className="sp-ok">
                        <Check size={11} /> {sec1(it.speech ? it.speech[1] - it.speech[0] : it.durationSec)}
                      </span>
                    )
                  ) : (
                    <span className="hint" style={{ margin: 0 }}>
                      chưa tạo
                    </span>
                  )}
                </span>
                <button className="icon-btn sm" title={playing === l.key ? 'Dừng' : 'Nghe'} disabled={!it || busy} onClick={() => play(l)}>
                  {playing === l.key ? <Square size={12} /> : <Play size={12} />}
                </button>
                <button className="icon-btn sm" title="Tạo lại câu này" disabled={Boolean(gen) || !isDesktop} onClick={() => void generate([l], true)}>
                  <RefreshCw size={12} />
                </button>
              </div>
            )
          })}
        </div>
      )}
      {st.folder && lines.length > 0 && (
        <div className="sp-actions">
          <button className="btn primary" disabled={Boolean(gen) || !missing.length || !isDesktop} onClick={() => void generate(missing, false)}>
            {gen ? <Loader2 size={14} className="spin" /> : <Mic size={14} />} {missing.length ? `Tạo voice ${missing.length} câu` : 'Đã đủ voice'}
          </button>
          <button className="btn" disabled={Boolean(gen) || !ready.length} onClick={playAll}>
            {playingAll ? <Square size={14} /> : <Play size={14} />} {playingAll ? 'Dừng' : `Nghe cả bài${ready.length ? ` (${sec1(totalSec)})` : ''}`}
          </button>
          <button className="btn ghost" disabled={Boolean(gen) || !isDesktop} onClick={() => window.confirm(`Tạo lại toàn bộ ${lines.length} câu bằng giọng ${ttsLabel(eff)}?`) && void generate(lines, true)}>
            <RefreshCw size={14} /> Tạo lại tất cả
          </button>
          {st.manifest && ready.length > 0 && (
            <button className="btn ghost" onClick={() => void api.render.reveal(pathOf(byKey.get(ready[0].key)!))}>
              <FolderOpen size={14} /> Mở thư mục voice
            </button>
          )}
          {gen && (
            <>
              <span className="hint" style={{ margin: 0 }}>
                {msg}
              </span>
              <button className="btn sm" onClick={() => void api.ai.cancel(gen.runId)}>
                Huỷ
              </button>
            </>
          )}
        </div>
      )}
      {errors.map((e, i) => (
        <div key={i} className="understand-warn">
          <AlertTriangle size={12} /> {e}
        </div>
      ))}
    </div>
  )
}

// ───────────────────────── trang ─────────────────────────

export function ScriptPage() {
  const st = useScript()
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [briefOpen, setBriefOpen] = useState(!st.docs.length)
  const [check, setCheck] = useState<ScriptCheck | null>(null)
  const doc = st.docs[st.active]
  useEffect(() => {
    void api.settings.get().then(setSettings, () => undefined)
  }, [])
  // voice đã tạo của dự án (+ giọng lần trước nếu chưa chọn giọng)
  useEffect(() => {
    if (!st.folder) {
      scriptStore().set('manifest', null)
      return
    }
    void api.voice.manifest(st.folder).then(
      (m) => {
        scriptStore().set('manifest', m)
        if (!scriptStore().tts && m.tts) scriptStore().set('tts', m.tts)
      },
      () => undefined,
    )
  }, [st.folder])
  // bắt lỗi + ước thời lượng (chậm 400 ms sau khi sửa)
  useEffect(() => {
    if (!doc) {
      setCheck(null)
      return
    }
    const t = setTimeout(() => void api.script.check(doc).then(setCheck, () => undefined), 400)
    return () => clearTimeout(t)
  }, [doc])

  const pickFolder = async (): Promise<void> => {
    const d = await api.dialog.openFolder({ title: 'Chọn thư mục dự án' })
    if (d) st.set('folder', d)
  }
  const newStandard = async (): Promise<void> => {
    const parent = await api.dialog.openFolder({ title: 'Chọn nơi tạo dự án chuẩn NSV' })
    if (!parent) return
    const nm = (doc?.title || st.brief.product || '').trim() || `Du-an-${new Date().toLocaleDateString('vi-VN').replace(/\//g, '-')}`
    try {
      const root = await api.ai.createStandardProject(parent, nm.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60))
      st.set('folder', root)
      editor().notify(`Đã tạo dự án chuẩn «${baseName(root)}» (01_Kich-ban … 07_Clip-mau).`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  const openExisting = async (): Promise<void> => {
    if (st.dirty && st.docs.length && !window.confirm('Mở kịch bản khác? Bản đang sửa chưa lưu sẽ mất.')) return
    try {
      const r = await api.script.open()
      if (!r) return
      st.setDocs(r.docs, { path: r.path, notes: '' })
      setBriefOpen(false)
      // file nằm trong 01_Kich-ban của một dự án → chọn luôn thư mục dự án
      const parent = dirName(r.path)
      if (!st.folder && /kich.?ban|script|k[iị]ch.?b[aả]n/i.test(baseName(parent))) st.set('folder', dirName(parent))
      editor().notify(`Đã mở ${baseName(r.path)} · ${r.docs.length} phương án`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }
  const build = async (): Promise<void> => {
    if (!doc) return
    if (!st.folder) {
      editor().notify('Chọn hoặc tạo thư mục dự án trước (nơi có video quay host, B-roll…).', 'error')
      return
    }
    try {
      const inside = st.path && (st.path.startsWith(`${st.folder}/`) || st.path.startsWith(`${st.folder}\\`))
      const p = await api.script.saveXlsx(st.docs, inside ? { path: st.path! } : { projectFolder: st.folder, name: doc.title, auto: true, previous: st.path ?? undefined })
      if (!p) return
      scriptStore().saved(p)
      editor().set('autoEditPreset', { projectFolder: st.folder, scriptPath: p, scriptVariant: st.active, name: doc.title })
      editor().set('dialog', 'autoEdit')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    }
  }

  return (
    <div className="script-page">
      <div className="sp-inner">
        <div className="sp-head">
          <ScrollText size={20} color="var(--accent)" />
          <h2>Kịch bản & Voice</h2>
          <div className="sp-folder">
            {st.folder ? (
              <span className="path-chip" title={st.folder}>
                <FolderOpen size={12} />
                <span>{`\u200E${st.folder}\u200E`}</span>
                <X size={12} style={{ cursor: 'pointer', flex: '0 0 auto' }} onClick={() => st.set('folder', null)} />
              </span>
            ) : (
              <span className="hint" style={{ margin: 0 }}>
                Chưa chọn thư mục dự án
              </span>
            )}
            <button className="btn sm" disabled={!isDesktop} onClick={() => void pickFolder()}>
              <FolderOpen size={13} /> {st.folder ? 'Đổi' : 'Chọn thư mục dự án'}
            </button>
            <button className="btn sm" disabled={!isDesktop} onClick={() => void newStandard()} title="Tạo cây thư mục chuẩn NSV (01_Kich-ban, 02_Quay-Host, 03_Voice…)">
              <FolderPlus size={13} /> Tạo dự án chuẩn…
            </button>
            <button className="btn sm" disabled={!isDesktop} onClick={() => void openExisting()}>
              <FileUp size={13} /> Mở kịch bản có sẵn…
            </button>
          </div>
        </div>
        <BriefCard settings={settings} onSettings={setSettings} open={briefOpen || !st.docs.length} setOpen={setBriefOpen} />
        {doc ? (
          <>
            <ScriptCard check={check} settings={settings} />
            <VoiceCard />
            <div className="sp-card sp-build">
              <span className="sp-step">D</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b>Dựng video từ kịch bản này</b>
                <div className="hint" style={{ margin: '2px 0 0' }}>
                  Lưu kịch bản vào 01_Kich-ban rồi mở hộp Dựng với thư mục dự án này. App nghe lời trong video 02_Quay-Host để lấy câu host, dùng file 03_Voice cho câu voice (thiếu thì AI đọc), phủ B-roll và chữ theo bảng.
                </div>
              </div>
              <button className="btn primary" disabled={!isDesktop} onClick={() => void build()}>
                <Clapperboard size={14} /> Dựng video
              </button>
            </div>
          </>
        ) : (
          <div className="sp-empty">
            <button
              className="btn ghost"
              onClick={() => {
                st.setDocs([{ title: st.brief.product || 'Kịch bản mới', scenes: [newScene(), newScene(), newScene()] }], { path: null, notes: '' })
                setBriefOpen(false)
              }}
            >
              <Plus size={14} /> Hoặc tự viết trên bảng trống
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
