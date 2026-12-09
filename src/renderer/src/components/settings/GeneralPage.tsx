/** Cài đặt → Chung: thư mục dự án / video Mẫu nhanh, kết nối Claude (MCP), cập nhật + nhật ký */
import { FolderOpen } from 'lucide-react'
import { api } from '../../api'
import { saveProject } from '../../App'
import { Field } from '../ui'
import { ClaudeMcpSection } from '../templates/TemplateSettings'
import { UpdateSettings } from '../Updates'
import { Block, type SettingsCtx } from './common'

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
      <Block id="folders" ctx={ctx}>
        <Field label="Thư mục dự án">
          <FolderInput value={s.projectsDir} placeholder={info?.projectsDir || 'Documents/AI Edit Studio'} title="Thư mục lưu dự án" onChange={(v) => edit((x) => void (x.projectsDir = v))} />
        </Field>
        <Field label="Video Mẫu nhanh">
          <FolderInput value={s.templates?.outDir} placeholder="Để trống = ~/Movies/NSV Edit" title="Thư mục xuất video Mẫu nhanh" onChange={(v) => edit((x) => void (x.templates = { ...x.templates, outDir: v }))} />
        </Field>
      </Block>
      {ctx.show('mcp') && <ClaudeMcpSection s={s} edit={edit} />}
      <Block id="updates" ctx={ctx}>
        <UpdateSettings autoCheck={s.updates?.autoCheck !== false} onAutoCheck={(v) => edit((x) => void (x.updates = { autoCheck: v }))} onSave={() => saveProject()} />
      </Block>
    </>
  )
}
