/** Cài đặt → Chung: màu nhấn, nơi lưu, ra lệnh từ Claude, cập nhật + nhật ký, dọn dung lượng */
import { FolderOpen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { ACCENTS, accentOf } from '@shared/accent'
import type { CacheUsage } from '@shared/ipc'
import { api, cleanError } from '../../api'
import { editor } from '../../store/editor'
import { Field } from '../ui'
import { ClaudeMcpSection } from '../templates/TemplateSettings'
import { UpdateSettings } from '../Updates'
import { Block, fmtBytes, type SettingsCtx } from './common'

function FolderInput({ value, placeholder, title, onChange }: { value: string | undefined; placeholder?: string; title: string; onChange(v: string | undefined): void }) {
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      <input className="input" placeholder={placeholder} value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} />
      <button
        className="btn sm"
        title="Chọn thư mục…"
        onClick={async () => {
          const f = await api.dialog.openFolder({ title })
          if (f) onChange(f)
        }}
      >
        <FolderOpen size={12} />
      </button>
    </div>
  )
}

export function GeneralPage({ ctx }: { ctx: SettingsCtx }) {
  const { s, info, edit } = ctx
  return (
    <>
      <Block id="look" ctx={ctx}>
        <div className="accents" role="group" aria-label="Màu nhấn">
          {ACCENTS.map((a) => (
            <button key={a.id} aria-pressed={accentOf(s.look?.accent).id === a.id} onClick={() => edit((x) => void (x.look = { accent: a.id }))}>
              <i style={{ background: `linear-gradient(180deg, ${a.top}, ${a.low})` }} />
              {a.name}
            </button>
          ))}
        </div>
      </Block>
      <Block id="folders" ctx={ctx}>
        <Field label="Ảnh bìa, giọng đọc">
          <FolderInput value={s.projectsDir} placeholder={info?.projectsDir || 'Documents/AI Edit Studio'} title="Thư mục lưu ảnh bìa, giọng đọc và bản dựng" onChange={(v) => edit((x) => void (x.projectsDir = v))} />
        </Field>
        <Field label="Video xuất">
          <FolderInput value={s.templates?.outDir} placeholder={info?.outDir || 'Videos/CUKCUK'} title="Thư mục lưu video app tự xuất" onChange={(v) => edit((x) => void (x.templates = { ...x.templates, outDir: v }))} />
        </Field>
      </Block>
      {ctx.show('mcp') && <ClaudeMcpSection s={s} edit={edit} />}
      <Block id="updates" ctx={ctx}>
        <UpdateSettings autoCheck={s.updates?.autoCheck !== false} onAutoCheck={(v) => edit((x) => void (x.updates = { autoCheck: v }))} />
      </Block>
      <Block id="cache" ctx={ctx}>
        <CacheBox />
      </Block>
    </>
  )
}

/** Dung lượng userData/cache + nút dọn phần làm lại được (không đụng file dự án còn dùng) */
function CacheBox() {
  const [u, setU] = useState<CacheUsage | null>(null)
  const [busy, setBusy] = useState(false)
  const load = (): void => void api.app.cacheUsage().then(setU, () => setU(null))
  useEffect(load, [])
  const clear = async (): Promise<void> => {
    setBusy(true)
    try {
      const freed = await api.app.clearCache()
      editor().notify(`Đã dọn ${fmtBytes(freed)}.`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(false)
      load()
    }
  }
  return (
    <>
      <Field label="Đang dùng">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="hint" style={{ margin: 0 }}>
            {u ? `${fmtBytes(u.bytes)}, dọn được ${fmtBytes(u.clearable)}` : 'Đang đo…'}
          </span>
          <button className="btn sm" disabled={busy || !u?.clearable} onClick={() => void clear()}>
            {busy ? 'Đang dọn…' : 'Dọn'}
          </button>
        </div>
      </Field>
      <div className="hint">
        Đây là phần app nhớ sẵn để khỏi xem lại source. Dọn xong thì lượt dựng sau chậm hơn, và AI xem hình có thể tính phí lại.
      </div>
    </>
  )
}
