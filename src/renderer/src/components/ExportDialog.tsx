import { loadProjectFonts } from '../lib/fonts'
import { clearTextCache } from '../lib/textRaster'
import { Download, FolderOpen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ASPECT_PRESETS } from '@shared/aspect'
import type { ExportQuality, HwInfo, TextOverlay } from '@shared/ipc'
import { dirnameOf } from '@shared/paths'
import type { AspectRatio, Project } from '@shared/schema/project'
import { formatClock } from '@shared/time'
import { cloneDeep, projectDuration, setAspectRatio } from '@shared/timeline/ops'
import { api, cleanError, isDesktop } from '../api'
import { autoLearnAfterExport } from '../lib/actions'
import { copyrightedInUse } from '../lib/music'
import { exportTextOverlay } from '../lib/textRaster'
import { editor, useEditor } from '../store/editor'
import { Field, Modal, Segmented, Toggle } from './ui'

export async function buildTextOverlays(p: Project): Promise<TextOverlay[]> {
  // tải đủ phông (và độ đậm) dự án dùng trước khi vẽ chữ ra ảnh → không bị phông dự phòng
  await loadProjectFonts(p)
  clearTextCache()
  const out: TextOverlay[] = []
  const { width: W, height: H, aspectRatio: ar, fps } = p.settings
  for (const t of p.tracks) {
    if (t.type !== 'text' || t.hidden) continue
    for (const c of t.clips) {
      // bộ đếm có thể để chữ rỗng (chỉ hiện con số) → vẫn phải xuất
      if (c.type !== 'text' || !c.enabled || (!c.text.trim() && !c.counter)) continue
      out.push(exportTextOverlay(c, W, H, ar, fps))
      // nhường luồng giao diện khi có nhiều chữ động
      if (out.length % 20 === 0) await new Promise((r) => setTimeout(r, 0))
    }
  }
  return out
}

const safe = (s: string): string => s.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'video'

