/**
 * (0.18) TAILSCALE TRÊN MÁY NÀY. App chỉ nhờ nó hai việc: hỏi đang chạy chưa, tên máy là gì; và khi người dùng bấm «Bật báo» thì mở một địa chỉ
 * https cho trang điện thoại (`tailscale serve`). iPhone chỉ cho nhận thông báo từ trang https. Địa chỉ đó chỉ thiết bị trong tài khoản Tailscale
 * của người dùng vào được, không mở ra internet (không bao giờ dùng `funnel`).
 */
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** chỉ chạy đúng file ở chỗ cài quen thuộc, không dò theo PATH kẻo gặp file trùng tên */
const PLACES =
  process.platform === 'win32'
    ? [join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe')]
    : ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale', '/usr/bin/tailscale']
/** cửa sổ của Tailscale, để người dùng đăng nhập */
export const TAILSCALE_APP = process.platform === 'win32' ? join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale-ipn.exe') : '/Applications/Tailscale.app'
/** cổng https thử lần lượt: 443 thì địa chỉ khỏi kèm số */
const HTTPS_PORTS = [443, 8443, 10443]

export type Tailnet = { state: 'none' } | { state: 'out' } | { state: 'on'; host: string }
export type Run = (args: string[]) => Promise<string>

export const tailscaleCli = (): string | undefined => PLACES.find((p) => existsSync(p))
/** bản cho Mac gộp cửa sổ và dòng lệnh vào một file: phải dặn thì nó mới chịu làm dòng lệnh */
const AS_CLI = { ...process.env, TAILSCALE_BE_CLI: '1' }
const runner =
  (cli: string): Run =>
  (args) =>
    new Promise((ok, bad) => execFile(cli, args, { windowsHide: true, timeout: 8000, maxBuffer: 4 << 20, env: AS_CLI }, (e, out) => (e ? bad(e) : ok(out))))

/** đọc `tailscale status --json`: đăng nhập và đang bật thì có tên máy trong mạng riêng */
export function readStatus(text: string): Tailnet {
  const x = JSON.parse(text) as { BackendState?: string; Self?: { DNSName?: string } }
  const host = (x.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase()
  return x.BackendState === 'Running' && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(host) ? { state: 'on', host } : { state: 'out' }
}
/** đọc `tailscale serve status --json`: cổng https nào đang chuyển tới app, cổng nào người dùng đã dùng cho việc khác */
export function readServe(text: string, to: number): { mine?: number; used: number[] } {
  const x = JSON.parse(text.trim() || '{}') as { TCP?: Record<string, unknown>; Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }> }
  const mine = Object.entries(x.Web ?? {}).find(([, w]) => new RegExp(`^http://(?:127\\.0\\.0\\.1|localhost):${to}/?$`).test(w.Handlers?.['/']?.Proxy ?? ''))
  return { ...(mine ? { mine: Number(mine[0].split(':').pop()) } : {}), used: Object.keys(x.TCP ?? {}).map(Number) }
}
/** trang Tailscale người dùng phải mở để cho phép, nếu lời của Tailscale có nhắc tới */
export const askIn = (text: string): string | undefined => /https:\/\/login\.tailscale\.com\/[^\s"'<>]+/.exec(text)?.[0]

let last: { at: number; net: Promise<Tailnet> } | null = null
/** trạng thái lúc này; hỏi dồn dập thì dùng lại câu trả lời trong vài giây */
export function tailnet(fresh = false): Promise<Tailnet> {
  if (!fresh && last && Date.now() - last.at < 3000) return last.net
  const cli = tailscaleCli()
  const net: Promise<Tailnet> = cli
    ? runner(cli)(['status', '--json', '--peers=false'])
        .then(readStatus)
        .catch(() => ({ state: 'out' }) as const)
    : Promise.resolve({ state: 'none' })
  last = { at: Date.now(), net }
  return net
}

/** cổng https nào đang mở. Hỏi không được thì dừng, đừng coi như chưa cổng nào dùng: mở đè là hỏng việc khác của người dùng */
async function serving(run: Run, to: number): Promise<{ mine?: number; used: number[] }> {
  try {
    return readServe(await run(['serve', 'status', '--json']), to)
  } catch {
    throw new Error('Không hỏi được Tailscale trên máy này. Mở Tailscale lên, cập nhật bản mới rồi thử lại.')
  }
}
/**
 * Mở địa chỉ https chuyển tới cổng `to` của app, trả về số cổng https. Đang có sẵn thì dùng lại; cổng người dùng đã dùng cho việc khác thì không đụng.
 * Tài khoản chưa bật chứng chỉ https thì Tailscale đưa ra một trang để bấm cho phép (`ask`) rồi đứng chờ: chờ cùng, tối đa `patience`.
 */
export async function openHttps(to: number, ask: (url: string) => void, o: { signal?: AbortSignal; patience?: number; run?: Run; start?: typeof spawn } = {}): Promise<number> {
  const cli = tailscaleCli() ?? ''
  const now = await serving(o.run ?? runner(cli), to)
  if (now.mine) return now.mine
  const port = HTTPS_PORTS.find((p) => !now.used.includes(p))
  if (!port) throw new Error('Tailscale trên máy này đang dùng hết các cổng https cho việc khác.')
  await new Promise<void>((ok, bad) => {
    const p = (o.start ?? spawn)(cli, ['serve', '--bg', `--https=${port}`, `http://127.0.0.1:${to}`], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal: o.signal, env: AS_CLI })
    let said = ''
    const late = setTimeout(() => p.kill(), o.patience ?? 5 * 60_000)
    const hear = (b: Buffer): void => {
      said = (said + b.toString('utf8')).slice(-4000)
      const url = askIn(said)
      if (url) ask(url)
    }
    p.stdout?.on('data', hear)
    p.stderr?.on('data', hear)
    p.on('error', (e) => (clearTimeout(late), bad(e)))
    p.on('close', (code) => {
      clearTimeout(late)
      if (code === 0) return ok()
      const line = said.split('\n').map((x) => x.trim()).filter(Boolean).pop() ?? ''
      bad(new Error(askIn(said) ? 'Chưa thấy bạn cho phép trên trang Tailscale. Bấm «Bật báo» để thử lại.' : /denied|permission/i.test(line) ? 'Tailscale không cho app bật. Mở Tailscale bằng đúng người dùng Windows đang dùng CUKCUK rồi thử lại.' : `Tailscale chưa mở được địa chỉ an toàn. ${line.slice(0, 200)}`.trim()))
    })
  })
  return port
}
/** thôi mở: chỉ gỡ đúng cổng đang chuyển tới app */
export async function closeHttps(to: number, o: { run?: Run } = {}): Promise<void> {
  const cli = tailscaleCli()
  if (!cli && !o.run) return
  const run = o.run ?? runner(cli!)
  const now = await serving(run, to)
  if (now.mine) await run(['serve', `--https=${now.mine}`, 'off'])
}

export const httpsHost = (host: string, port: number): string => (port === 443 ? host : `${host}:${port}`)
/** lần đầu mở, Tailscale mới đi xin chứng chỉ, mất chừng một phút: gọi thử trước để điện thoại khỏi phải chờ. true = đã mở được */
export async function warmHttps(url: string, o: { signal?: AbortSignal; ms?: number; step?: number; fetch?: typeof fetch } = {}): Promise<boolean> {
  const end = Date.now() + (o.ms ?? 120_000)
  while (Date.now() < end && !o.signal?.aborted) {
    const r = await (o.fetch ?? fetch)(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) }).catch(() => null)
    await r?.arrayBuffer().catch(() => undefined)
    if (r?.ok) return true
    await new Promise((ok) => setTimeout(ok, o.step ?? 5000))
  }
  return false
}
