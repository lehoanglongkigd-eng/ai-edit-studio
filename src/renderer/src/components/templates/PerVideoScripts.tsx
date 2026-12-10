/**
 * KỊCH BẢN TỪNG VIDEO (0.9.2) — dựng nhiều video: mỗi video một hook (+ lời thân / nội dung), gõ tay, dán cả danh sách
 * hoặc nhập từ file kịch bản (Word / Excel / txt). Dùng chung cho Mẫu nhanh và Edit theo mẫu.
 */
import { ClipboardPaste, FileText, Loader2, X } from 'lucide-react'
import { useState } from 'react'
import { parseHookScript, type HookScriptItem } from '@shared/templates/hook-script'
import { api, cleanError, isDesktop } from '../../api'
import { editor } from '../../store/editor'

export interface PerVideoRow {
  hook: string
  narration: string
  /** tít lấy từ file kịch bản (nếu có) */
  headline?: string
}

export const rowsFromItems = (items: HookScriptItem[]): PerVideoRow[] => items.map((x) => ({ hook: x.hook, narration: x.narration ?? '', ...(x.headline ? { headline: x.headline } : {}) }))

export function PerVideoScripts(p: {
  count: number
  rows: PerVideoRow[]
  onRows(rows: PerVideoRow[]): void
  /** file / danh sách dán có số video khác → đổi số video theo */
  onCount(n: number): void
  maxCount: number
  hookLabel: string
  hookPlaceholder: string
  /** hook trống = AI viết (Edit theo mẫu) */
  hookOptional?: boolean
  /** ô lời thân / nội dung: ẩn · bắt buộc · tuỳ chọn (trống = AI viết) */
  narration: 'hidden' | 'manual' | 'optional'
  narrationLabel?: string
}) {
  const [busy, setBusy] = useState(false)
  const [paste, setPaste] = useState<string | null>(null)
  const rows = Array.from({ length: p.count }, (_, i) => p.rows[i] ?? { hook: '', narration: '' })
  const setRow = (i: number, patch: Partial<PerVideoRow>): void => p.onRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)))

  const apply = (items: HookScriptItem[], from: string): void => {
    if (!items.length) {
      editor().notify('Không thấy hook nào — mỗi dòng một hook, hoặc mỗi video một khối «Video 1 / Hook: … / Nội dung: …».', 'error')
      return
    }
    const n = Math.min(p.maxCount, items.length)
    p.onRows(rowsFromItems(items.slice(0, n)))
    p.onCount(n)
    const withBody = items.slice(0, n).filter((x) => x.narration).length
    editor().notify(
      `Đã đọc ${n} video từ ${from}${withBody ? ` · ${withBody} video có sẵn lời thân / nội dung` : ''}${items.length > n ? ` · bỏ ${items.length - n} video (tối đa ${p.maxCount})` : ''}.${withBody && p.narration === 'hidden' ? ' Chọn thân «Nhạc + giọng AI đọc tiếp» để dùng lời thân trong file.' : ''}`,
      'success',
    )
  }
  const importFile = async (): Promise<void> => {
    const [f] = await api.dialog.openFiles({ title: 'Chọn file kịch bản (mỗi video một hook)', filters: [{ name: 'Kịch bản', extensions: ['docx', 'xlsx', 'txt', 'md', 'csv'] }] })
    if (!f) return
    setBusy(true)
    try {
      apply(await api.jobs.readScript(f), `file «${f.split(/[\\/]/).pop()}»`)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const showNarr = p.narration !== 'hidden'

  return (
    <div className="pv-box">
      <div className="pv-head">
        <b>Kịch bản {p.count} video</b>
        <span className="hint" style={{ margin: 0, flex: 1 }}>
          {p.hookOptional ? 'Hook trống = AI viết, mỗi video một góc khác.' : 'Mỗi video một hook riêng.'}
          {p.narration === 'optional' ? ' Nội dung trống = AI viết.' : ''}
        </span>
        <button className="btn sm" disabled={!isDesktop || busy} onClick={() => void importFile()} title="Word (.docx), Excel (.xlsx), .txt, .md, .csv">
          {busy ? <Loader2 size={13} className="spin" /> : <FileText size={13} />} Nhập từ file kịch bản
        </button>
        <button className="btn sm ghost" onClick={() => setPaste(paste === null ? '' : null)} title="Dán cả danh sách hook / kịch bản một lần">
          <ClipboardPaste size={13} /> Dán danh sách
        </button>
      </div>
      {paste !== null && (
        <div className="pv-paste">
          <textarea
            className="textarea"
            rows={4}
            autoFocus
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder={'Mỗi dòng một hook — hoặc mỗi video một khối:\nVideo 1\nHook: …\nNội dung: …'}
          />
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button className="btn sm ghost" onClick={() => setPaste(null)}>
              <X size={12} /> Huỷ
            </button>
            <button
              className="btn sm primary"
              disabled={!paste.trim()}
              onClick={() => {
                apply(parseHookScript(paste), 'danh sách dán vào')
                setPaste(null)
              }}
            >
              Áp dụng
            </button>
          </div>
        </div>
      )}
      <div className="pv-rows">
        {rows.map((r, i) => (
          <div key={i} className="pv-row">
            <span className="pv-num" title={`Video ${i + 1}`}>
              {i + 1}
            </span>
            <div className="pv-fields">
              <textarea
                className="textarea"
                rows={1}
                value={r.hook}
                maxLength={400}
                aria-label={`${p.hookLabel} video ${i + 1}`}
                placeholder={i === 0 ? p.hookPlaceholder : `${p.hookLabel} video ${i + 1}${p.hookOptional ? ' (trống = AI viết)' : ''}`}
                onChange={(e) => setRow(i, { hook: e.target.value })}
              />
              {r.headline && (
                <div className="pv-tag" title="Tít lấy từ file kịch bản">
                  Tít: {r.headline}
                  <button className="icon-btn" title="Bỏ tít này (dùng tít chung)" onClick={() => setRow(i, { headline: undefined })}>
                    <X size={10} />
                  </button>
                </div>
              )}
              {showNarr && (
                <textarea
                  className="textarea pv-narr"
                  rows={2}
                  value={r.narration}
                  maxLength={4000}
                  aria-label={`${p.narrationLabel ?? 'Lời thân'} video ${i + 1}`}
                  placeholder={`${p.narrationLabel ?? 'Lời thân'}${p.narration === 'optional' ? ' — trống = AI viết' : ' (đọc tiếp sau hook)'}`}
                  onChange={(e) => setRow(i, { narration: e.target.value })}
                />
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="hint">
        File kịch bản: mỗi video một khối «Video 1 — Hook: … — Nội dung: …», mỗi dòng một hook, hoặc bảng Word / Excel có cột «Hook» (+ «Tít», «Nội dung»). File có bao nhiêu video thì đặt bấy nhiêu video.
      </div>
    </div>
  )
}
