/** Ghi ảnh PNG (không cần thư viện, không cần canvas): dữ liệu điểm ảnh → file. Dùng cho thẻ chữ (0.10) và hộp chữ sang CapCut (0.13) */
import { crc32, deflateSync } from 'node:zlib'

/** `data` = RGB (3 byte một điểm) hoặc RGBA (`alpha`, 4 byte một điểm, chưa nhân độ đục) — hàm thuần */
export function encodePng(w: number, h: number, data: Buffer, alpha = false): Buffer {
  const n = alpha ? 4 : 3
  const chunk = (type: string, body0: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), body0])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(body0.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  head.set([8, alpha ? 6 : 2, 0, 0, 0], 8)
  const raw = Buffer.alloc((w * n + 1) * h)
  for (let y = 0; y < h; y++) data.copy(raw, y * (w * n + 1) + 1, y * w * n, (y + 1) * w * n)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))])
}
