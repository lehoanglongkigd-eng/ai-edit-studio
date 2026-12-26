/** (0.15) «Chủ đề từng video»: dựng từ 2 video thì mỗi video một hàng, chọn chủ đề có sẵn và / hoặc tự ghi; Claude viết kịch bản video đó đúng chủ đề ấy */
import type { TemplateId } from '@shared/templates/job'
import { setTake, TAKE_TEXT_MAX, TOPIC_CHOICES, type TakeTopic } from '@shared/templates/takes'

export function TakeTopics(p: {
  kind: TemplateId
  count: number
  /** video đầu tiên chọn được chủ đề (0 = video 1); các video trước đọc đúng bài người dùng viết */
  from: number
  value: TakeTopic[]
  onChange(v: TakeTopic[]): void
}) {
  return (
    <div className="takes" role="group" aria-label="Chủ đề từng video">
      <div className="takes-head">Chủ đề từng video</div>
      {Array.from({ length: p.count }, (_, i) => {
        const t = p.value[i] ?? { pick: '', text: '' }
        const choices = TOPIC_CHOICES[p.kind]
        return (
          <div key={i} className="take">
            <b>Video {i + 1}</b>
            {i < p.from ? (
              <span className="hint">Đọc đúng bài bạn viết</span>
            ) : (
              <>
                <select className="select" value={t.pick} aria-label={`Chọn chủ đề cho video ${i + 1}`} onChange={(e) => p.onChange(setTake(p.value, i, { pick: e.target.value }))}>
                  <option value="">Chọn chủ đề</option>
                  {/* đổi mẫu mà chủ đề đã chọn không có trong danh sách mới thì vẫn hiện ra */}
                  {(t.pick && !choices.includes(t.pick) ? [t.pick, ...choices] : choices).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  className="input"
                  maxLength={TAKE_TEXT_MAX}
                  value={t.text}
                  aria-label={`Ghi chủ đề cho video ${i + 1}`}
                  placeholder={t.pick ? 'Ghi rõ hơn nếu muốn' : 'hoặc tự ghi chủ đề'}
                  onChange={(e) => p.onChange(setTake(p.value, i, { text: e.target.value }))}
                />
              </>
            )}
          </div>
        )
      })}
      <div className="hint">AI viết kịch bản mỗi video theo đúng chủ đề ở hàng đó. Hàng nào để trống thì AI tự chọn góc kể.</div>
    </div>
  )
}
