/**
 * KỊCH BẢN TỪNG VIDEO (0.9.2) — dựng nhiều video: mỗi video một hook (+ lời thân / nội dung), gõ tay, dán cả danh sách
 * hoặc nhập từ file kịch bản (Word / Excel / txt). Dùng chung cho Mẫu nhanh và Edit theo mẫu.
 */
import { ClipboardPaste, FileAudio, FileText, Loader2, Mic, X } from 'lucide-react'
import { useState } from 'react'
import { parseHookScript, type HookScriptItem } from '@shared/templates/hook-script'
import { api, cleanError, isDesktop } from '../../api'
import { editor } from '../../store/editor'

export interface PerVideoRow {
  hook: string
  narration: string
  /** tít lấy từ file kịch bản (nếu có) */
  headline?: string
  /** (0.9.4) file giọng thu sẵn cho lời thân video này (thay giọng AI) */
  voiceFile?: string
}

const SCRIPT_EXTS = ['docx', 'xlsx', 'txt', 'md', 'csv']
const VOICE_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'mp4', 'mov']
const baseName = (f: string): string => f.split(/[\\/]/).pop() ?? f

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

/**
 * (0.9.4) LỜI THÂN TỪNG VIDEO — ở phần Thân «Nhạc + giọng AI đọc tiếp»: N video = N ô. Mỗi ô gõ lời, nhập file
 * kịch bản (Word / Excel / txt) hoặc nhập file giọng thu sẵn (mp3 / wav / m4a…) thay giọng AI. Nhập một file kịch bản
 * cho cả N video cũng được (mỗi video một khối «Video 1 — Nội dung: …»).
 */
