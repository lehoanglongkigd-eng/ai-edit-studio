/** Thanh ước lượng trực tiếp: Hook | Thân | CTA (giây) + vị trí từng dòng chữ — cùng hàm thuần dùng lúc dựng */
import type { SectionTiming } from '@shared/templates/timing'
import type { SpreadResult } from '@shared/templates/spread'
import { secs } from '../ui'

export function EstimateBar({ timing, spread, form = 'music' }: { timing: SectionTiming; spread: SpreadResult | null; form?: 'music' | 'voice' | 'speech' }) {
  const T = Math.max(0.1, timing.total)
  const w = (a: number, b: number): string => `${(Math.max(0, b - a) / T) * 100}%`
  const x = (t: number): string => `${(t / T) * 100}%`
  return (
    <div className="qt-estimate">
      <div className="qt-bar">
        <div className="qt-seg hook" style={{ width: w(timing.hook.start, timing.hook.end) }} title="Hook: giọng AI đọc + khung tít / tít chạy theo chữ">
          Hook {secs(timing.hook.end - timing.hook.start)}
        </div>
        <div
          className="qt-seg body"
          style={{ width: w(timing.body.start, timing.body.end) }}
          title={form === 'speech' ? 'Thân: các đoạn lời thật trong clip (Claude chọn) — độ dài thật theo lời được chọn' : form === 'voice' ? 'Thân: giọng AI đọc tiếp trên nền nhạc' : 'Thân: B-roll cắt theo nhịp nhạc'}
        >
          Thân {form === 'speech' ? '≈ ' : ''}
          {secs(timing.body.end - timing.body.start)}
          {form === 'speech' ? ' (Claude chọn lời)' : ''}
        </div>
        {timing.cta && (
          <div className="qt-seg cta" style={{ width: w(timing.cta.start, timing.cta.end) }} title="CTA: chữ chốt + SFX">
            CTA {secs(timing.cta.end - timing.cta.start)}
          </div>
        )}
        {timing.narration && <div className="qt-narr" style={{ left: x(timing.narration.start), width: w(timing.narration.start, timing.narration.end) }} title="Lời đọc tiếp" />}
      </div>
      {spread && spread.items.length > 0 && (
        <div className="qt-texts">
          {spread.items.map((it) => (
            <div key={it.index} className="qt-text" style={{ left: x(it.start), width: w(it.start, it.end) }} title={`${secs(it.start)} → ${secs(it.end)}: ${it.text}`}>
              {it.index + 1}
            </div>
          ))}
        </div>
      )}
      <div className="qt-total">
        Tổng ≈ <b>{secs(timing.total)}</b>
        <span className="hint" style={{ margin: 0 }}>
          {' '}
          · ước lượng theo số chữ — độ dài giọng thật có thể lệch vài trăm ms, app tự canh lại khi dựng
        </span>
      </div>
    </div>
  )
}
