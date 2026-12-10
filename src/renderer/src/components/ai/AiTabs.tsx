/**
 * HỘP «DỰNG VIDEO AI» (0.9) — một lối vào cho mọi cách dựng bằng AI, chia tab:
 *  Mẫu nhanh ⚡ (TemplateDialog) · Edit theo mẫu (SampleStudio) · Từ thư mục dự án (AutoEditDialog: thư mục / kịch bản +
 *  media / montage) · Viết kịch bản & voice (lối sang trang Kịch bản — trang rộng nên không nằm trong hộp).
 * Mỗi tab vẫn là hộp riêng (giữ nguyên logic), cùng tiêu đề + bề rộng + hàng tab này ở đầu → trông như một hộp.
 */
import { Copy, FolderOpen, ScrollText, Sparkles, Zap, type LucideIcon } from 'lucide-react'
import { editor, useEditor, type AiTab } from '../../store/editor'
import { Modal } from '../ui'

export const AI_TITLE = 'Dựng video AI'
export const AI_WIDTH = 860
/** các tab cùng chiều cao + hàng tab ghim trên cùng → đổi tab không bị nhảy chỗ */
export const AI_MODAL = 'ai-modal'

export const AI_TABS: { id: AiTab; icon: LucideIcon; label: string; hint: string }[] = [
  { id: 'quick', icon: Zap, label: 'Mẫu nhanh ⚡', hint: 'Gõ hook, chọn mood — dựng & xuất hàng loạt MP4' },
  { id: 'sample', icon: Copy, label: 'Edit theo mẫu', hint: 'Học y chang kiểu edit của clip mẫu rồi dựng theo' },
  { id: 'folder', icon: FolderOpen, label: 'Từ thư mục dự án', hint: 'AI đọc kịch bản, nghe lần quay, nhìn hình, tự dựng' },
  { id: 'write', icon: ScrollText, label: 'Viết kịch bản & voice', hint: 'Claude viết kịch bản, tạo giọng AI từng câu' },
]

/** hàng tab đầu hộp — `locked`: đang chạy việc của tab hiện tại → không cho đổi tab */
export function AiTabs({ locked = false }: { locked?: boolean }) {
  const tab = useEditor((s) => s.aiTab)
  return (
    <div className="ai-tabs" role="tablist">
      {AI_TABS.map((t) => {
        const on = t.id === tab
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={on}
            aria-label={t.label}
            className={`ai-tab ${on ? 'on' : ''}`}
            disabled={locked && !on}
            title={locked && !on ? 'Đang chạy — chờ xong hoặc huỷ rồi đổi tab' : t.hint}
            onClick={() => !on && editor().openAi(t.id)}
          >
            <t.icon size={15} />
            <b>{t.label}</b>
            <span>{t.hint}</span>
          </button>
        )
      })}
    </div>
  )
}

/** tab «Viết kịch bản & voice»: giới thiệu + nút sang trang Kịch bản */
export function WriteTab() {
  const close = (): void => editor().set('dialog', null)
  const go = (): void => {
    editor().set('dialog', null)
    editor().set('view', 'script')
  }
  return (
    <Modal
      title={AI_TITLE}
      icon={<Sparkles size={16} color="var(--accent)" />}
      onClose={close}
      width={AI_WIDTH}
      className={AI_MODAL}
      footer={
        <>
          <button className="btn" onClick={close}>
            Đóng
          </button>
          <button className="btn primary" onClick={go}>
            <ScrollText size={14} /> Mở trang Viết kịch bản
          </button>
        </>
      }
    >
      <AiTabs />
      <div className="ai-write">
        <ScrollText size={28} color="var(--accent)" />
        <div>
          <h4>Viết kịch bản & tạo voice</h4>
          <ol>
            <li>Ghi brief: sản phẩm / chủ đề, đối tượng, độ dài, giọng văn.</li>
            <li>Claude viết kịch bản đúng mẫu NSV (Host / Voice tách riêng) — sửa trực tiếp trên bảng.</li>
            <li>Tạo giọng AI từng câu (Vbee, FPT, Viettel, ElevenLabs…), nghe thử, đọc lại câu chưa ưng.</li>
            <li>Bấm «Dựng video» — app chuyển sang tab «Từ thư mục dự án» với kịch bản chọn sẵn.</li>
          </ol>
          <div className="hint">Trang này rộng (bảng kịch bản nhiều cột) nên mở thành trang riêng; quay lại bằng nút «Về trang chủ» trên thanh trên.</div>
        </div>
      </div>
    </Modal>
  )
}
