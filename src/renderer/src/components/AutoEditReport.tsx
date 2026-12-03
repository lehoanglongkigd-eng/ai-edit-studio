/**
 * BÁO CÁO BẢN DỰNG (panel "AI dựng"): bộ não đã quyết định gì, còn thiếu gì, chỗ nào nên xem lại —
 * và hai cách sửa nhanh: ĐỔI LẦN QUAY (một chạm, không gọi AI) và SỬA BẰNG LỜI (Claude).
 * Mọi lần dựng lại đều Hoàn tác được (Ctrl+Z) và giữ phần bạn đã chỉnh tay.
 */
import { AlertTriangle, Bot, Brain, Check, ChevronDown, ChevronRight, Clapperboard, Loader2, MessageSquareText, Mic, RefreshCw, Sparkles } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { newId } from '@shared/ids'
import type { AutoEditResult, ProgressEvent } from '@shared/ipc'
import type { BrainReport, QaProblem, ReportLine, ReportScene } from '@shared/brain/report'
import type { Project } from '@shared/schema/project'
import type { PublicSettings } from '@shared/schema/settings'
import { api, cleanError, isDesktop } from '../api'
import { hydrateStickers } from '../lib/stickerInsert'
import { editor, useEditor } from '../store/editor'
import { claudeReady } from './ClaudeConnect'

const STATUS: Record<ReportScene['status'], [string, string]> = {
  ok: ['Đủ lời', 'ok'],
  partial: ['Thiếu một phần', 'warn'],
  not_shot: ['Chưa quay', 'warn'],
}

/** câu lấy tiếng từ đâu */
const VIA: Record<NonNullable<ReportLine['via']>, [string, string]> = {
  host: ['Host', 'accent'],
  voice: ['Voice', 'accent'],
  ai: ['AI đọc', 'ai'],
  none: ['Chưa có tiếng', 'warn'],
}
const DELIVERY: Record<string, string> = { host: 'câu host', vo: 'câu voice', auto: '' }
const TakeIcon = ({ kind }: { kind?: string }) => (kind === 'ai' ? <Bot size={10} /> : kind === 'voice' ? <Mic size={10} /> : <Clapperboard size={10} />)

const mmss = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const seek = (sec?: number): void => {
  if (sec != null) editor().setPlayhead(Math.max(0, Math.round(sec * 1e6)))
}

/** thay dự án đang mở bằng bản dựng lại — MỘT bước Hoàn tác */
export async function applyRebuilt(r: AutoEditResult, label: string): Promise<void> {
  await hydrateStickers(r.project, r.file || null).catch(() => 0)
  editor().apply(label, (d) => {
    const draft = d as unknown as Record<string, unknown>
    const next = r.project as unknown as Record<string, unknown>
    for (const k of Object.keys(draft)) if (!(k in next)) delete draft[k]
    for (const k of Object.keys(next)) draft[k] = next[k]
  })
  if (r.file) editor().markSaved(r.file)
}

function Problem({ q }: { q: QaProblem }) {
  return (
    <div className={`rep-problem ${q.severity}`} onClick={() => seek(q.at)} title={q.at != null ? 'Bấm để tới chỗ này trên timeline' : undefined}>
      {q.severity === 'info' ? '•' : <AlertTriangle size={11} />} {q.message}
      {q.at != null && <span className="timecode"> {mmss(q.at)}</span>}
    </div>
  )
}

