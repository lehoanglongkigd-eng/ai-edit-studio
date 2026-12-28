/** (0.10) «Điện thoại»: bật trang ra lệnh trong mạng Wi-Fi, quét QR để ghép, chọn thư mục điện thoại được dùng */
import { Copy, Download, ExternalLink, FolderOpen, FolderPlus, Loader2, RefreshCw, Smartphone, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { PhoneInfo } from '@shared/phone'
import { qrMatrix } from '@shared/qr'
import { api, cleanError, isDesktop } from '../../api'
import { editor } from '../../store/editor'
import { Modal, Toggle } from '../ui'

const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

function Qr({ text }: { text: string }) {
  const m = useMemo(() => qrMatrix(text), [text])
  const n = m.length + 8
  return (
    <svg className="phone-qr" viewBox={`0 0 ${n} ${n}`} role="img" aria-label="Mã QR mở trang ra lệnh trên điện thoại" shapeRendering="crispEdges">
      <rect width={n} height={n} fill="#fff" />
      <path d={m.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x + 4} ${y + 4}h1v1h-1z`] : []))).join('')} fill="#000" />
    </svg>
  )
}

/** ảnh PNG của mã để in, dán bàn hoặc lưu vào điện thoại */
function saveQr(text: string, pc: string): void {
  const m = qrMatrix(text)
  const cell = 16
  const w = (m.length + 8) * cell
  const c = document.createElement('canvas')
  c.width = w
  c.height = w + 70
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#000'
  m.forEach((row, y) => row.forEach((on, x) => on && g.fillRect((x + 4) * cell, (y + 4) * cell, cell, cell)))
  g.textAlign = 'center'
  g.font = '600 32px Inter, "Segoe UI", sans-serif'
  g.fillText(`CUKCUK · ${pc}`, w / 2, w + 10)
  const a = document.createElement('a')
  a.href = c.toDataURL('image/png')
  a.download = `CUKCUK-ma-QR-${pc}.png`
  a.click()
}

export function PhoneDialog({ onClose }: { onClose(): void }) {
  const [info, setInfo] = useState<PhoneInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [at, setAt] = useState(0)
  const [renew, setRenew] = useState(false)
  useEffect(() => {
    const read = (): void => void api.phone.info().then(setInfo, () => undefined)
    read()
    const t = setInterval(read, 4000)
    return () => clearInterval(t)
  }, [])
  const run = async (p: Promise<PhoneInfo>): Promise<void> => {
    setBusy(true)
    try {
      setInfo(await p)
    } catch (e) {
      editor().notify(cleanError(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const addFolder = async (): Promise<void> => {
    const f = await api.dialog.openFolder({ title: 'Chọn thư mục source cho điện thoại' })
    if (f && info) await run(api.phone.setFolders([...info.folders, f]))
  }
  const link = info?.links[at] ?? info?.links[0]
  return (
    <Modal
      title="Ra lệnh từ điện thoại"
      className="from-home"
      icon={<Smartphone size={16} />}
      onClose={onClose}
      width={680}
      footer={
        <button className="btn" onClick={onClose}>
          Đóng
        </button>
      }
    >
      {!info ? (
        <div className="hint">
          <Loader2 size={12} className="spin" /> Đang đọc…
        </div>
      ) : (
        <>
          <Toggle checked={info.on} onChange={(v) => void (busy ? undefined : run(api.phone.setOn(v)))} label="Cho điện thoại gửi lệnh dựng video" />
          <div className="hint">PC phải đang thức và mở CUKCUK thì mới nhận được lệnh. Chỉ bật khi PC ở mạng nhà hoặc công ty.</div>
          {info.problem && <div className="callout warn" style={{ marginTop: 10 }}>{info.problem}</div>}
          {info.on && !info.folders.length && (
            <div className="callout warn" style={{ marginTop: 10 }}>
              Chưa thêm thư mục nào, nên điện thoại chỉ chọn được source đã dựng gần đây. Bấm «Thêm thư mục» ở cuối cửa sổ này.
            </div>
          )}
          {link && (
            <div className="phone-pair">
              <Qr text={link.url} />
              <div>
                <h4>Quét bằng camera điện thoại</h4>
                <p>
                  {link.kind === 'anywhere'
                    ? 'Mã cố định, dùng được ở mọi nơi khi điện thoại đang bật Tailscale. Quét một lần rồi ghim trang ra màn hình chính là khỏi quét lại.'
                    : link.kind === 'fixed'
                    ? 'Mã cố định, dùng khi điện thoại nối Wi-Fi của cùng mạng với PC. Quét một lần rồi ghim trang ra màn hình chính là khỏi quét lại.'
                    : 'Mã này theo địa chỉ mạng của PC, có thể hỏng khi mạng cấp địa chỉ khác. Chỉ dùng khi điện thoại không mở được các mã khác.'}
                </p>
                {info.links.length > 1 && (
                  <label className="phone-net">
                    Loại mã
                    <select className="select" value={at} onChange={(e) => setAt(Number(e.target.value))}>
                      {info.links.map((l, i) => (
                        <option key={l.url} value={i}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="phone-acts">
                  <button className="btn sm" onClick={() => saveQr(link.url, new URL(link.url).hostname.replace(/\.local$/, ''))}>
                    <Download size={12} /> Lưu ảnh mã
                  </button>
                  <button className="btn sm" onClick={() => void navigator.clipboard.writeText(link.url).then(() => editor().notify('Đã chép link. Ai có link và vào được mạng của bạn đều ra lệnh được.', 'success'), () => editor().notify('Không chép được link.', 'error'))}>
                    <Copy size={12} /> Chép link
                  </button>
                  {renew ? (
                    <>
                      <button className="btn sm danger" disabled={busy} onClick={() => (setRenew(false), void run(api.phone.renew()))}>
                        Ngắt mọi điện thoại
                      </button>
                      <button className="btn sm ghost" onClick={() => setRenew(false)}>
                        Giữ nguyên
                      </button>
                    </>
                  ) : (
                    <button className="btn sm ghost" onClick={() => setRenew(true)}>
                      <RefreshCw size={12} /> Đổi mã
                    </button>
                  )}
                </div>
                <div className="hint">{info.seenAt ? `Điện thoại vừa kết nối lúc ${new Date(info.seenAt).toLocaleTimeString('vi-VN')}.` : 'Chưa có điện thoại nào kết nối.'}</div>
              </div>
            </div>
          )}
          {info.on && info.running && (
            <div className="hint">Quét rồi mà trang không mở: Windows có thể đang chặn. Khi Windows hỏi quyền mạng cho CUKCUK, chọn «Cho phép» với mạng Riêng tư.</div>
          )}
          {info.on && info.running && info.links[0]?.kind !== 'anywhere' && (
            <>
              <h4 className="phone-h">Dùng ở ngoài, qua 4G</h4>
              <ol className="phone-steps">
                <li>Cài Tailscale trên PC này và đăng nhập.</li>
                <li>Cài Tailscale trên điện thoại, đăng nhập cùng tài khoản rồi bật kết nối.</li>
                <li>Chờ vài giây, cửa sổ này tự hiện mã dùng được mọi nơi. Quét mã mới đó.</li>
              </ol>
              <button className="btn sm" onClick={() => window.open('https://tailscale.com/download', '_blank')}>
                <ExternalLink size={12} /> Mở trang tải Tailscale
              </button>
            </>
          )}
          <h4 className="phone-h">Source điện thoại được dùng</h4>
          {info.folders.map((f) => (
            <div key={f} className="path-chip" title={f}>
              <FolderOpen size={12} /> {base(f)}
              <button className="icon-btn" aria-label={`Bỏ thư mục ${base(f)}`} disabled={busy} onClick={() => void run(api.phone.setFolders(info.folders.filter((x) => x !== f)))}>
                <X size={11} />
              </button>
            </div>
          ))}
          <button className="btn sm" disabled={!isDesktop || busy} onClick={() => void addFolder()}>
            <FolderPlus size={13} /> Thêm thư mục
          </button>
          <div className="hint">Thêm thư mục mẹ một lần, ví dụ thư mục chứa mọi bộ source của thương hiệu. Điện thoại mở được mọi thư mục con bên trong, kể cả thư mục tạo sau này.</div>
          <div className="hint">Source đã dựng trên PC gần đây tự có sẵn. Điện thoại thấy tên thư mục và ảnh nhỏ chụp từ clip, không mở hay tải được file.</div>
        </>
      )}
    </Modal>
  )
}