export function ExportDialog() {
  const project = useEditor((s) => s.project)!
  const risky = copyrightedInUse(project)
  const file = useEditor((s) => s.file)
  const [outPath, setOutPath] = useState('')
  const [quality, setQuality] = useState<ExportQuality>('standard')
  const [hardware, setHardwareState] = useState(true)
  const [hw, setHw] = useState<HwInfo | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [elapsed, setElapsed] = useState<number | null>(null)
  const [both, setBoth] = useState(false)
  const [progress, setProgress] = useState<{ f: number; msg: string } | null>(null)
  const [done, setDone] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const ar = project.settings.aspectRatio
  const other: AspectRatio = ar === '16:9' ? '9:16' : '16:9'

  useEffect(() => {
    void api.render.hwInfo().then(setHw, () => setHw(null))
    void api.settings.get().then((st) => setHardwareState(st.render?.hardware ?? true), () => undefined)
  }, [])
  /** nhớ lựa chọn tăng tốc phần cứng cho lần sau */
  const setHardware = (v: boolean): void => {
    setHardwareState(v)
    void api.settings
      .get()
      .then(({ secrets: _s, ...cur }) => api.settings.update({ settings: { ...cur, render: { hardware: v } } }))
      .catch(() => undefined)
  }

  useEffect(() => {
    void api.app.info().then((info) => {
      const dir = file ? dirnameOf(file) : info.projectsDir
      const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
      setOutPath(`${dir}${sep}${safe(project.name)}_${ar.replace(':', 'x')}.mp4`)
    })
    return api.render.onProgress((e) => {
      if (e.level === 'warn') setNotice(e.message)
      else setProgress({ f: e.progress, msg: e.message })
    })
  }, [file, project.name, ar])

  const missing = useEditor((s) => s.missing)
  const run = async (): Promise<void> => {
    setError(null)
    setNotice(null)
    setElapsed(null)
    setDone([])
    const t0 = Date.now()
    if (missing.length) {
      setError(`Còn ${missing.length} media bị thiếu — hãy "Tìm lại…" trên timeline trước khi xuất.`)
      return
    }
    const jobs: { p: Project; out: string }[] = [{ p: project, out: outPath }]
    if (both) {
      const p2 = cloneDeep(project)
      setAspectRatio(p2, other)
      jobs.push({ p: p2, out: outPath.replace(/(_\d+x\d+)?\.mp4$/i, `_${other.replace(':', 'x')}.mp4`) })
    }
    try {
      const outs: string[] = []
      for (const j of jobs) {
        setProgress({ f: 0, msg: `Đang chuẩn bị chữ (${j.p.settings.aspectRatio})…` })
        const overlays = await buildTextOverlays(j.p)
        const r = await api.render.exportVideo({ project: j.p, projectFile: file, outPath: j.out, textOverlays: overlays, quality, hardware })
        outs.push(r.outPath)
      }
      setDone(outs)
      setElapsed((Date.now() - t0) / 1000)
      editor().notify(`Đã xuất ${outs.length} video`, 'success')
      void autoLearnAfterExport()
    } catch (e) {
      setError(cleanError(e))
    } finally {
      setProgress(null)
    }
  }

  return (
    <Modal
      title="Xuất video"
      icon={<Download size={16} color="var(--accent)" />}
      onClose={() => !progress && editor().set('dialog', null)}
      width={620}
      footer={
        <>
          {progress ? (
            <button className="btn" onClick={() => void api.render.cancel()}>
              Huỷ
            </button>
          ) : (
            <button className="btn" onClick={() => editor().set('dialog', null)}>
              Đóng
            </button>
          )}
          <button className="btn primary" disabled={!outPath || Boolean(progress) || !isDesktop} onClick={() => void run()}>
            <Download size={14} /> Xuất
          </button>
        </>
      }
    >
      <Field label="Lưu tại">
        <div style={{ display: 'flex', gap: 6 }}>
          <input className="input" value={outPath} onChange={(e) => setOutPath(e.target.value)} />
          <button
            className="btn sm"
            onClick={async () => {
              const p = await api.dialog.saveFile({ title: 'Lưu video', defaultPath: outPath, filters: [{ name: 'MP4', extensions: ['mp4'] }] })
              if (p) setOutPath(p.endsWith('.mp4') ? p : `${p}.mp4`)
            }}
          >
            Chọn…
          </button>
        </div>
      </Field>
      <Field label="Định dạng">
        <span>
          <b>{ASPECT_PRESETS[ar].label}</b> · {project.settings.width}×{project.settings.height} · {project.settings.fps}fps · H.264/AAC MP4 · {formatClock(projectDuration(project))}
        </span>
      </Field>
      <Field label="Chất lượng">
        <Segmented<ExportQuality>
          value={quality}
          onChange={setQuality}
          options={[
            { value: 'draft', label: 'Nháp (nhanh)' },
            { value: 'standard', label: 'Chuẩn' },
            { value: 'high', label: 'Cao' },
          ]}
        />
      </Field>
      <Field label="Tăng tốc">
        <div>
          <Toggle
            checked={hardware && Boolean(hw?.encoder)}
            onChange={setHardware}
            disabled={!hw?.encoder}
            label={hw?.encoder ? `Dùng GPU: ${hw.encoderLabel} (mã hoá${hw.decode ? ' + giải mã' : ''})` : hw ? 'Máy này không có bộ mã hoá GPU dùng được' : 'Đang dò GPU…'}
          />
          <div className="hint" style={{ marginTop: 4 }}>
            Luôn dựng song song nhiều khúc theo số nhân CPU. GPU lỗi giữa chừng → tự chuyển sang mã hoá phần mềm.
          </div>
        </div>
      </Field>
      <Field label="Hai định dạng">
        <Toggle checked={both} onChange={setBoth} label={`Xuất thêm bản ${ASPECT_PRESETS[other].label} (${ASPECT_PRESETS[other].platform})`} />
      </Field>
      {progress && (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
            <span>{progress.msg}</span>
            <span className="timecode">{Math.round(progress.f * 100)}%</span>
          </div>
          <div className="progress">
            <div style={{ width: `${progress.f * 100}%` }} />
          </div>
        </div>
      )}
      {risky.length > 0 && (
        <div className="callout warn" style={{ marginTop: 12 }}>
          <b>© Nhạc có bản quyền:</b> {risky.map((a) => a.name).join(', ')} — đăng lên TikTok/YouTube/Facebook có thể bị tắt tiếng, chặn hoặc khiếu nại. Nên thay bằng nhạc có giấy phép (tab Âm thanh).
        </div>
      )}
      {notice && (
        <div className="callout warn" style={{ marginTop: 12 }}>
          {notice}
        </div>
      )}
      {error && (
        <div className="callout warn" style={{ marginTop: 12, whiteSpace: 'pre-wrap', maxHeight: 180, overflow: 'auto' }}>
          {error}
        </div>
      )}
      {done.map((d) => (
        <div key={d} className="callout" style={{ marginTop: 10, display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
            ✅ {d}
            {elapsed !== null && d === done[done.length - 1] && <span className="hint"> · xong trong {elapsed.toFixed(1)}s</span>}
          </span>
          <button className="btn sm" onClick={() => void api.render.reveal(d)}>
            <FolderOpen size={12} /> Mở thư mục
          </button>
        </div>
      ))}
      {!isDesktop && <div className="hint" style={{ marginTop: 10 }}>Xuất video chỉ có trong ứng dụng desktop.</div>}
    </Modal>
  )
}
