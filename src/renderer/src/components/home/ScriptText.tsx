/**
 * (0.17) kịch bản của một video, kèm mỗi ý dùng cảnh nào trong source: xem trước khi dựng, và xem lại ở lượt đã dựng.
 * (0.18) Video chỉ có nhạc thì không có lời để đọc: hiện các cảnh theo thứ tự chiếu, lấy từ giây nào, rê chuột vào là phát đúng khúc đó
 */
import type { ReactNode } from 'react'
import type { JobPlan, PlanScript } from '@shared/templates/job'
import type { VideoForm } from '@shared/templates/form'
import { shortTitle } from '@shared/templates/own-script'
import { Thumb } from './Frame'
import { Peek, usePeek } from './Peek'
import { scriptAt } from './shots'

const secs = (v: number): string => v.toFixed(1).replace('.', ',')

function ShotStrip({ plan, script }: { plan?: JobPlan; script: PlanScript }) {
  const peek = usePeek()
  const clips = new Map((plan?.clips ?? []).map((c) => [c.id, c]))
  return (
    <>
      {script.angle && <p className="mode-say">{script.angle}</p>}
      <ol className="strip" aria-label="Các cảnh theo thứ tự chiếu">
        {script.points.map((p, i) => {
          const c = clips.get(p.clipIds[0])
          const say = p.at ? `Giây ${secs(p.at.from)} đến ${secs(p.at.to)}${p.slow ? ', chậm' : ''}` : 'Ảnh'
          const what = shortTitle(p.title || c?.name || '', 70)
          const show = (e: { currentTarget: HTMLElement }): void => {
            if (c?.path) peek.show({ path: c.path, kind: c.kind, len: c.durationSec, name: what, note: `${say}, trong ${c.name}`, from: e.currentTarget.getBoundingClientRect(), ...(p.at ? { sec: p.at.from, until: p.at.to } : {}) })
          }
          return (
            <li key={i} tabIndex={0} onPointerEnter={show} onPointerLeave={peek.hide} onFocus={show} onBlur={peek.hide}>
              <Thumb shot={c?.path ? { path: c.path, ...(p.at ? { sec: Math.round((p.at.from + p.at.to) * 5) / 10 } : {}) } : null} />
              <b>{say}</b>
              <span>{what}</span>
            </li>
          )
        })}
      </ol>
      <Peek at={peek.at} beside={null} />
    </>
  )
}

export function ScriptText({ plan, at, form, children }: { plan?: JobPlan; at: number; form: VideoForm; children?: ReactNode }) {
  const s = scriptAt(plan, at)
  if (!s) return <div className="script">{children}</div>
  if (form === 'music') return <ShotStrip {...(plan ? { plan } : {})} script={s} />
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
