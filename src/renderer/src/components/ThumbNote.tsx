/** 0.9 — ô ghi chú kiểu thumbnail (dùng chung hộp Xuất + Mẫu nhanh) */
export const THUMB_NOTE_EXAMPLES = ['Mặt người ngạc nhiên, nền đỏ', 'Cận cảnh sản phẩm, tương phản cao', 'Kiểu tin nóng, tông đỏ vàng', 'Sáng, sạch, tối giản']

export function ThumbNote({ value, onChange }: { value: string; onChange(v: string): void }) {
  const add = (t: string): void => onChange(value.trim() ? `${value.trim().replace(/[.,;]$/, '')}, ${t.charAt(0).toLowerCase()}${t.slice(1)}` : t)
  return (
    <div className="thumb-note">
      <textarea
        className="textarea"
        rows={2}
        style={{ minHeight: 44 }}
        maxLength={500}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Muốn ảnh thumbnail kiểu nào? VD: mặt người ngạc nhiên, nền đỏ rực, ánh sáng gắt…"
      />
      <div className="chip-set" style={{ marginTop: 4 }}>
        {THUMB_NOTE_EXAMPLES.map((t) => (
          <button key={t} className="chip-toggle" onClick={() => add(t)}>
            + {t}
          </button>
        ))}
      </div>
      <div className="hint" style={{ marginTop: 4 }}>
        Claude chọn khung hình hợp ghi chú → AI (OpenAI) vẽ lại không chữ → app dán tít đúng dấu. Chưa có khoá ảnh OpenAI → dùng khung hình gốc + tít (miễn phí).
      </div>
    </div>
  )
}