function SceneCard({ s, index, busy, onSwap }: { s: ReportScene; index: number; busy: boolean; onSwap(lineId: string, takeId: string): void }) {
  const [open, setOpen] = useState(s.status !== 'ok' || s.problems.some((p) => p.severity !== 'info'))
  const [label, cls] = STATUS[s.status]
  return (
    <div className={`rep-scene ${s.status}`}>
      <div className="rep-scene-head" onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <b>
          {index + 1}. {s.label}
        </b>
        <span className={`badge ${cls}`}>{label}</span>
        <span
          className="timecode rep-time"
          title="Tới cảnh này"
          onClick={(e) => {
            e.stopPropagation()
            seek(s.startSec)
          }}
        >
          {mmss(s.startSec)} · {s.durationSec.toFixed(1)}s
        </span>
      </div>
      {open && (
        <div className="rep-scene-body">
          {s.lines.map((l) => {
            const chosen = l.takes.find((t) => t.chosen)
            const others = l.takes.filter((t) => !t.chosen)
            return (
              <div key={l.lineId} className="rep-line">
                <div className="rep-line-text">
                  {l.covered ? <Check size={11} color="var(--ok)" /> : <AlertTriangle size={11} color="var(--warn)" />} {l.text}
                  {l.via && (
                    <span className={`badge rep-via ${VIA[l.via][1]}`} title={l.delivery && DELIVERY[l.delivery] ? `Kịch bản ghi: ${DELIVERY[l.delivery]}` : undefined}>
                      {VIA[l.via][0]}
                    </span>
                  )}
                </div>
                {chosen && (
                  <div className="hint">
                    Đang dùng: <b>{chosen.mediaName}</b> {chosen.in.toFixed(1)}–{chosen.out.toFixed(1)}s
                    {l.via === 'ai' && l.delivery === 'host' && <span className="rep-ai-host"> · AI đọc thay host — nên quay bổ sung</span>}
                  </div>
                )}
                {!l.covered && !l.takes.length && <div className="hint">Chưa có lần quay / file voice cho câu này — cảnh dùng B-roll + chữ. Bật «Câu chưa có tiếng → AI đọc» hoặc tạo voice ở trang Kịch bản & Voice.</div>}
                {others.length > 0 && (
                  <div className="rep-takes">
                    {others.map((t) => (
                      <button key={t.takeId} className="badge badge-btn" disabled={busy} title={`${t.kind === 'ai' ? 'Voice AI' : t.kind === 'voice' ? 'File voice' : 'Lần quay host'} · nghe được: "${t.heard}"\nBấm để dùng bản này (không gọi AI)`} onClick={() => onSwap(l.lineId, t.takeId)}>
                        <TakeIcon kind={t.kind} /> {t.mediaName} {t.in.toFixed(1)}s · {Math.round(t.score * 100)}%
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
          {s.brollNames.length > 0 && <div className="hint">B-roll: {s.brollNames.join(', ')}</div>}
          {s.graphics.length > 0 && <div className="hint">Chữ đồ hoạ: {s.graphics.join(' · ')}</div>}
          {s.why && <div className="hint rep-why">{s.why}</div>}
          {s.problems.map((q, i) => (
            <Problem key={i} q={q} />
          ))}
        </div>
      )}
    </div>
  )
}

/** Báo cáo của bản dựng đang mở (null nếu không phải bản dựng của bộ não 0.5) */
export function useBrainReport(): [BrainReport | null, (r: BrainReport | null) => void] {
  const file = useEditor((s) => s.file)
  const runId = useEditor((s) => s.project?.generation?.runId)
  const hasBrain = useEditor((s) => Boolean(s.project?.generation?.brain))
  const [report, setReport] = useState<BrainReport | null>(null)
  useEffect(() => {
    setReport(null)
    if (!hasBrain || (isDesktop && !file)) return
    let alive = true
    void api.ai.brainReport(file ?? '').then((r) => alive && setReport(r), () => undefined)
    return () => {
      alive = false
    }
  }, [file, runId, hasBrain])
  return [report, setReport]
}

export function AutoEditReport({ report, onReport }: { report: BrainReport; onReport(r: BrainReport | null): void }) {
  const file = useEditor((s) => s.file)
  const [settings, setSettings] = useState<PublicSettings | null>(null)
  const [instruction, setInstruction] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [showWarn, setShowWarn] = useState(false)
  useEffect(() => {
    if (isDesktop) void api.settings.get().then(setSettings, () => undefined)
  }, [])
  useEffect(() => {
    if (!busy) return
    return api.ai.onProgress((e: ProgressEvent) => {
      if (e.runId === busy && e.message) setMsg(e.message)
    })
  }, [busy])
  const counts = useMemo(() => {
    const c = { ok: 0, partial: 0, not_shot: 0 }
    for (const s of report.scenes) c[s.status]++
    return c
  }, [report])
  const total = report.scenes.reduce((n, s) => Math.max(n, s.startSec + s.durationSec), 0)
  const canClaude = claudeReady(settings)

  const run = async (label: string, call: (runId: string, project: Project, projectFile: string) => Promise<AutoEditResult>): Promise<void> => {
    const project = editor().project
    if (!project || !file) {
      setError('Lưu dự án trước rồi thử lại.')
      return
    }
    const runId = newId('run')
    setBusy(runId)
    setMsg('')
    setError('')
    try {
      const r = await call(runId, project, file)
      await applyRebuilt(r, label)
      if (r.report) onReport(r.report)
      editor().notify(`${label} xong${r.warnings[0]?.startsWith('Đã giữ') ? ` · ${r.warnings[0]}` : ''} — Ctrl+Z để quay lại bản trước`, 'success')
    } catch (e) {
      setError(cleanError(e))
    } finally {
      setBusy(null)
    }
  }
  const swap = (lineId: string, takeId: string): void =>
    void run('Đổi lần quay', (_id, project, projectFile) => api.ai.brainSwapTake({ projectFile, project, sceneId: report.scenes.find((s) => s.lines.some((l) => l.lineId === lineId))!.sceneId, lineId, takeId }))
  const revise = (): void => {
    const text = instruction.trim()
    if (!text) return
    void run('Sửa bằng lời', (runId, project, projectFile) => api.ai.brainRevise({ runId, projectFile, project, instruction: text })).then(() => setInstruction(''))
  }

  return (
    <div className="rep">
      <div className="callout ai rep-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Brain size={14} color="#d8b4fe" />
          <b>{report.by === 'claude' ? `Claude đạo diễn${report.model ? ` · ${report.model.replace(/^claude-/, '')}` : ''}` : report.by === 'template' ? 'Mẫu nhanh' : 'Bộ não offline'}</b>
          <span className="hint" style={{ marginLeft: 'auto' }}>
            {mmss(total)} · {report.durationSec.toFixed(0)}s dựng{report.costUsd > 0 ? ` · ~$${report.costUsd.toFixed(2)}` : ''}
          </span>
        </div>
        <div style={{ marginTop: 6 }}>{report.summary}</div>
        <div className="rep-counts">
          <span className="badge ok">{counts.ok} cảnh đủ lời</span>
          {counts.partial > 0 && <span className="badge warn">{counts.partial} thiếu một phần</span>}
          {counts.not_shot > 0 && <span className="badge warn">{counts.not_shot} chưa quay</span>}
        </div>
      </div>

      <div className="rep-revise">
        <div className="rep-section-title">
          <MessageSquareText size={13} /> Sửa bằng lời
        </div>
        <textarea
          className="textarea"
          rows={3}
          value={instruction}
          disabled={Boolean(busy) || !canClaude}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) revise()
          }}
          placeholder={canClaude ? 'VD: "cảnh 2 lấy lần quay khác, giá to hơn", "bỏ B-roll ở cảnh 4", "mở đầu nhanh hơn"' : 'Kết nối Claude (thẻ AI dựng → Kết nối Claude) để sửa bằng lời. Đổi lần quay bên dưới vẫn dùng được.'}
        />
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6 }}>
          <button className="btn sm primary" disabled={!canClaude || Boolean(busy) || !instruction.trim()} onClick={revise}>
            <Sparkles size={13} /> Sửa
          </button>
          {busy && (
            <>
              <Loader2 size={13} className="spin" />
              <span className="hint rep-msg">{msg || 'Đang dựng lại…'}</span>
              <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => void api.ai.cancel(busy)}>
                Huỷ
              </button>
            </>
          )}
        </div>
        {error && <div className="rep-problem block">{error}</div>}
      </div>

      <div className="rep-section-title">
        <RefreshCw size={13} /> Từng cảnh <span className="hint">— bấm lần quay khác để đổi ngay</span>
      </div>
      {report.scenes.map((s, i) => (
        <SceneCard key={s.sceneId} s={s} index={i} busy={Boolean(busy)} onSwap={swap} />
      ))}

      {report.qa.map((q, i) => (
        <Problem key={i} q={q} />
      ))}
      {report.scriptLint.length > 0 && (
        <div className="callout warn rep-lint">
          <b>Kịch bản cần xem lại</b>
          {report.scriptLint.slice(0, 8).map((l, i) => (
            <div key={i} className="hint">
              • {l.message}
            </div>
          ))}
        </div>
      )}
      {(report.warnings.length > 0 || report.ignored.length > 0) && (
        <div className="rep-more">
          <button className="btn ghost sm" onClick={() => setShowWarn(!showWarn)}>
            {showWarn ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {report.warnings.length} lưu ý · bỏ qua {report.ignored.length} file không phải source
          </button>
          {showWarn && (
            <div className="rep-warn-list">
              {report.warnings.map((w, i) => (
                <div key={i} className="hint">
                  • {w}
                </div>
              ))}
              {report.ignored.slice(0, 40).map((f, i) => (
                <div key={`i${i}`} className="hint" title={f.path}>
                  ⊘ {f.path.split(/[\\/]/).pop()} — {f.reason}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
