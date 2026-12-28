/**
 * Cài đặt → AI → «Kiểm tra kết nối» (0.8): gọi thật từng dịch vụ đã cấu hình bằng lệnh miễn phí hoặc gần như miễn phí. Chỗ nào bật được
 * ngay thì có nút, sửa vào bản nháp, bấm Lưu để giữ.
 */
import { CheckCircle2, CircleSlash, Loader2, TriangleAlert, XCircle } from 'lucide-react'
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
  const [fixed, setFixed] = useState(false)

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

  /** bật một chỗ: sửa bản nháp rồi kiểm tra lại ngay trên bản nháp mới */
  const fix = async (fixes: HealthFix[]): Promise<void> => {
    const whisper = fixes.includes('asr-whisper') ? await api.ai.detectWhisper().catch(() => null) : null
    const next = draftOf(ctx.s)
    const done = fixes.filter((f) => applyHealthFix(next, f, whisper))
    if (!done.length) return setErr(fixes.includes('asr-whisper') && !whisper ? 'Máy không còn bộ nghe lời nói. Cài lại ở mục Nghe lời nói trong clip.' : '')
    ctx.edit((x) => void done.forEach((f) => applyHealthFix(x, f, whisper)))
    setFixed(true)
    await run(next)
  }

  const count = (st: HealthState): number => (res ? res.items.filter((i) => i.state === st).length : 0)

  return (
    <div className="ai-health">
      <div className="ai-health-bar">
        <button className="btn sm primary" disabled={busy} onClick={() => void run()}>
          {busy && <Loader2 size={13} className="spin" />} {res ? 'Kiểm tra lại' : 'Kiểm tra'}
        </button>
        {res && !busy && (
          <span className="hint">
            {[`${count('ok')} chạy tốt`, count('warn') ? `${count('warn')} nên bật` : '', count('error') ? `${count('error')} lỗi` : ''].filter(Boolean).join(', ')}
          </span>
        )}
      </div>
      {!res && !busy && <div className="hint">Xem Claude và các dịch vụ bạn đã dán khoá có đang chạy không. Gần như miễn phí.</div>}
      {err && <div className="ai-health-err">{err}</div>}
      {fixed && <div className="settings-note">Đã bật. Bấm Lưu ở dưới để giữ.</div>}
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
        </>
      )}
    </div>
  )
}
