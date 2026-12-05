/**
 * Nút «Tự cài nhận lời nói» (whisper.cpp + model) — ở Cài đặt AI, Mẫu nhanh (thân «Giọng của mẫu») và Tự động dựng.
 * Lượt cài chạy ở main, chung cho cả app: đóng hộp thoại vẫn tải tiếp, mở lại thấy cùng tiến độ; xong thì Cài đặt đã bật whisper.cpp.
 */
import { AlertTriangle, CheckCircle2, Download, Loader2, RefreshCw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { WhisperInstallEvent, WhisperStatus } from '@shared/ipc'
import type { PublicSettings } from '@shared/schema/settings'
import { api, cleanError } from '../api'
import { editor } from '../store/editor'

const STEP: Record<NonNullable<WhisperInstallEvent['step']>, string> = {
  plan: 'Đang chuẩn bị…',
  binary: 'Đang tải chương trình whisper.cpp',
  check: 'Đang chạy thử chương trình…',
  model: 'Đang tải model nhận lời nói',
  save: 'Đang lưu cài đặt…',
}
const MB = 2 ** 20

function rate(e: WhisperInstallEvent): string {
  if (!e.bytesPerSec || e.received == null || !e.total) return ''
  const s = (e.total - e.received) / e.bytesPerSec
  return ` · ${(e.bytesPerSec / MB).toFixed(1)} MB/s · còn ~${s < 60 ? `${Math.max(1, Math.round(s))} giây` : `${Math.round(s / 60)} phút`}`
}

export function WhisperSetup({ onInstalled }: { onInstalled(s: PublicSettings, r: { binaryPath: string; modelPath: string }): void }) {
  const [st, setSt] = useState<WhisperStatus | null>(null)
  const [ev, setEv] = useState<WhisperInstallEvent>({ state: 'idle' })
  const cb = useRef(onInstalled)
  cb.current = onInstalled

  /** việc cần làm (đã có gì, còn tải bao nhiêu MB); `withProgress` = lấy cả lượt cài đang chạy ở main (khi mới mở) */
  const refresh = (withProgress = false): Promise<void> =>
    api.ai.whisperStatus().then(
      (s) => {
        setSt(s)
        // lượt cài xong từ trước (người dùng có thể đã tắt lại trong Cài đặt) → không tự bật lại, hiện nút như thường
        if (withProgress) setEv(s.progress.state === 'done' ? { state: 'idle' } : s.progress)
      },
      () => setSt(null),
    )
  const finish = (e: WhisperInstallEvent): void => {
    if (e.state !== 'done' || !e.binaryPath || !e.modelPath) return
    const r = { binaryPath: e.binaryPath, modelPath: e.modelPath }
    void api.settings.get().then((s) => cb.current(s, r), () => undefined)
  }

  useEffect(() => {
    void refresh(true)
    return api.ai.onWhisperInstall((e) => {
      setEv(e)
      if (e.state === 'done') {
        editor().notify('Đã cài và bật nhận lời nói (whisper.cpp) — app nghe được lời trong clip', 'success')
        finish(e)
      }
    })
  }, [])

  const start = async (): Promise<void> => {
    setEv({ state: 'running', step: 'plan' })
    let r: WhisperInstallEvent
    try {
      r = await api.ai.installWhisper()
    } catch (e) {
      r = { state: 'error', message: cleanError(e), code: 'broken' }
    }
    setEv(r)
    // cập nhật số MB còn phải tải (sau huỷ / lỗi mạng → «Tải tiếp»)
    if (r.state !== 'done') await refresh()
  }

  if (!st) return null
  const { plan } = st

  if (ev.state === 'running')
    return (
      <div className="whisper-setup">
        <div className="whisper-row">
          <Loader2 size={13} className="spin" />
          <span>{STEP[ev.step ?? 'plan']}</span>
          {ev.total ? (
            <span className="hint">
              {Math.round((ev.received ?? 0) / MB)}/{Math.round(ev.total / MB)} MB{rate(ev)}
            </span>
          ) : null}
          <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => void api.ai.cancelWhisperInstall()}>
            <X size={12} /> Huỷ
          </button>
        </div>
        {ev.total ? (
          <div className="progress">
            <div style={{ width: `${Math.min(100, (100 * (ev.received ?? 0)) / ev.total)}%` }} />
          </div>
        ) : null}
        <div className="hint">Đóng hộp thoại này app vẫn tải tiếp. Mạng rớt thì bấm lại để tải tiếp phần còn lại.</div>
      </div>
    )

  if (ev.state === 'done')
    return (
      <div className="hint whisper-ok">
        <CheckCircle2 size={12} /> Đã bật nhận lời nói (whisper.cpp), chạy offline trên máy.
      </div>
    )

  if (plan.binary.status === 'brew')
    return (
      <div className="whisper-setup">
        <div className="hint">
          Máy Mac: mở Terminal, chạy <code>brew install whisper-cpp</code>, xong bấm Kiểm tra lại. App sẽ tự tải model{plan.model.status === 'download' ? ` (${plan.model.mb} MB)` : ''} và bật luôn.
        </div>
        <div className="whisper-row">
          <button className="btn sm" onClick={() => void refresh()}>
            <RefreshCw size={12} /> Kiểm tra lại
          </button>
        </div>
      </div>
    )

  if (plan.binary.status === 'unsupported') return <div className="hint">Máy này chưa tự cài được. Hãy cài whisper.cpp thủ công rồi điền đường dẫn ở Cài đặt AI → Nhận dạng giọng nói.</div>

  const err = ev.state === 'error' && ev.code !== 'cancel' ? ev : null
  const ready = plan.downloadMB === 0
  const resume = plan.model.status === 'download' && (plan.model.doneMB ?? 0) > 0
  return (
    <div className="whisper-setup">
      {err && (
        <div className="hint whisper-err">
          <AlertTriangle size={12} />
          <span>{err.message}</span>
        </div>
      )}
      <div className="whisper-row">
        <button className="btn sm primary" onClick={() => void start()}>
          <Download size={12} />{' '}
          {ready ? 'Bật whisper.cpp (đã có trên máy)' : err ? `Thử lại${resume ? ` (còn ${plan.downloadMB} MB)` : ''}` : resume ? `Tải tiếp (còn ${plan.downloadMB} MB)` : `Tự cài nhận lời nói (tải ${plan.downloadMB} MB)`}
        </button>
        {err?.code === 'vcredist' && (
          <button className="btn sm" onClick={() => void api.ai.openVcRedist()}>
            Tải bộ VC++ (Microsoft)
          </button>
        )}
      </div>
      {!ready && !err && (
        <div className="hint">
          Cài whisper.cpp và model large-v3-turbo vào máy để nhận lời tiếng Việt offline, không mất phí.{ev.state === 'error' && ev.code === 'cancel' ? ' Đã tạm dừng, bấm để tải tiếp.' : ''}
        </div>
      )}
    </div>
  )
}
