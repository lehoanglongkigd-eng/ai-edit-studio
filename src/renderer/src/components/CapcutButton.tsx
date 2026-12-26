/** (0.10) Nút «Mở trong CapCut»: ghi dự án thành dự án CapCut mới, sửa được từng lớp, rồi mở CapCut */
import { ExternalLink, FolderOpen, Loader2 } from 'lucide-react'
import { useState } from 'react'
import type { CapcutRequest, CapcutResult } from '@shared/ipc'
import { api, cleanError, isDesktop } from '../api'
import { editor } from '../store/editor'

export function useCapcut(): { busy: string | null; result: CapcutResult | null; run(key: string, req: CapcutRequest): Promise<void> } {
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<CapcutResult | null>(null)
  const run = async (key: string, req: CapcutRequest): Promise<void> => {
    setBusy(key)
    setResult(null)
    try {
      const r = await api.render.capcut(req)
      setResult(r)
      editor().notify(`Đã tạo dự án «${r.name}» trong CapCut.`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(null)
    }
  }
  return { busy, result, run }
}

export function CapcutIcon({ busy, size = 14 }: { busy: boolean; size?: number }) {
  return busy ? <Loader2 size={size} className="spin" /> : <ExternalLink size={size} />
}

export function CapcutResultNote({ r }: { r: CapcutResult }) {
  return (
    <div className="callout" style={{ marginTop: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <span style={{ flex: 1 }}>
          ✅ Dự án CapCut: <b>{r.name}</b> — {r.opened ? 'CapCut đang mở lên, bấm vào dự án này ở màn hình chính.' : r.running ? 'CapCut đang chạy sẵn: lưu việc đang làm, về màn hình chính rồi bấm vào dự án này.' : 'mở CapCut rồi bấm vào dự án này ở màn hình chính.'}
        </span>
        <button className="btn sm" disabled={!isDesktop} onClick={() => void api.render.reveal(r.folder)}>
          <FolderOpen size={12} /> Mở thư mục
        </button>
      </div>
      <ul className="hint" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
        {r.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
        <li>CapCut dùng thẳng file gốc trên máy — đừng xoá hay dời thư mục source và thư mục dự án.</li>
      </ul>
    </div>
  )
}
