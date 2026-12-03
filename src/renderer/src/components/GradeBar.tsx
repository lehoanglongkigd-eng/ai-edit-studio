/**
 * THANH CHỈNH MÀU TOÀN BÀI: bộ lọc có sẵn + cường độ, 4 thanh nhanh (sáng, tương phản, bão hoà, ấm/lạnh),
 * tự cân màu từng clip (đo khung hình) và khớp màu theo clip mẫu. Màu toàn bài là một lớp hiệu ứng
 * "Màu toàn bài" phủ cả timeline, nằm trên video & dưới chữ/sticker. Mọi thao tác Undo được.
 */
import { Pipette, RotateCcw, Wand2 } from 'lucide-react'
import { useState } from 'react'
import { COLOR_LOOKS, NEUTRAL_COLOR, applyLook, fullColor, isNeutralColor } from '@shared/color'
import { isVisualClip, type ColorAdjust, type Project } from '@shared/schema/project'
import { cloneDeep, findClip, markUserModified, projectGrade, setProjectGrade } from '@shared/timeline/ops'
import { api, cleanError, isDesktop } from '../api'
import { editor, useEditor } from '../store/editor'
import { Field, Section, Slider } from './ui'

type QuickKey = 'brightness' | 'contrast' | 'saturation' | 'temperature'

const QUICK: { k: QuickKey; label: string; min: number; max: number }[] = [
  { k: 'brightness', label: 'Sáng', min: -0.5, max: 0.5 },
  { k: 'contrast', label: 'Tương phản', min: 0.5, max: 1.8 },
  { k: 'saturation', label: 'Bão hoà', min: 0, max: 2 },
  { k: 'temperature', label: 'Ấm/Lạnh', min: -1, max: 1 },
]

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
const r3 = (v: number): number => Math.round(v * 1000) / 1000
const lookById = (id: string | undefined) => COLOR_LOOKS.find((l) => l.id === id) ?? COLOR_LOOKS[0]
/** Phần màu do bộ lọc (look) đóng góp */
const lookPart = (c: ColorAdjust | null | undefined): ColorAdjust => (c?.look ? applyLook(lookById(c.look), c.lookAmount ?? 1) : NEUTRAL_COLOR)

/** Đổi bộ lọc/cường độ nhưng GIỮ phần chỉnh tay của 4 thanh nhanh (độ lệch so với bộ lọc cũ) */
function relook(grade: ColorAdjust | null, id: string, amount: number): ColorAdjust {
  const prev = fullColor(lookPart(grade))
  const now = fullColor(grade)
  const next = applyLook(lookById(id), id === 'none' ? 0 : amount)
  const nf = fullColor(next)
  for (const q of QUICK) next[q.k] = r3(clamp(nf[q.k] + (now[q.k] - prev[q.k]), q.min, q.max))
  return next
}

/**
 * Gộp hiệu chỉnh "tự cân màu" vào màu sẵn có của clip: giữ bộ lọc & các chỉnh khác; các khoá do tự cân quản lý
 * (phơi sáng, nhiệt độ, sắc độ, độ sáng, tương phản) = giá trị của bộ lọc ⊕ hiệu chỉnh → bấm lại nhiều lần vẫn ra cùng kết quả.
 */
export function mergeBalance(cur: ColorAdjust | undefined, fix: ColorAdjust): ColorAdjust {
  const base = fullColor(lookPart(cur))
  const out: ColorAdjust = { ...NEUTRAL_COLOR, ...(cur ? cloneDeep(cur) : {}) }
  if (fix.exposure !== undefined) out.exposure = r3(clamp(base.exposure + fix.exposure, -2, 2))
  if (fix.temperature !== undefined) out.temperature = r3(clamp(base.temperature + fix.temperature, -1, 1))
  if (fix.tint !== undefined) out.tint = r3(clamp(base.tint + fix.tint, -1, 1))
  out.brightness = r3(clamp(base.brightness + fix.brightness, -1, 1))
  out.contrast = r3(clamp(base.contrast * fix.contrast, 0, 3))
  return out
}

