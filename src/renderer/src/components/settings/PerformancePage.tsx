/** Cài đặt → Hiệu năng: proxy xem trước, GPU khi xuất, FFmpeg, bộ nhớ đệm, tự lưu */
import { useEffect, useState } from 'react'
import type { CacheUsage } from '@shared/ipc'
import { AUTOSAVE_DEFAULT_SEC } from '@shared/settings-index'
import { api, cleanError } from '../../api'
import { editor } from '../../store/editor'
import { Field, Select, Slider, Toggle } from '../ui'
import { Block, fmtBytes, type SettingsCtx } from './common'

export function PerformancePage({ ctx }: { ctx: SettingsCtx }) {
  const { s, info, edit } = ctx
  return (
    <>
      <Block id="proxy" ctx={ctx}>
        <Field label="Proxy xem trước">
          <Select
            value={s.preview?.proxy ?? 'auto'}
            onChange={(v) => edit((x) => void (x.preview = { proxy: v as 'auto' | 'all' | 'off' }))}
            options={[
              { value: 'auto', label: 'Tự động — video 4K / HEVC / ProRes / bitrate cao' },
              { value: 'all', label: 'Mọi video trên timeline' },
              { value: 'off', label: 'Tắt — luôn xem file gốc' },
            ]}
          />
        </Field>
        <ProxyStorage />
        <div className="hint">
          Proxy là bản nhẹ 540p tạo nền, chỉ dùng để xem & tua mượt; xuất video luôn dùng file gốc. Bật/tắt proxy cho từng file: chuột phải vào media trong
          thư viện. Nút "Proxy" trên trình phát chuyển nhanh giữa proxy và file gốc.
        </div>
      </Block>
      <Block id="render" ctx={ctx}>
        <Field label="Xuất video">
          <Toggle checked={s.render?.hardware !== false} onChange={(v) => edit((x) => void (x.render = { hardware: v }))} label="Tăng tốc phần cứng (GPU) nếu máy có" />
        </Field>
      </Block>
      <Block id="ffmpeg" ctx={ctx}>
        <div className="kv">
          <div>ffmpeg</div>
          <div>{info?.ffmpeg.ok ? info.ffmpeg.version.slice(0, 60) : 'chưa tìm thấy'}</div>
          <div>ffprobe</div>
          <div>{info?.ffprobe.ok ? info.ffprobe.version.slice(0, 60) : 'chưa tìm thấy'}</div>
        </div>
        <Field label="ffmpeg riêng">
          <input className="input" placeholder="Để trống = dùng bản đóng gói" value={s.ffmpegPath ?? ''} onChange={(e) => edit((x) => void (x.ffmpegPath = e.target.value || undefined))} />
        </Field>
      </Block>
      <Block id="cache" ctx={ctx}>
        <CacheBox />
      </Block>
      <Block id="autosave" ctx={ctx}>
        <Field label="Tự lưu mỗi">
          <Slider
            value={s.general?.autosaveSec ?? AUTOSAVE_DEFAULT_SEC}
            min={5}
            max={120}
            step={5}
            onChange={(v) => edit((x) => void (x.general = { ...x.general, autosaveSec: Math.round(v) }))}
            format={(v) => `${Math.round(v)} giây`}
          />
        </Field>
        <div className="hint">Bản khôi phục của dự án đang mở (khi có thay đổi chưa lưu). App văng thì lần mở sau hỏi khôi phục.</div>
      </Block>
    </>
  )
}

function ProxyStorage() {
  const [st, setSt] = useState<{ count: number; bytes: number } | null>(null)
  const load = (): void => void api.media.proxyStats().then(setSt, () => setSt(null))
  useEffect(load, [])
  if (!st) return null
  return (
    <Field label="Bộ nhớ proxy">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="hint" style={{ margin: 0 }}>
          {st.count} file · {fmtBytes(st.bytes)}
        </span>
        <button
          className="btn sm"
          disabled={!st.count}
          onClick={async () => {
            const n = await api.media.proxyClear()
            editor().set('proxies', {})
            editor().set('proxyQueued', 0)
            editor().set('proxyEpoch', editor().proxyEpoch + 1)
            editor().notify(`Đã xoá ${n} proxy — app sẽ tạo lại khi cần.`, 'success')
            load()
          }}
        >
          Xoá toàn bộ proxy
        </button>
      </div>
    </Field>
  )
}

/** Dung lượng userData/cache + nút dọn phần làm lại được (không đụng proxy, file dự án còn dùng) */
function CacheBox() {
  const [u, setU] = useState<CacheUsage | null>(null)
  const [busy, setBusy] = useState(false)
  const load = (): void => void api.app.cacheUsage().then(setU, () => setU(null))
  useEffect(load, [])
  const clear = async (): Promise<void> => {
    setBusy(true)
    try {
      const freed = await api.app.clearCache()
      editor().notify(`Đã dọn ${fmtBytes(freed)} bộ nhớ đệm.`, 'success')
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(false)
      load()
    }
  }
  return (
    <>
      <Field label="Đang dùng">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="hint" style={{ margin: 0 }}>
            {u ? `${fmtBytes(u.bytes)} · dọn được ${fmtBytes(u.clearable)}` : 'Đang đo…'}
          </span>
          <button className="btn sm" disabled={busy || !u?.clearable} onClick={() => void clear()}>
            {busy ? 'Đang dọn…' : 'Dọn bộ nhớ đệm'}
          </button>
        </div>
      </Field>
      <div className="hint">
        Gồm kết quả phân tích (nhịp nhạc, lời nói, AI xem hình), ảnh thu nhỏ, sóng âm, file tạm. Dọn xong app tự làm lại khi cần (lần đầu chậm hơn; AI xem hình có thể tính phí
        lại). Proxy có nút riêng ở trên.
      </div>
    </>
  )
}
