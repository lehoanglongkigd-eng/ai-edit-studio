/** (0.17) kịch bản của một video, kèm mỗi ý dùng cảnh nào trong source: xem trước khi dựng, và xem lại ở lượt đã dựng */
import type { ReactNode } from 'react'
import type { JobPlan, PlanScript } from '@shared/templates/job'
import type { VideoForm } from '@shared/templates/form'
import { shortTitle } from '@shared/templates/own-script'
import { scriptAt } from './shots'

export function ScriptText({ plan, at, form, children }: { plan?: JobPlan; at: number; form: VideoForm; children?: ReactNode }) {
  const s = scriptAt(plan, at)
  if (!s) return <div className="script">{children}</div>
  const clips = new Map((plan?.clips ?? []).map((c) => [c.id, c]))
  const names = (ids: string[]): string => ids.flatMap((id) => (clips.get(id) ? [shortTitle(clips.get(id)!.what.split(';')[0] || clips.get(id)!.name, 70)] : [])).join('; ')
  const scene = (p: PlanScript['points'][number]): string => (p.image ? `Ảnh AI: ${p.image}` : !p.clipIds.length ? 'Source không có cảnh này' : `${p.near ? 'Cảnh gần nhất' : 'Cảnh'}: ${names(p.clipIds)}`)
  // chỉ có chữ trên hình thì tít chính là câu người xem đọc, không có lời riêng
  const text = form === 'text'
  return (
    <ol className="script">
      <li>
        <span>Mở đầu</span>
        <p>{text ? s.hookTitle || s.hook : s.hook}</p>
      </li>
      {s.points.map((p, i) => (
        <li key={i} className={p.image ? '' : !p.clipIds.length || p.near ? 'near' : ''}>
          <span>{p.label || (text ? `Câu ${i + 2}` : form === 'live' ? `Đoạn ${i + 2}` : `Ý ${i + 1}`)}</span>
          {!text && p.title && <b>{p.title}</b>}
          <p>{text ? p.title : p.say}</p>
          {form !== 'live' && <em>{scene(p)}</em>}
        </li>
      ))}
      {s.ending && (
        <li>
          <span>Kết</span>
          <p>{s.ending}</p>
        </li>
      )}
      {children}
    </ol>
  )
}
