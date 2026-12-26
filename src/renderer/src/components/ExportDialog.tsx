import { Download, FolderOpen, Image as ImageIcon, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ASPECT_PRESETS } from '@shared/aspect'
import { mediaUrl, thumbCostText, type ExportQuality, type HwInfo, type ThumbnailResult } from '@shared/ipc'
import { dirnameOf } from '@shared/paths'
import type { AspectRatio, Project } from '@shared/schema/project'
import { formatClock } from '@shared/time'
import { projectHookTitle, thumbTitleProject } from '@shared/thumbnail'
import { cloneDeep, projectDuration, setAspectRatio } from '@shared/timeline/ops'
import { api, cleanError, isDesktop } from '../api'
import { autoLearnAfterExport } from '../lib/actions'
import { copyrightedInUse } from '../lib/music'
import { buildTextOverlays } from '../lib/overlays'
import { editor, useEditor } from '../store/editor'
import { CapcutIcon, CapcutResultNote, useCapcut } from './CapcutButton'
import { ThumbNote } from './ThumbNote'
import { Field, Modal, Segmented, Toggle } from './ui'
import { safeFile } from './OutputTarget'


/** 0.9 — nhớ bật/tắt + ghi chú thumbnail giữa các lần xuất */
const THUMB_KEY = 'nsv.export.thumb'
function loadThumbPrefs(): { on: boolean; note: string } {
  try {
    const v = JSON.parse(localStorage.getItem(THUMB_KEY) ?? '{}') as { on?: unknown; note?: unknown }
    return { on: v.on === true, note: typeof v.note === 'string' ? v.note : '' }
  } catch {
    return { on: false, note: '' }
  }
}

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
  // 0.9 — thumbnail cho nền tảng
  const hook = projectHookTitle(project)
  const [thumbOn, setThumbOn] = useState(() => loadThumbPrefs().on)
  const [thumbNote, setThumbNote] = useState(() => loadThumbPrefs().note)
  const [thumbTitle, setThumbTitle] = useState(hook.title)
  const [thumbKicker, setThumbKicker] = useState('')
  const [thumbs, setThumbs] = useState<{ video: string; p: Project; r?: ThumbnailResult; err?: string; at: number }[]>([])
  const [thumbBusy, setThumbBusy] = useState(false)
  useEffect(() => localStorage.setItem(THUMB_KEY, JSON.stringify({ on: thumbOn, note: thumbNote })), [thumbOn, thumbNote])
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
      // (0.9.8) đã chọn nơi lưu lúc tạo dự án → đúng «<thư mục>/<tên>.mp4»; chưa chọn → cạnh file dự án như cũ
      const chosen = project.settings.exportDir
      const dir = chosen || (file ? dirnameOf(file) : info.projectsDir)
      const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
      setOutPath(`${dir}${sep}${safeFile(project.name)}${chosen ? '' : `_${ar.replace(':', 'x')}`}.mp4`)
    })
    return api.render.onProgress((e) => {
      if (e.level === 'warn') setNotice(e.message)
      else setProgress({ f: e.progress, msg: e.message })
    })
  }, [file, project.name, project.settings.exportDir, ar])

  /** tạo (lại) thumbnail cho các video vừa xuất — lỗi không làm hỏng video */
  const makeThumbs = async (list: { video: string; p: Project }[]): Promise<void> => {
    setThumbBusy(true)
    const out: typeof thumbs = []
    for (const [i, j] of list.entries()) {
      setProgress({ f: (i + 0.5) / list.length, msg: `Đang tạo thumbnail${list.length > 1 ? ` ${i + 1}/${list.length}` : ''} — Claude chọn khung, AI vẽ lại, app dán tít…` })
      try {
        const { width, height, aspectRatio } = j.p.settings
        const tp = thumbTitleProject(aspectRatio, thumbTitle, thumbKicker, { width, height })
        const titleOverlays = tp ? await buildTextOverlays(tp) : []
        const r = await api.render.thumbnail({ video: j.video, width, height, note: thumbNote.trim(), titleOverlays, hookSec: projectHookTitle(j.p).hookSec })
        out.push({ ...j, r, at: Date.now() })
      } catch (e) {
        out.push({ ...j, err: cleanError(e), at: Date.now() })
      }
    }
    setThumbs(out)
    setThumbBusy(false)
    setProgress(null)
    const ok = out.filter((t) => t.r).length
    if (ok) editor().notify(`Đã tạo ${ok} thumbnail`, 'success')
  }

  const missing = useEditor((s) => s.missing)
  const capcut = useCapcut()
  const run = async (): Promise<void> => {
    setError(null)
    setNotice(null)
    setElapsed(null)
    setDone([])
    setThumbs([])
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
      const made: { video: string; p: Project }[] = []
      for (const j of jobs) {
        setProgress({ f: 0, msg: `Đang chuẩn bị chữ (${j.p.settings.aspectRatio})…` })
        const overlays = await buildTextOverlays(j.p)
        const r = await api.render.exportVideo({ project: j.p, projectFile: file, outPath: j.out, textOverlays: overlays, quality, hardware })
        outs.push(r.outPath)
        made.push({ video: r.outPath, p: j.p })
      }
      setDone(outs)
      setElapsed((Date.now() - t0) / 1000)
      editor().notify(`Đã xuất ${outs.length} video`, 'success')
      void autoLearnAfterExport()
      if (thumbOn) await makeThumbs(made)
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
          <button
            className="btn"
            title="Tạo dự án CapCut mới từ timeline này: hình, chữ, giọng, nhạc nằm từng lớp để sửa tiếp"
            disabled={Boolean(progress) || Boolean(capcut.busy) || !isDesktop}
            onClick={() => void capcut.run('project', { project, file })}
          >
            <CapcutIcon busy={Boolean(capcut.busy)} /> Mở trong CapCut
          </button>
          <button className="btn primary" disabled={!outPath || Boolean(progress) || !isDesktop} onClick={() => void run()}>
            <Download size={14} /> {thumbOn ? 'Xuất + thumbnail' : 'Xuất'}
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
      <Field label="Thumbnail">
        <div>
          <Toggle checked={thumbOn} onChange={setThumbOn} label={`Tạo thumbnail cho nền tảng (${ar === '16:9' ? 'YouTube 1280×720' : `${project.settings.width}×${project.settings.height}`}, lưu _thumb.jpg cạnh video)`} />
          {thumbOn && (
            <div className="thumb-form">
              <ThumbNote value={thumbNote} onChange={setThumbNote} />
              <div className="thumb-title-row">
                <input className="input" style={{ maxWidth: 150 }} value={thumbKicker} maxLength={30} onChange={(e) => setThumbKicker(e.target.value)} placeholder="Nhãn (tuỳ chọn)" title="Nhãn nhỏ trên box tít, VD: CHẤN ĐỘNG — bỏ trống = không nhãn" />
                <input className="input" value={thumbTitle} maxLength={120} onChange={(e) => setThumbTitle(e.target.value)} placeholder="Tít trên ảnh (bỏ trống = ảnh không chữ)" title="Mặc định lấy tít hook của video" />
              </div>
            </div>
          )}
        </div>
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
      {capcut.result && <CapcutResultNote r={capcut.result} />}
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
      {thumbs.length > 0 && (
        <div className="thumb-results">
          {thumbs.map((t) => (
            <div key={t.video} className="thumb-result">
              {t.r ? (
                <>
                  <img src={`${mediaUrl(t.r.path)}?v=${t.at}`} alt="Thumbnail" className={t.p.settings.aspectRatio === '9:16' ? 'tall' : ''} />
                  <div className="thumb-meta">
                    <b>
                      <ImageIcon size={12} /> {t.r.path.split(/[\\/]/).pop()}
                    </b>
                    <span className="hint">
                      Khung giây {t.r.frameSec.toFixed(1)} ({t.r.by === 'claude' ? 'Claude chọn' : 'tự chọn'}) · {t.r.redrawn ? 'AI vẽ lại' : 'khung gốc'}
                      {t.r.titled ? ' · có tít' : ''}
                      {thumbCostText(t.r) ? ` · ${thumbCostText(t.r)}` : ''}
                    </span>
                    {t.r.warnings.map((w) => (
                      <span key={w} className="hint warn">
                        {w}
                      </span>
                    ))}
                    <button className="btn sm" onClick={() => void api.render.reveal(t.r!.path)}>
                      <FolderOpen size={12} /> Mở thư mục
                    </button>
                  </div>
                </>
              ) : (
                <div className="callout warn">Thumbnail lỗi: {t.err}</div>
              )}
            </div>
          ))}
          <button className="btn sm" disabled={thumbBusy || Boolean(progress)} onClick={() => void makeThumbs(thumbs.map(({ video, p }) => ({ video, p })))}>
            <RefreshCw size={12} /> Tạo lại thumbnail (theo ghi chú / tít mới)
          </button>
        </div>
      )}
      {!isDesktop && <div className="hint" style={{ marginTop: 10 }}>Xuất video chỉ có trong ứng dụng desktop.</div>}
    </Modal>
  )
}