export function GradeBar({ project }: { project: Project }) {
  const apply = useEditor((s) => s.apply)
  const [busy, setBusy] = useState<null | 'auto' | 'match'>(null)
  const grade = projectGrade(project)
  const cur = fullColor(grade)
  const look = grade?.look ?? 'none'
  const amount = grade?.lookAmount ?? 1

  const write = (label: string, color: ColorAdjust | null, key?: string): void =>
    apply(label, (d) => setProjectGrade(d, color && !isNeutralColor(color) ? color : null), { key: key ? `grade:${key}` : undefined })

  const autoBalance = async (): Promise<void> => {
    setBusy('auto')
    try {
      const r = await api.ai.gradeAuto(editor().project!)
      const entries = Object.entries(r.clips)
      if (!entries.length) return editor().notify('Không có clip hình nào đọc được để cân màu.', 'info')
      let n = 0
      apply('Tự cân màu', (d) => {
        for (const [id, fix] of entries) {
          const ref = findClip(d, id)
          if (!ref || ref.track.locked || !isVisualClip(ref.clip)) continue
          const c = ref.clip
          const next = mergeBalance(c.color, fix)
          if (isNeutralColor(next)) delete c.color
          else c.color = next
          markUserModified(c)
          n++
        }
      })
      editor().notify(`Đã cân sáng/cân trắng ${n} clip.`, 'success')
    } catch (e) {
      editor().notify(`Không tự cân màu được: ${cleanError(e)}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  const matchRef = async (): Promise<void> => {
    const files = await api.dialog.openFiles({ title: 'Chọn clip mẫu để khớp màu', filters: [{ name: 'Video/Ảnh', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'jpg', 'jpeg', 'png', 'webp'] }] })
    if (!files[0]) return
    setBusy('match')
    try {
      const color = await api.ai.gradeMatch(editor().project!, files[0])
      write('Khớp màu clip mẫu', color)
      editor().notify(isNeutralColor(color) ? 'Màu dự án đã gần giống clip mẫu — không cần chỉnh.' : 'Đã khớp màu toàn bài theo clip mẫu.', 'success')
    } catch (e) {
      editor().notify(`Không khớp màu được: ${cleanError(e)}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Section
      title="Màu toàn bài"
      right={
        <button className="btn sm ghost" title="Bỏ màu toàn bài" disabled={!grade} onClick={() => write('Bỏ màu toàn bài', null)}>
          <RotateCcw size={12} />
        </button>
      }
    >
      <div className="look-grid">
        {COLOR_LOOKS.map((l) => (
          <button key={l.id} className={`look ${look === l.id ? 'on' : ''}`} title={l.id === 'none' ? 'Không dùng bộ lọc' : l.name} onClick={() => write(`Màu toàn bài: ${l.id === 'none' ? 'Không' : l.name}`, relook(grade, l.id, look === l.id ? amount : 1))}>
            <i style={{ background: `linear-gradient(135deg, ${l.swatch[0]}, ${l.swatch[1]})` }} />
            <span>{l.id === 'none' ? 'Không' : l.name}</span>
          </button>
        ))}
      </div>
      {look !== 'none' && (
        <Field label="Cường độ">
          <Slider value={amount} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} parse={(s) => Number(s) / 100} onChange={(v) => write('Cường độ màu toàn bài', relook(grade, look, v), 'amount')} />
        </Field>
      )}
      {QUICK.map((q) => (
        <Field key={q.k} label={q.label}>
          <Slider value={cur[q.k]} min={q.min} max={q.max} step={0.01} onChange={(v) => write(`Màu toàn bài: ${q.label}`, { ...NEUTRAL_COLOR, ...grade, [q.k]: v }, q.k)} />
        </Field>
      ))}
      <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
        <button className="btn sm outline" disabled={!isDesktop || busy !== null} onClick={() => void autoBalance()} title="Đo khung hình từng clip rồi cân sáng, cân trắng về trung tính (giữ bộ lọc đang dùng)">
          <Wand2 size={12} /> {busy === 'auto' ? 'Đang cân…' : 'Tự cân màu'}
        </button>
        <button className="btn sm" disabled={!isDesktop || busy !== null} onClick={() => void matchRef()} title="Chọn một video/ảnh mẫu — chỉnh màu toàn bài cho giống tông của mẫu">
          <Pipette size={12} /> {busy === 'match' ? 'Đang khớp…' : 'Khớp màu clip mẫu'}
        </button>
      </div>
      <div className="hint" style={{ marginTop: 6 }}>Áp cho mọi video/ảnh trên timeline — không đổi màu chữ & sticker.</div>
    </Section>
  )
}
