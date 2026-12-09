/**
 * Cài đặt AI → «Tình trạng & liên kết AI» (0.8): gọi thật từng AI đã cấu hình (Claude, giọng đọc, Replicate, stock,
 * whisper…) bằng lệnh miễn phí / gần như miễn phí, rồi vẽ các liên kết giữa chúng. Liên kết còn đứt có nút nối một
 * chạm (bật AI thị giác bằng khoá Claude, bật whisper.cpp đã có trên máy) — sửa vào bản nháp, bấm Lưu để giữ.
 */
import { CheckCircle2, CircleSlash, Link2, Loader2, RefreshCw, TriangleAlert, XCircle } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { applyHealthFix, FIX_LABEL, type AiHealth, type HealthFix, type HealthState } from '@shared/ai-health'
import type { AppSettings } from '@shared/schema/settings'
import { api, cleanError } from '../../api'
import type { SettingsCtx } from './common'

const ICON: Record<HealthState, ReactNode> = {
  ok: <CheckCircle2 size={14} />,
  warn: <TriangleAlert size={14} />,
  error: <XCircle size={14} />,
  off: <CircleSlash size={14} />,
}

/** bản nháp không kèm cờ «đã có khoá» (main đọc khoá thật) */
const draftOf = (s: SettingsCtx['s']): AppSettings => {
  const { secrets: _has, ...settings } = s
  return structuredClone(settings)
}

export function AiHealthPanel({ ctx }: { ctx: SettingsCtx }) {
  const [res, setRes] = useState<AiHealth | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [fixed, setFixed] = useState<string[]>([])

  const run = async (settings: AppSettings = draftOf(ctx.s)): Promise<void> => {
    setBusy(true)
    setErr('')
    try {
      setRes(await api.ai.health({ settings, secrets: ctx.secrets }))
    } catch (e) {
      setErr(cleanError(e))
    } finally {
      setBusy(false)
    }
  }

  /** nối một hoặc tất cả liên kết còn đứt: sửa bản nháp rồi kiểm tra lại ngay trên bản nháp mới */
  const fix = async (fixes: HealthFix[]): Promise<void> => {
    const whisper = fixes.includes('asr-whisper') ? await api.ai.detectWhisper().catch(() => null) : null
    const next = draftOf(ctx.s)
    const done = fixes.filter((f) => applyHealthFix(next, f, whisper))
    if (!done.length) return setErr(fixes.includes('asr-whisper') && !whisper ? 'Không còn thấy whisper.cpp trên máy — cài lại ở mục «Nhận lời nói» bên dưới.' : '')
    ctx.edit((x) => void done.forEach((f) => applyHealthFix(x, f, whisper)))
    setFixed((cur) => [...new Set([...cur, ...done.map((f) => FIX_LABEL[f])])])
    await run(next)
  }

  const fixes = res ? [...new Set([...res.items, ...res.links].flatMap((x) => (x.fix ? [x.fix] : [])))] : []
  const count = (st: HealthState): number => (res ? res.items.filter((i) => i.state === st).length : 0)

  return (
    <div className="ai-health">
      <div className="ai-health-bar">
        <button className="btn sm primary" disabled={busy} onClick={() => void run()}>
          {busy ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} {res ? 'Kiểm tra lại' : 'Kiểm tra tất cả'}
        </button>
        {fixes.length > 0 && (
          <button className="btn sm" disabled={busy} onClick={() => void fix(fixes)} title={fixes.map((f) => FIX_LABEL[f]).join(' · ')}>
            <Link2 size={13} /> Nối tất cả ({fixes.length})
          </button>
        )}
        {res && !busy && (
          <span className="hint">
            {count('ok')} chạy tốt{count('warn') ? ` · ${count('warn')} cần nối` : ''}
            {count('error') ? ` · ${count('error')} lỗi` : ''} · lúc {new Date(res.checkedAt).toLocaleTimeString('vi-VN')}
          </span>
        )}
      </div>
      {!res && !busy && <div className="hint">Gọi thử từng AI đã cấu hình (Claude ~0,0001 USD, còn lại miễn phí — không tạo video, không đọc giọng) và xem AI nào đang nối với AI nào.</div>}
      {err && <div className="ai-health-err">{err}</div>}
      {fixed.length > 0 && <div className="settings-note">Đã nối: {fixed.join(' · ')} — bấm «Lưu» ở dưới để giữ.</div>}
      {res && (
        <>
          <div className="ai-health-list">
            {res.items.map((it) => (
              <div key={it.id} className={`ai-health-row ${it.state}`}>
                <span className="ai-health-ic">{ICON[it.state]}</span>
                <div className="ai-health-txt">
                  <b>{it.label}</b>
                  <span>{it.message}</span>
                </div>
                {it.fix && (
                  <button className="btn sm ghost" disabled={busy} onClick={() => void fix([it.fix!])}>
                    {FIX_LABEL[it.fix]}
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="ai-health-sub">Liên kết giữa các AI</div>
          <div className="ai-health-list">
            {res.links.map((l) => (
              <div key={`${l.from}-${l.to}`} className={`ai-health-row link ${l.state}`}>
                <span className="ai-health-ic">{ICON[l.state]}</span>
                <div className="ai-health-txt">
                  <b>{l.label}</b>
                  <span>{l.message}</span>
                </div>
                {l.fix && (
                  <button className="btn sm ghost" disabled={busy} onClick={() => void fix([l.fix!])}>
                    Nối
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
