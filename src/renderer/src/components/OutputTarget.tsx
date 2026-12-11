/** (0.9.8) «Tên video + Lưu vào» đặt NGAY ĐẦU mỗi luồng dựng: chọn một lần, lúc xuất file mang đúng tên, nằm đúng thư mục */
import { FolderOpen, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, isDesktop } from '../api'

const DIR_KEY = 'nsv.out.dir'

export const baseOf = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p
/** tên file hợp lệ trên cả Windows lẫn Mac */
export const safeFile = (s: string): string => s.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'video'

/** thư mục lưu chọn lần trước (dùng chung: Tạo dự án mới + Dựng AI) */
export function useOutDir(): [string | null, (v: string | null) => void] {
  const [dir, setDir] = useState<string | null>(() => {
    try {
      return localStorage.getItem(DIR_KEY) || null
    } catch {
      return null
    }
  })
  useEffect(() => {
    try {
      if (dir) localStorage.setItem(DIR_KEY, dir)
      else localStorage.removeItem(DIR_KEY)
    } catch {
      /* chế độ riêng tư: bỏ qua */
    }
  }, [dir])
  return [dir, setDir]
}

export function OutputTarget({
  name,
  onName,
  dir,
  onDir,
  placeholder = 'Dự án mới',
  defaultLabel = 'Thư mục dự án',
  defaultTitle = 'Mặc định: cạnh file dự án (Tài liệu / AI Edit Studio)',
  result,
  disabled,
}: {
  name: string
  onName: (v: string) => void
  dir: string | null
  onDir: (v: string | null) => void
  placeholder?: string
  defaultLabel?: string
  defaultTitle?: string
  /** dòng nhỏ cho biết file sẽ ra sao, vd «→ Review nồi chiên.mp4» */
  result?: string
  disabled?: boolean
}) {
  const pick = async (): Promise<void> => {
    const f = await api.dialog.openFolder({ title: 'Chọn thư mục lưu video' })
    if (f) onDir(f)
  }
  return (
    <div className="out-target">
      <label className="out-target-field">
        <span>Tên video</span>
        <input className="input" value={name} maxLength={80} disabled={disabled} onChange={(e) => onName(e.target.value)} placeholder={placeholder} />
      </label>
      <div className="out-target-field">
        <span>Lưu vào</span>
        <span className="path-chip" title={dir ?? defaultTitle}>
          <FolderOpen size={12} /> {dir ? baseOf(dir) : defaultLabel}
          {dir && !disabled && (
            <button className="icon-btn" title="Về thư mục mặc định" onClick={() => onDir(null)}>
              <X size={11} />
            </button>
          )}
        </span>
        <button className="btn sm ghost" disabled={!isDesktop || disabled} onClick={() => void pick()}>
          Chọn…
        </button>
      </div>
      {result && <div className="hint out-target-result" title={dir ? `${dir}` : undefined}>{result}</div>}
    </div>
  )
}
