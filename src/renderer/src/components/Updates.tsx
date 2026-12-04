import { ArrowDownToLine, FileText, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { api } from '../api'
import { checkForUpdates, describeUpdate, installUpdate, openUpdateDownload } from '../lib/update'
import { useEditor } from '../store/editor'
import { Toggle } from './ui'

/** Nút trên thanh tiêu đề khi có bản mới */
export function UpdateButton({ onSave }: { onSave: () => Promise<void> }) {
  const u = useEditor((s) => s.update)
  const installing = useEditor((s) => Boolean(s.busy?.startsWith('Đang cài bản mới')))
  if (!u) return null
  const tip = u.notes ? `Có gì mới:\n${u.notes}` : undefined
  if (u.state === 'downloading') {
    return (
      <span className="badge accent update-pill" title={tip}>
        <RefreshCw size={11} className="spin" /> Đang tải bản {u.version} · {u.percent ?? 0}%
      </span>
    )
  }
  if (u.state === 'downloaded') {
    return (
      <button className="btn sm update-pill ready" title={tip} disabled={installing} onClick={() => void installUpdate(onSave)}>
        <RefreshCw size={13} className={installing ? 'spin' : undefined} /> {installing ? 'Đang cài bản mới…' : `Khởi động lại để cập nhật ${u.version}`}
      </button>
    )
  }
  if (u.state === 'available' && !u.autoInstall) {
    return (
      <button className="btn sm outline update-pill" title={tip} onClick={() => void openUpdateDownload()}>
        <ArrowDownToLine size={13} /> Tải bản mới {u.version}
      </button>
    )
  }
  return null
}

/** Mục "Cập nhật ứng dụng" trong Cài đặt */
export function UpdateSettings({ autoCheck, onAutoCheck, onSave }: { autoCheck: boolean; onAutoCheck: (v: boolean) => void; onSave: () => Promise<void> }) {
  const u = useEditor((s) => s.update)
  const [busy, setBusy] = useState(false)
  const showNotes = u?.notes && (u.state === 'available' || u.state === 'downloading' || u.state === 'downloaded')
  return (
    <>
      <div className="kv">
        <div>Phiên bản</div>
        <div>{u?.current ?? '—'}</div>
        <div>Trạng thái</div>
        <div>{describeUpdate(u)}</div>
      </div>
      {showNotes && <pre className="update-notes">{u.notes}</pre>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
        <button
          className="btn sm"
          disabled={busy || u?.state === 'checking' || u?.state === 'disabled'}
          onClick={async () => {
            setBusy(true)
            await checkForUpdates()
            setBusy(false)
          }}
        >
          <RefreshCw size={13} className={busy || u?.state === 'checking' ? 'spin' : undefined} /> Kiểm tra cập nhật
        </button>
        {u?.state === 'downloaded' && (
          <button className="btn sm primary" onClick={() => void installUpdate(onSave)}>
            Khởi động lại để cập nhật {u.version}
          </button>
        )}
        {u?.state === 'available' && !u.autoInstall && (
          <button className="btn sm outline" onClick={() => void openUpdateDownload()}>
            <ArrowDownToLine size={13} /> Tải bản mới {u.version}
          </button>
        )}
        <button className="btn sm ghost" title="Mở thư mục chứa nsv-edit.log — gửi file này cho người hỗ trợ khi app lỗi hoặc văng" onClick={() => void api.app.openLogs()}>
          <FileText size={13} /> Mở thư mục nhật ký
        </button>
        <span className="spacer" />
        <Toggle checked={autoCheck} onChange={onAutoCheck} label="Tự kiểm tra bản mới khi mở app" />
      </div>
      <div className="hint" style={{ marginTop: 6 }}>
        Cập nhật chỉ thay phần mềm — dự án, kiểu edit, cài đặt và API key được giữ nguyên.
      </div>
    </>
  )
}
