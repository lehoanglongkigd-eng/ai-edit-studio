/**
 * (0.18) THÔNG BÁO ĐẨY về điện thoại khi dựng xong hoặc cần người, kể cả lúc trang đang đóng.
 *
 * Đúng chuẩn Web Push của trình duyệt: PC gửi thẳng tới Apple / Google / Mozilla / Microsoft, hãng chuyển tiếp xuống máy, không qua máy chủ riêng nào.
 * Nội dung mã hoá ngay trên PC bằng khoá của từng điện thoại (RFC 8291, aes128gcm) nên hãng không đọc được. Mỗi PC có một cặp khoá ký riêng
 * (VAPID, RFC 8292) nằm trong phone.json: chỉ PC đó báo được cho điện thoại đã ghép với nó.
 */
import { createCipheriv, createECDH, createHash, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto'
import { z } from 'zod'

/** chỉ gửi tới máy chủ thông báo của các hãng: địa chỉ do điện thoại đưa lên, không để ai mượn PC gọi chỗ khác */
const PUSH_HOST = /^(?:[a-z0-9-]+\.)*(?:push\.apple\.com|fcm\.googleapis\.com|jmt17\.google\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/
const pushUrl = (s: string): boolean => {
  const u = URL.parse(s)
  return u?.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOST.test(u.hostname)
}
const bytes = (n: number, first?: number) =>
  z.string().regex(/^[\w-]+$/).refine((s) => {
    const b = Buffer.from(s, 'base64url')
    return b.length === n && (first === undefined || b[0] === first)
  })

/** một điện thoại đang nhận báo: địa chỉ và khoá do trình duyệt trên máy đó tạo ra */
export const PhoneBellSchema = z.object({ endpoint: z.string().max(1000).refine(pushUrl), keys: z.object({ p256dh: bytes(65, 4), auth: bytes(16) }) })
export type PhoneBell = z.infer<typeof PhoneBellSchema>

export const PushKeysSchema = z.object({ pub: bytes(65, 4), priv: bytes(32) })
export type PushKeys = z.infer<typeof PushKeysSchema>
export function newPushKeys(): PushKeys {
  const e = createECDH('prime256v1')
  e.generateKeys()
  // số có byte 0 ở đầu thì Node bỏ bớt, chuẩn cần đủ 32 byte
  const priv = Buffer.concat([Buffer.alloc(32), e.getPrivateKey()]).subarray(-32)
  return { pub: e.getPublicKey('base64url'), priv: priv.toString('base64url') }
}

/** tin gửi đi; `id` = lượt dựng, tin mới của cùng lượt thay cho tin cũ */
export interface PhoneNote {
  id: string
  title: string
  body: string
}

/** mã hoá một tin cho một điện thoại. `salt`, `from` chỉ để thử với ví dụ trong chuẩn */
export function sealPush(text: string, to: PhoneBell['keys'], o: { salt?: Buffer; from?: Buffer } = {}): Buffer {
  const me = createECDH('prime256v1')
  if (o.from) me.setPrivateKey(o.from)
  else me.generateKeys()
  const theirs = Buffer.from(to.p256dh, 'base64url')
  const mine = me.getPublicKey()
  const derive = (key: Buffer, salt: Buffer, info: string | Buffer, n: number): Buffer => Buffer.from(hkdfSync('sha256', key, salt, info, n))
  const secret = derive(me.computeSecret(theirs), Buffer.from(to.auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32)
  const salt = o.salt ?? randomBytes(16)
  const c = createCipheriv('aes-128-gcm', derive(secret, salt, 'Content-Encoding: aes128gcm\0', 16), derive(secret, salt, 'Content-Encoding: nonce\0', 12))
  const head = Buffer.alloc(21)
  salt.copy(head)
  head.writeUInt32BE(4096, 16)
  head[20] = mine.length
  // byte 2 = hết tin
  return Buffer.concat([head, mine, c.update(text, 'utf8'), c.update(Buffer.from([2])), c.final(), c.getAuthTag()])
}

/** các hãng đòi địa chỉ liên hệ của bên gửi: trang công khai của app */
const CONTACT = 'https://github.com/lehoanglongkigd-eng/ai-edit-studio'
/** chữ ký chứng tỏ tin này do đúng PC đã ghép gửi */
export function pushAuth(endpoint: string, keys: PushKeys, now = Date.now(), contact = CONTACT): string {
  const part = (x: object): string => Buffer.from(JSON.stringify(x)).toString('base64url')
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact })}`
  const pub = Buffer.from(keys.pub, 'base64url')
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: keys.priv, x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } })
  return `vapid t=${body}.${sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}, k=${keys.pub}`
}

/** `gone` = điện thoại đã gỡ app hoặc tắt nhận báo, khỏi gửi nữa */
export type PushResult = 'ok' | 'gone' | 'fail'
export async function sendPush(to: PhoneBell, keys: PushKeys, note: PhoneNote, o: { fetch?: typeof fetch; wait?: number; log?(m: string): void; contact?: string } = {}): Promise<PushResult> {
  const go = o.fetch ?? fetch
  const text = JSON.stringify({ id: note.id, title: note.title.slice(0, 120), body: note.body.slice(0, 400) })
  for (let i = 0; ; i++) {
    let say: string
    try {
      const r = await go(to.endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: pushAuth(to.endpoint, keys, Date.now(), o.contact),
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          // điện thoại tắt máy thì hãng giữ tin tối đa một ngày
          TTL: '86400',
          Urgency: 'high',
          Topic: createHash('sha256').update(note.id).digest('base64url').slice(0, 24),
        },
        body: new Uint8Array(sealPush(text, to.keys)),
      })
      if (r.ok) return 'ok'
      say = `${r.status} ${(await r.text().catch(() => '')).slice(0, 160)}`
      if (r.status === 404 || r.status === 410 || /BadWebPushToken/.test(say)) return 'gone'
      if (r.status < 500 && r.status !== 429) i = 9
    } catch (e) {
      say = (e as Error).message
    }
    if (i >= 2) {
      o.log?.(`[phone] chưa báo được qua ${new URL(to.endpoint).hostname}: ${say}`)
      return 'fail'
    }
    await new Promise((ok) => setTimeout(ok, (o.wait ?? 4000) * (i + 1)))
  }
}
