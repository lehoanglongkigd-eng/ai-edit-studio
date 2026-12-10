/**
 * (0.9.5) «Lưu ý chữ & giọng đọc» của Mẫu nhanh — ghi trước khi bấm dựng (áp cho mọi video trong lượt):
 * chữ trên màn hình «lời đọc → chữ ghi», giọng đọc «chữ → cách đọc», và 3 nút nhanh cho giá.
 */
import { Type } from 'lucide-react'
import { parseWordRules } from '@shared/templates/wording'

export interface WordingDraft {
  /** mỗi dòng «lời đọc → chữ ghi» */
  wordText: string
  /** mỗi dòng «chữ → cách đọc» */
  wordVoice: string
  priceShort: boolean
  priceMask: boolean
  voicePrice: boolean
}

const QUICK: { key: 'priceShort' | 'priceMask' | 'voicePrice'; label: string; hint: string }[] = [
  { key: 'priceShort', label: 'Giá viết gọn: 9 ngàn đồng → 9k', hint: 'Chữ trên màn hình: «9 ngàn đồng» → «9k», «1 triệu 2» → «1tr2», «1 triệu 290 nghìn» → «1tr290»' },
  { key: 'priceMask', label: 'Che giá từ 1 triệu → 1xxx', hint: 'Chữ trên màn hình: giá từ 1 triệu trở lên hiện «1xxx», «2xxx»… (giọng vẫn đọc như lời)' },
  { key: 'voicePrice', label: 'Giọng đọc rõ giá viết tắt: 9k → 9 nghìn', hint: 'Giọng AI đọc «9k» thành «9 nghìn», «1tr2» thành «1 triệu 200 nghìn» — chữ trên màn hình vẫn ghi «9k»' },
]

export function WordingNotes({ value, onChange }: { value: WordingDraft; onChange(patch: Partial<WordingDraft>): void }) {
  const text = parseWordRules(value.wordText)
  const voice = parseWordRules(value.wordVoice)
  const bad = [...text.bad, ...voice.bad]
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
        <Type size={13} /> Lưu ý chữ & giọng đọc <span className="hint" style={{ margin: 0, fontWeight: 400 }}>— áp cho mọi video trước khi dựng</span>
      </div>
      <div className="chip-set" style={{ marginTop: 6 }}>
        {QUICK.map((q) => (
          <button key={q.key} className={`chip-toggle ${value[q.key] ? 'on' : ''}`} title={q.hint} onClick={() => onChange({ [q.key]: !value[q.key] })}>
            {q.label}
          </button>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 6 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span className="hint" style={{ margin: 0 }}>
            <b>Chữ trên màn hình</b> — mỗi dòng: lời đọc → chữ ghi
          </span>
          <textarea
            className="textarea"
            rows={3}
            maxLength={2000}
            value={value.wordText}
            onChange={(e) => onChange({ wordText: e.target.value })}
            aria-label="Lưu ý chữ trên màn hình"
            placeholder={'9 ngàn đồng → 9k\nmột triệu hai → 1tr2\nnồi chiên không dầu → NỒI CHIÊN'}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span className="hint" style={{ margin: 0 }}>
            <b>Giọng đọc</b> — mỗi dòng: chữ → cách đọc
          </span>
          <textarea
            className="textarea"
            rows={3}
            maxLength={2000}
            value={value.wordVoice}
            onChange={(e) => onChange({ wordVoice: e.target.value })}
            aria-label="Lưu ý giọng đọc"
            placeholder={'9k → chín nghìn đồng\n1xxx → hơn một triệu\nMAGIC → ma-gic'}
          />
        </label>
      </div>
      {(text.rules.length > 0 || voice.rules.length > 0) && (
        <div className="chip-set" style={{ marginTop: 4 }}>
          {text.rules.map((r) => (
            <span key={`t${r.from}`} className="chip-toggle on" style={{ cursor: 'default' }} title="Chữ trên màn hình">
              chữ: «{r.from}» → «{r.to}»
            </span>
          ))}
          {voice.rules.map((r) => (
            <span key={`v${r.from}`} className="chip-toggle" style={{ cursor: 'default' }} title="Giọng đọc">
              đọc: «{r.from}» → «{r.to}»
            </span>
          ))}
        </div>
      )}
      {bad.length > 0 && (
        <div className="hint" style={{ color: 'var(--warn, #e0a040)' }}>
          Chưa hiểu {bad.length} dòng (thiếu dấu «→»): {bad.slice(0, 3).map((b) => `«${b.slice(0, 40)}»`).join(', ')} — mỗi dòng ghi dạng «9 ngàn đồng → 9k».
        </div>
      )}
      <div className="hint">
        Chữ: áp cho phụ đề, tít, chữ thân, CTA và thumbnail. Giọng: chỉ đổi lời gửi giọng AI — chữ trên màn hình vẫn hiện như đã gõ.
      </div>
    </div>
  )
}
