/**
 * MỤC "MÀU" (cột trái): mọi chỉnh màu ở một chỗ.
 *  - Màu toàn bài (bộ lọc, cường độ, 4 thanh nhanh, tự cân màu, khớp màu clip mẫu)
 *  - Màu clip đang chọn (bộ lọc riêng, chỉnh tay, HSL, sao chép / dán, áp cho tất cả)
 * Bảng Thuộc tính chỉ còn nút «Chỉnh màu» mở mục này.
 */
import { Contrast } from 'lucide-react'
import { COLOR_LOOKS, isNeutralColor } from '@shared/color'
import { isNeutralHsl } from '@shared/hsl'
import type { ColorAdjust, ImageClip, VideoClip } from '@shared/schema/project'
import { findClip, projectGrade } from '@shared/timeline/ops'
import { editor, useEditor } from '../store/editor'
import { ColorPanel } from './ColorPanel'
import { GradeBar } from './GradeBar'
import { Section } from './ui'

/** Tóm tắt màu: "Ấm áp 80%", "chỉnh tay", "chưa chỉnh" */
export function colorSummary(c: ColorAdjust | null | undefined): string {
  if (!c || (isNeutralColor(c) && isNeutralHsl(c.hsl))) return 'chưa chỉnh'
  const look = c.look && c.look !== 'none' ? COLOR_LOOKS.find((l) => l.id === c.look)?.name : null
  if (look) return `${look} ${Math.round((c.lookAmount ?? 1) * 100)}%`
  return 'chỉnh tay'
}

/** Nút gọn trong bảng Thuộc tính: tóm tắt + mở mục Màu */
export function ColorJump({ title, summary }: { title: string; summary: string }) {
  return (
    <Section title={title}>
      <div className="color-jump">
        <span className="hint" style={{ margin: 0 }}>
          {summary}
        </span>
        <button className="btn sm outline" onClick={() => editor().set('panel', 'color')}>
          <Contrast size={12} /> Chỉnh màu → mở mục Màu
        </button>
      </div>
    </Section>
  )
}

export function ColorTab() {
  const project = useEditor((s) => s.project)
  const selection = useEditor((s) => s.selection)
  if (!project) return null
  const ref = selection.length === 1 ? findClip(project, selection[0]) : null
  const clip = ref && (ref.clip.type === 'video' || ref.clip.type === 'image') ? (ref.clip as VideoClip | ImageClip) : null
  const grade = projectGrade(project)
  return (
    <div className="color-tab">
      <GradeBar project={project} />
      {clip ? (
        <>
          <div className="color-tab-clip">
            <b>Màu clip đang chọn</b>
            <span className="hint" style={{ margin: 0 }} title={clip.name}>
              {clip.name ? `${clip.name} · ` : ''}
              {colorSummary(clip.color)}
            </span>
          </div>
          <ColorPanel clip={clip} />
        </>
      ) : (
        <Section title="Màu clip đang chọn">
          <div className="hint">
            {selection.length > 1
              ? 'Đang chọn nhiều clip — chọn một clip video / ảnh để chỉnh màu riêng (hoặc chỉnh một clip rồi bấm «Áp cho tất cả»).'
              : ref
                ? 'Clip đang chọn không phải video / ảnh — màu chỉ áp cho video và ảnh.'
                : 'Bấm một clip video / ảnh trên timeline để chỉnh màu riêng clip đó (chồng lên màu toàn bài).'}
          </div>
          {grade && <div className="hint">Màu toàn bài hiện tại: {colorSummary(grade)}.</div>}
        </Section>
      )}
    </div>
  )
}
