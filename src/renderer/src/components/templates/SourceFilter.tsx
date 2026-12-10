/**
 * LỌC SOURCE (0.9.4) — app đọc hiểu thư mục source (Mắt Thần + đo hình + Claude) rồi gợi ý clip nên bỏ kèm lý do:
 * quá ngắn, tối, cháy sáng, nhoè, đã dựng sẵn (phụ đề cháy), quay màn hình, cảnh quay trùng, lạc đề so với hook.
 * Người dùng bật / tắt từng clip. `value` = danh sách file KHÔNG dùng (gửi vào `excludeFiles` của job):
 *   undefined = chưa lọc (app tự lọc theo gợi ý khi dựng) · [] = dùng tất cả · [...] = bỏ các file này.
 * Đọc source ở đây được giữ lại → bấm Dựng ngay sau không phải đọc lại.
 */
import { Filter, Loader2, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { SourceFilterItem } from '@shared/ipc'
import { api, cleanError, isDesktop } from '../../api'

const thumbs = new Map<string, Promise<string | null>>()
function thumbOf(path: string, at: number): Promise<string | null> {
  const k = `${path}|${at.toFixed(1)}`
  let p = thumbs.get(k)
  if (!p) {
    p = api.media.thumbnail(path, at).catch(() => null)
    thumbs.set(k, p)
  }
  return p
}

function Thumb(p: { item: SourceFilterItem }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void thumbOf(p.item.path, p.item.kind === 'video' ? Math.max(0.3, p.item.durationSec / 2) : 0).then((s) => live && setSrc(s))
    return () => {
      live = false
    }
  }, [p.item.path, p.item.kind, p.item.durationSec])
  return (
    <div style={{ flex: '0 0 64px', height: 40, borderRadius: 4, overflow: 'hidden', background: 'var(--panel)', border: '1px solid var(--border)' }}>
      {src ? <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} /> : null}
    </div>
  )
}

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x))

export function SourceFilter(p: {
  folders: string[]
  /** lời hook (để Claude soát clip lạc đề) — trống thì bỏ qua bước lạc đề */
  hook?: string
  /** file không dùng — undefined = chưa lọc (app tự lọc khi dựng) */
  value: string[] | undefined
  onChange(excludeFiles: string[] | undefined): void
}) {
  const [items, setItems] = useState<SourceFilterItem[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const foldersKey = p.folders.join('|')
  const lastKey = useRef(foldersKey)
  // đổi thư mục → kết quả cũ không còn đúng (danh sách bỏ cũ cũng bỏ, app tự lọc lại khi dựng)
  useEffect(() => {
    if (lastKey.current === foldersKey) return
    lastKey.current = foldersKey
    setItems(null)
    setErr('')
    if (p.value !== undefined) p.onChange(undefined)
  }, [foldersKey])
  const suggested = useMemo(() => (items ?? []).filter((x) => !x.keep).map((x) => x.path), [items])
  const excluded = new Set(p.value ?? suggested)

  const run = async (): Promise<void> => {
    if (!p.folders.length) return
    setBusy(true)
    setErr('')
    try {
      const r = await api.jobs.filterSource(p.folders, p.hook?.trim() || undefined)
      setItems(r)
      p.onChange(r.filter((x) => !x.keep).map((x) => x.path))
    } catch (e) {
      setErr(cleanError(e))
    } finally {
      setBusy(false)
    }
  }
  const toggle = (path: string): void => {
    const next = new Set(excluded)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    p.onChange([...next])
  }

  const used = items ? items.length - items.filter((x) => excluded.has(x.path)).length : 0
  return (
    <div className="pv-box">
      <div className="pv-head">
        <b>Lọc source</b>
        <span className="hint" style={{ margin: 0, flex: 1 }}>
          {items
            ? `Dùng ${used}/${items.length} clip${suggested.length ? ` · app gợi ý bỏ ${suggested.length}` : ' · không có clip hỏng'}`
            : p.value?.length
              ? `Đang bỏ ${p.value.length} file đã chọn lần trước — bấm «Lọc source» để xem lại.`
              : 'App xem từng clip (Mắt Thần + Claude) và gợi ý bỏ clip hỏng, đã dựng sẵn, trùng cảnh, lạc đề. Không lọc thì app tự bỏ clip hỏng rõ khi dựng.'}
        </span>
        {!items && p.value !== undefined ? (
          <button className="btn sm ghost" onClick={() => p.onChange(undefined)} title="Quên danh sách đã chọn — app tự lọc khi dựng">
            Bỏ chọn cũ
          </button>
        ) : null}
        {items && p.value && !sameSet(p.value, suggested) ? (
          <button className="btn sm ghost" onClick={() => p.onChange(suggested)} title="Bỏ đúng các clip app gợi ý">
            <RotateCcw size={13} /> Theo gợi ý
          </button>
        ) : null}
        {items && excluded.size ? (
          <button className="btn sm ghost" onClick={() => p.onChange([])} title="Dùng tất cả clip, kể cả clip app gợi ý bỏ">
            Dùng tất cả
          </button>
        ) : null}
        <button className="btn sm" disabled={!isDesktop || busy || !p.folders.length} onClick={() => void run()}>
          {busy ? <Loader2 size={13} className="spin" /> : <Filter size={13} />} {busy ? 'Đang xem từng clip…' : items ? 'Lọc lại' : 'Lọc source'}
        </button>
      </div>
      {err ? <div style={{ marginTop: 6, color: 'var(--danger)', fontSize: 12 }}>{err}</div> : null}
      {busy && !items ? <div className="hint" style={{ marginTop: 6 }}>Lần đầu với thư mục mới mất khoảng 1–2 giây mỗi phút footage; lần sau gần như tức thì. Kết quả dùng lại luôn khi bấm Dựng.</div> : null}
      {items?.length ? (
        <div className="pv-rows">
          {items.map((x) => {
            const off = excluded.has(x.path)
            return (
              <label key={x.path} className="pv-row" style={{ alignItems: 'center', cursor: 'pointer', opacity: off ? 0.55 : 1 }}>
                <input type="checkbox" checked={!off} onChange={() => toggle(x.path)} />
                <Thumb item={x} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {x.name} <span style={{ color: 'var(--muted)' }}>{x.kind === 'image' ? '· ảnh' : `· ${x.durationSec.toFixed(1).replace('.', ',')}s`}</span>
                  </div>
                  {x.why ? <div style={{ fontSize: 11, color: x.keep ? 'var(--muted)' : 'var(--danger)' }}>{x.keep ? '' : 'Gợi ý bỏ: '}{x.why}</div> : null}
                  {x.note ? <div style={{ fontSize: 11, color: 'var(--warn)' }}>{x.note}</div> : null}
                </div>
              </label>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
