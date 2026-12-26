/** (0.11) KẾ HOẠCH DỰNG: app hiểu gì trong source, kịch bản ra sao, mỗi ý dùng cảnh nào — xem trước khi dựng và xem lại sau khi dựng */
import { Film, Image as ImageIcon, Pencil, Type } from 'lucide-react'
import { useState } from 'react'
import type { JobPlan } from '@shared/templates/job'

export function PlanView({ plan, onEdit }: { plan: JobPlan; onEdit?(): void }) {
  // (0.14) mỗi video một kịch bản → chọn video để xem
  const takes = plan.scripts ?? (plan.script ? [plan.script] : [])
  const [at, setAt] = useState(0)
  const s = takes[at] ?? takes[0]
  const name = new Map(plan.clips.map((c) => [c.id, c]))
  const used = plan.clips.filter((c) => !c.skip)
  const skipped = plan.clips.filter((c) => c.skip)
  const shots = (ids: string[], image?: string, near?: boolean) => (
    <div className="plan-shots">
      {near && <span className="plan-shot none">Source không có cảnh đúng việc, lấy cảnh gần nhất:</span>}
      {ids.map((id) => {
        const c = name.get(id)
        return (
          c && (
            <span key={id} className="plan-shot" title={c.what || c.name}>
              {c.kind === 'image' ? <ImageIcon size={11} /> : <Film size={11} />} {c.what || c.name}
            </span>
          )
        )
      })}
      {image && (
        <span className="plan-shot ai" title={image}>
          <ImageIcon size={11} /> Ảnh AI: {image}
        </span>
      )}
      {!ids.length && !image && (
        <span className="plan-shot none">
          <Type size={11} /> Source không có cảnh này
        </span>
      )}
    </div>
  )
  return (
    <div className="plan">
      <p className="plan-about">
        {used.length ? `Đã xem ${used.length} clip và ảnh dùng được` : 'Source chưa có clip nào dùng được'}
        {skipped.length ? `, bỏ ${skipped.length} clip` : ''}
        {plan.topic ? `. Nội dung: ${plan.topic.replace(/\.$/, '')}` : ''}.{takes.length > 1 ? ` ${takes.length} video, mỗi video một kịch bản.` : s ? ` Lời đọc khoảng ${plan.sec} giây.` : ' Claude viết lời và chọn thứ tự cảnh lúc dựng.'}
      </p>
      {takes.length > 1 && s && (
        <>
          <div className="chip-set">
            {takes.map((x, i) => (
              <button key={i} className={`chip-toggle ${x === s ? 'on' : ''}`} aria-pressed={x === s} title={x.hookTitle} onClick={() => setAt(i)}>
                Video {i + 1}
              </button>
            ))}
          </div>
          <p className="hint plan-angle">
            {s.topic ? `Chủ đề bạn chọn: ${s.topic.replace(/\.$/, '')}. ` : ''}
            {s.angle ? `Góc kể: ${s.angle.replace(/\.$/, '')}. ` : ''}Lời đọc khoảng {s.sec ?? plan.sec} giây.
          </p>
        </>
      )}
      {s && (
        <ol className="plan-list">
          <li>
            <b>Mở đầu{s.hookTitle && s.hookTitle !== s.hook ? `: ${s.hookTitle}` : ''}</b>
            <p>{s.hook}</p>
            {s.hookClip && shots([s.hookClip])}
          </li>
          {s.points.map((p, i) => (
            <li key={i}>
              <b>
                {p.label ? `${p.label}: ` : ''}
                {p.title}
              </b>
              <p>{p.say}</p>
              {shots(p.clipIds, p.image, p.near)}
            </li>
          ))}
          {s.ending && (
            <li>
              <b>Kết</b>
              <p>{s.ending}</p>
            </li>
          )}
        </ol>
      )}
      {onEdit && s && (
        <button className="btn sm" onClick={onEdit}>
          <Pencil size={12} /> {takes.length > 1 ? `Sửa ${takes.length} kịch bản này` : 'Sửa kịch bản này'}
        </button>
      )}
      {plan.clips.length > 0 && (
        <details className="cmd-facts">
          <summary>App hiểu gì trong từng clip</summary>
          <ul className="plan-clips">
            {[...used, ...skipped].map((c) => (
              <li key={c.id} className={c.skip ? 'off' : ''}>
                <b>{c.name}</b> {c.what || 'chưa rõ nội dung'}
                {c.skip ? ` (bỏ: ${c.skip})` : ''}
              </li>
            ))}
          </ul>
        </details>
      )}
      {plan.warnings.length > 0 && (
        <ul className="hint plan-warn">
          {plan.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