export function PerVideoBodies(p: {
  count: number
  rows: PerVideoRow[]
  onRows(rows: PerVideoRow[]): void
  onCount(n: number): void
  maxCount: number
  /** «AI viết» đang bật: ô trống = Claude viết */
  aiFill: boolean
}) {
  const [busy, setBusy] = useState<number | 'all' | null>(null)
  const [paste, setPaste] = useState<string | null>(null)
  const rows = Array.from({ length: p.count }, (_, i) => p.rows[i] ?? { hook: '', narration: '' })
  const setRow = (i: number, patch: Partial<PerVideoRow>): void => p.onRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)))

  const fromItems = (items: HookScriptItem[], from: string): void => {
    // khối có «Nội dung» → lời thân; khối chỉ một đoạn chữ → chính đoạn đó là lời thân (không đổi hook đã gõ)
    const bodies = items.map((x) => (x.narration ?? x.hook).trim()).filter(Boolean)
    if (!bodies.length) {
      editor().notify('Không thấy lời thân nào — mỗi video một khối «Video 1 / Nội dung: …», hoặc mỗi đoạn một video.', 'error')
      return
    }
    const n = Math.min(p.maxCount, bodies.length)
    const next = Array.from({ length: Math.max(p.count, n) }, (_, i) => {
      const r = rows[i] ?? { hook: '', narration: '' }
      const it = items[i]
      return i < n ? { ...r, narration: bodies[i], ...(it?.narration && it.hook && !r.hook.trim() ? { hook: it.hook } : {}) } : r
    })
    p.onRows(next)
    if (n > p.count) p.onCount(n)
    editor().notify(`Đã đọc lời thân cho ${n} video từ ${from}.`, 'success')
  }
  const importAll = async (): Promise<void> => {
    const [f] = await api.dialog.openFiles({ title: `Chọn file kịch bản cho ${p.count} video`, filters: [{ name: 'Kịch bản', extensions: SCRIPT_EXTS }] })
    if (!f) return
    setBusy('all')
    try {
      fromItems(await api.jobs.readScript(f), `file «${baseName(f)}»`)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(null)
    }
  }
  const importOne = async (i: number): Promise<void> => {
    const [f] = await api.dialog.openFiles({
      title: `Video ${i + 1}: chọn file kịch bản hoặc file giọng thu sẵn`,
      filters: [
        { name: 'Kịch bản hoặc giọng thu', extensions: [...SCRIPT_EXTS, ...VOICE_EXTS] },
        { name: 'Kịch bản (Word, Excel, txt)', extensions: SCRIPT_EXTS },
        { name: 'Giọng thu sẵn (mp3, wav, m4a…)', extensions: VOICE_EXTS },
      ],
    })
    if (!f) return
    const ext = (f.split('.').pop() ?? '').toLowerCase()
    if (VOICE_EXTS.includes(ext)) {
      setRow(i, { voiceFile: f })
      return
    }
    setBusy(i)
    try {
      setRow(i, { narration: await api.jobs.readText(f) })
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="pv-box">
      <div className="pv-head">
        <b>Lời thân {p.count} video</b>
        <span className="hint" style={{ margin: 0, flex: 1 }}>
          Mỗi video một kịch bản: gõ, nhập file, hoặc nhập giọng thu sẵn.{p.aiFill ? ' Ô trống = AI viết.' : ''}
        </span>
        <button className="btn sm" disabled={!isDesktop || busy !== null} onClick={() => void importAll()} title="Một file cho cả các video: mỗi video một khối «Video 1 — Nội dung: …»">
          {busy === 'all' ? <Loader2 size={13} className="spin" /> : <FileText size={13} />} Nhập 1 file cho cả {p.count} video
        </button>
        <button className="btn sm ghost" onClick={() => setPaste(paste === null ? '' : null)} title="Dán lời thân của nhiều video một lần">
          <ClipboardPaste size={13} /> Dán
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
            placeholder={'Mỗi video một khối:\nVideo 1\nNội dung: …\n\nVideo 2\nNội dung: …'}
          />
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button className="btn sm ghost" onClick={() => setPaste(null)}>
              <X size={12} /> Huỷ
            </button>
            <button
              className="btn sm primary"
              disabled={!paste.trim()}
              onClick={() => {
                fromItems(parseHookScript(paste), 'chữ dán vào')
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
              {r.hook.trim() && <div className="pv-tag" title="Hook của video này (bước 2)">Hook: {r.hook.trim().slice(0, 90)}</div>}
              <textarea
                className="textarea pv-narr"
                rows={2}
                value={r.narration}
                maxLength={4000}
                aria-label={`Lời thân video ${i + 1}`}
                placeholder={
                  r.voiceFile
                    ? 'Lời trong file giọng (không bắt buộc — có whisper thì app tự nghe để làm phụ đề)'
                    : `Lời thân video ${i + 1} — giọng AI đọc tiếp sau hook${p.aiFill ? ' (trống = AI viết)' : ''}`
                }
                onChange={(e) => setRow(i, { narration: e.target.value })}
              />
              <div className="pv-actions">
                <button className="btn sm ghost" disabled={!isDesktop || busy !== null} onClick={() => void importOne(i)} title="File kịch bản (Word / Excel / txt) hoặc file giọng thu sẵn (mp3 / wav / m4a)">
                  {busy === i ? <Loader2 size={12} className="spin" /> : <FileText size={12} />} Nhập file…
                </button>
                {r.voiceFile ? (
                  <span className="path-chip" title={r.voiceFile}>
                    <FileAudio size={12} /> Giọng thu: {baseName(r.voiceFile)}
                    <button className="icon-btn" title="Bỏ file giọng — dùng giọng AI" onClick={() => setRow(i, { voiceFile: undefined })}>
                      <X size={11} />
                    </button>
                  </span>
                ) : (
                  <span className="hint" style={{ margin: 0 }}>
                    <Mic size={11} /> giọng AI
                  </span>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** (0.9.4) một lời thân chung: nhập lời từ file kịch bản, hoặc dùng file giọng thu sẵn thay giọng AI */
export function BodyFileRow(p: { voiceFile: string | null; onVoiceFile(f: string | null): void; onText(t: string): void }) {
  const [busy, setBusy] = useState(false)
  const pick = async (): Promise<void> => {
    const [f] = await api.dialog.openFiles({
      title: 'Chọn file kịch bản hoặc file giọng thu sẵn',
      filters: [
        { name: 'Kịch bản hoặc giọng thu', extensions: [...SCRIPT_EXTS, ...VOICE_EXTS] },
        { name: 'Kịch bản (Word, Excel, txt)', extensions: SCRIPT_EXTS },
        { name: 'Giọng thu sẵn (mp3, wav, m4a…)', extensions: VOICE_EXTS },
      ],
    })
    if (!f) return
    const ext = (f.split('.').pop() ?? '').toLowerCase()
    if (VOICE_EXTS.includes(ext)) return p.onVoiceFile(f)
    setBusy(true)
    try {
      p.onText(await api.jobs.readText(f))
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="pv-actions" style={{ marginTop: 4 }}>
      <button className="btn sm ghost" disabled={!isDesktop || busy} onClick={() => void pick()} title="File kịch bản (Word / Excel / txt) hoặc file giọng thu sẵn (mp3 / wav / m4a)">
        {busy ? <Loader2 size={12} className="spin" /> : <FileText size={12} />} Nhập file…
      </button>
      {p.voiceFile ? (
        <span className="path-chip" title={p.voiceFile}>
          <FileAudio size={12} /> Giọng thu: {baseName(p.voiceFile)}
          <button className="icon-btn" title="Bỏ file giọng — dùng giọng AI" onClick={() => p.onVoiceFile(null)}>
            <X size={11} />
          </button>
        </span>
      ) : (
        <span className="hint" style={{ margin: 0 }}>Word / Excel / txt → lời thân · mp3 / wav / m4a → giọng thu sẵn thay giọng AI</span>
      )}
    </div>
  )
}
