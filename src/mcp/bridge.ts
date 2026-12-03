/**
 * CẦU MCP (stdio) — Claude Desktop / Claude Code chạy file này:
 *   ELECTRON_RUN_AS_NODE=1 "<NSV Edit>" nsv-mcp.cjs --user-data-dir <userData> [--app <NSV Edit>]
 * Mỗi dòng stdin là một JSON-RPC 2.0 (MCP); công cụ được chuyển thành POST /rpc tới máy chủ điều khiển trong app
 * (cổng + token đọc từ <userData>/control.json). App chưa chạy mà có --app thì tự mở nền rồi chờ.
 *
 * Không import electron / src/main — bundle một file out/mcp/nsv-mcp.cjs. stdout CHỈ chứa dòng giao thức; log ra stderr.
 */
import { spawn as nodeSpawn, type SpawnOptions } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { format } from 'node:util'
import { CONTROL_FILE, ControlFileSchema, formatIssues, parseVi, type ControlFile, type ControlMethod } from '../shared/control'
import { findTool, SERVER_INSTRUCTIONS, toolList, type ToolResult } from './tools'

export const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const

/** bundler có thể thay hằng này bằng phiên bản app (define) */
declare const __NSV_VERSION__: string | undefined
export const BRIDGE_VERSION: string = typeof __NSV_VERSION__ === 'string' ? __NSV_VERSION__ : (process.env.NSV_VERSION ?? '0.6.0')

export const NOT_RUNNING_MESSAGE =
  'Hãy mở NSV Edit trên máy này rồi thử lại — ứng dụng chưa chạy nên Claude chưa điều khiển được (cầu nối không có đường dẫn app để tự mở; cài lại kết nối Claude từ trong NSV Edit để bật tự mở).'

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>
export interface SpawnedLike {
  unref(): void
  on?(event: 'error', listener: (err: Error) => void): unknown
}
export type SpawnLike = (command: string, args: string[], options: SpawnOptions) => SpawnedLike

export interface BridgeOptions {
  userDataDir: string
  /** file chạy NSV Edit — có thì tự mở app (--background) khi app chưa chạy */
  appPath?: string
  fetchImpl?: FetchLike
  spawnImpl?: SpawnLike
  log?(msg: string): void
  version?: string
  /** chờ app mở tối đa (mặc định 45 giây) */
  launchTimeoutMs?: number
  /** timeout mỗi lệnh HTTP (mặc định 60 giây — đủ cho long-poll 50 giây) */
  httpTimeoutMs?: number
}

export interface Bridge {
  /** một dòng JSON-RPC vào → một dòng trả lời (null = không trả lời, vd notification) */
  handle(line: string): Promise<string | null>
}

type Json = Record<string, unknown>
type RpcId = string | number | null

/** lỗi giao thức → JSON-RPC error */
class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message)
  }
}
/** lỗi khi gọi app → kết quả công cụ isError (Claude đọc được) */
class BridgeError extends Error {}
class UnauthorizedError extends Error {}
class CancelledError extends Error {}

const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** lỗi mạng có mã cụ thể (fetch bọc trong cause / AggregateError) */
function hasCode(e: unknown, code: string, depth = 0): boolean {
  if (!e || typeof e !== 'object' || depth > 5) return false
  const o = e as { code?: unknown; cause?: unknown; errors?: unknown }
  if (o.code === code) return true
  if (Array.isArray(o.errors) && o.errors.some((x) => hasCode(x, code, depth + 1))) return true
  return hasCode(o.cause, code, depth + 1)
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return hasCode(e, 'EPERM')
  }
}

export function createBridge(opts: BridgeOptions): Bridge {
  const log = opts.log ?? ((m: string) => process.stderr.write(`[nsv-mcp] ${m}\n`))
  const fetchImpl: FetchLike = opts.fetchImpl ?? ((url, init) => fetch(url, init))
  const spawnImpl: SpawnLike = opts.spawnImpl ?? ((cmd, args, o) => nodeSpawn(cmd, args, o))
  const version = opts.version ?? BRIDGE_VERSION
  const launchTimeout = opts.launchTimeoutMs ?? 45_000
  const httpTimeout = opts.httpTimeoutMs ?? 60_000
  const controlPath = join(opts.userDataDir, CONTROL_FILE)
  /** yêu cầu đang chạy — để notifications/cancelled huỷ được */
  const inflight = new Map<string | number, AbortController>()
  let launching: Promise<ControlFile> | null = null

  async function readControl(): Promise<ControlFile | null> {
    try {
      const r = ControlFileSchema.safeParse(JSON.parse(await readFile(controlPath, 'utf8')))
      // file cũ của tiến trình đã chết → coi như chưa chạy
      return r.success && pidAlive(r.data.pid) ? r.data : null
    } catch {
      return null
    }
  }

  async function healthy(info: ControlFile): Promise<boolean> {
    try {
      const res = await fetchImpl(`http://127.0.0.1:${info.port}/health`, { signal: AbortSignal.timeout(2_000) })
      return res.ok
    } catch {
      return false
    }
  }

  /** mở app nền rồi chờ control.json + /health (gộp các lần gọi song song) */
  function launch(): Promise<ControlFile> {
    const appPath = opts.appPath
    if (!appPath) return Promise.reject(new BridgeError(NOT_RUNNING_MESSAGE))
    launching ??= (async () => {
      const failed: { error?: Error } = {}
      // KHÔNG truyền ELECTRON_RUN_AS_NODE sang app — nếu không app sẽ chạy như node chứ không mở Electron
      const env = { ...process.env }
      delete env.ELECTRON_RUN_AS_NODE
      log(`NSV Edit chưa chạy — mở nền: ${appPath} --background`)
      try {
        const child = spawnImpl(appPath, ['--background'], { detached: true, stdio: 'ignore', env, windowsHide: true })
        child.on?.('error', (e) => (failed.error = e))
        child.unref()
      } catch (e) {
        throw new BridgeError(`Không mở được NSV Edit (${appPath}): ${errMsg(e)}`)
      }
      const deadline = Date.now() + launchTimeout
      while (Date.now() < deadline) {
        if (failed.error) throw new BridgeError(`Không mở được NSV Edit (${appPath}): ${failed.error.message}`)
        const info = await readControl()
        if (info && (await healthy(info))) {
          log(`NSV Edit sẵn sàng ở cổng ${info.port}`)
          return info
        }
        await sleep(250)
      }
      throw new BridgeError(`Đã mở NSV Edit nhưng sau ${Math.round(launchTimeout / 1000)} giây vẫn chưa sẵn sàng. Hãy mở app thủ công rồi thử lại.`)
    })().finally(() => {
      launching = null
    })
    return launching
  }

  async function post(info: ControlFile, method: ControlMethod, params: unknown, signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(httpTimeout)
    let res: Response
    try {
      res = await fetchImpl(`http://127.0.0.1:${info.port}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${info.token}` },
        body: JSON.stringify({ method, params }),
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      })
    } catch (e) {
      if (signal?.aborted) throw new CancelledError('cancelled')
      if (timeout.aborted) throw new BridgeError(`NSV Edit không phản hồi sau ${Math.round(httpTimeout / 1000)} giây (lệnh ${method}).`)
      throw e
    }
    const raw = await res.text()
    let body: { result?: unknown; error?: unknown } = {}
    try {
      body = JSON.parse(raw) as typeof body
    } catch {
      /* không phải JSON */
    }
    if (res.status === 401) throw new UnauthorizedError(typeof body.error === 'string' ? body.error : 'Unauthorized')
    if (!res.ok) throw new BridgeError(typeof body.error === 'string' ? body.error : `NSV Edit trả lỗi HTTP ${res.status}.`)
    return body.result
  }

  /** gọi một lệnh điều khiển: đọc control.json, tự mở app nếu cần, đọc lại token khi 401 */
  async function call(method: ControlMethod, params: unknown, signal?: AbortSignal): Promise<unknown> {
    let info = (await readControl()) ?? (await launch())
    try {
      return await post(info, method, params, signal)
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        // app vừa khởi động lại → token mới
        const again = (await readControl()) ?? (opts.appPath ? await launch() : null)
        if (!again || again.token === info.token) throw new BridgeError('NSV Edit từ chối token (control.json không khớp). Hãy khởi động lại NSV Edit rồi thử lại.')
        return await post(again, method, params, signal)
      }
      if (hasCode(e, 'ECONNREFUSED')) {
        info = await launch()
        return await post(info, method, params, signal)
      }
      if (e instanceof BridgeError || e instanceof CancelledError) throw e
      const code = (e as { cause?: { code?: unknown } }).cause?.code
      throw new BridgeError(`Không kết nối được NSV Edit: ${errMsg(e)}${typeof code === 'string' ? ` (${code})` : ''}. Thử lại hoặc khởi động lại app.`)
    }
  }

  async function callTool(params: unknown, signal: AbortSignal): Promise<ToolResult> {
    const p = isObject(params) ? params : {}
    const tool = findTool(p.name)
    if (!tool) throw new RpcError(-32602, `Không có công cụ "${String(p.name)}".`)
    const args = isObject(p.arguments) ? p.arguments : {}
    const parsed = parseVi(tool.schema, args)
    if (!parsed.success) return { content: [{ type: 'text', text: formatIssues(parsed.error, `Đối số ${tool.name} không hợp lệ`) }], isError: true }
    try {
      const result = await call(tool.method, tool.toParams ? tool.toParams(args) : args, signal)
      return { content: tool.format(result as never) }
    } catch (e) {
      if (e instanceof CancelledError) throw e
      log(`${tool.name} lỗi: ${errMsg(e)}`)
      return { content: [{ type: 'text', text: errMsg(e) }], isError: true }
    }
  }

  async function route(method: string, params: unknown, signal: AbortSignal): Promise<unknown> {
    switch (method) {
      case 'initialize': {
        const asked = isObject(params) ? params.protocolVersion : undefined
        const protocolVersion = (SUPPORTED_PROTOCOLS as readonly unknown[]).includes(asked) ? (asked as string) : SUPPORTED_PROTOCOLS[0]
        const client = isObject(params) && isObject(params.clientInfo) ? `${String(params.clientInfo.name)} ${String(params.clientInfo.version ?? '')}`.trim() : 'không rõ'
        log(`initialize từ ${client} (giao thức ${String(asked)} → ${protocolVersion})`)
        return { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'nsv-edit', title: 'NSV Edit', version }, instructions: SERVER_INSTRUCTIONS }
      }
      case 'ping':
        return {}
      case 'tools/list':
        return { tools: toolList() }
      case 'tools/call':
        return callTool(params, signal)
      default:
        throw new RpcError(-32601, `Method not found: ${method}`)
    }
  }

  const reply = (id: RpcId, result: unknown): Json => ({ jsonrpc: '2.0', id, result })
  const fail = (id: RpcId, code: number, message: string): Json => ({ jsonrpc: '2.0', id, error: { code, message } })

  async function dispatch(msg: unknown): Promise<Json | null> {
    if (!isObject(msg)) return fail(null, -32600, 'Invalid Request')
    const id = msg.id
    const hasId = typeof id === 'string' || typeof id === 'number'
    if (typeof msg.method !== 'string') {
      // trả lời của client cho request của mình (không có) → bỏ qua
      if ('result' in msg || 'error' in msg) return null
      return fail(hasId ? id : null, -32600, 'Invalid Request')
    }
    if (!hasId) {
      // notification: không trả lời; huỷ yêu cầu đang chạy nếu được báo
      if (msg.method === 'notifications/cancelled' && isObject(msg.params)) {
        const rid = msg.params.requestId
        if (typeof rid === 'string' || typeof rid === 'number') inflight.get(rid)?.abort()
      }
      if (id !== undefined && !msg.method.startsWith('notifications/')) return fail(null, -32600, 'Invalid Request: id phải là string hoặc number')
      return null
    }
    const ctrl = new AbortController()
    inflight.set(id, ctrl)
    try {
      return reply(id, await route(msg.method, msg.params, ctrl.signal))
    } catch (e) {
      if (e instanceof CancelledError) return null
      if (e instanceof RpcError) return fail(id, e.code, e.message)
      log(`${msg.method} lỗi: ${errMsg(e)}`)
      return fail(id, -32603, errMsg(e))
    } finally {
      inflight.delete(id)
    }
  }

  return {
    async handle(line: string): Promise<string | null> {
      const t = line.trim()
      if (!t) return null
      let msg: unknown
      try {
        msg = JSON.parse(t)
      } catch {
        return JSON.stringify(fail(null, -32700, 'Parse error'))
      }
      if (Array.isArray(msg)) {
        if (!msg.length) return JSON.stringify(fail(null, -32600, 'Invalid Request'))
        const out = (await Promise.all(msg.map(dispatch))).filter((x): x is Json => !!x)
        return out.length ? JSON.stringify(out) : null
      }
      const r = await dispatch(msg)
      return r ? JSON.stringify(r) : null
    },
  }
}

/** --user-data-dir <dir> | --user-data-dir=<dir> (hoặc env NSV_USER_DATA), --app <file> */
export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): { userDataDir?: string; appPath?: string } {
  const get = (flag: string): string | undefined => {
    for (let i = 0; i < argv.length; i++) {
      if (argv[i] === flag) return argv[i + 1]
      if (argv[i].startsWith(`${flag}=`)) return argv[i].slice(flag.length + 1)
    }
    return undefined
  }
  return { userDataDir: get('--user-data-dir') || env.NSV_USER_DATA || undefined, appPath: get('--app') || env.NSV_APP || undefined }
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  // mọi console.* ra stderr — stdout dành riêng cho giao thức
  const toErr = (...a: unknown[]): void => void process.stderr.write(`${format(...a)}\n`)
  console.log = console.info = console.debug = console.warn = toErr

  const { userDataDir, appPath } = parseArgs(argv)
  if (!userDataDir) {
    process.stderr.write('[nsv-mcp] Thiếu --user-data-dir <thư mục dữ liệu NSV Edit> (hoặc biến môi trường NSV_USER_DATA).\n')
    process.exit(2)
  }
  const bridge = createBridge({ userDataDir, appPath })
  process.stdout.on('error', () => process.exit(0))
  const pending = new Set<Promise<void>>()
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', (line) => {
    const p = bridge
      .handle(line)
      .then((out) => void (out && process.stdout.write(`${out}\n`)))
      .catch((e) => void process.stderr.write(`[nsv-mcp] ${errMsg(e)}\n`))
      .finally(() => pending.delete(p))
    pending.add(p)
  })
  rl.on('close', () => {
    // client đóng stdin → trả nốt các yêu cầu đang chạy rồi thoát
    void Promise.allSettled([...pending]).then(() => process.exit(0))
  })
  process.stderr.write(`[nsv-mcp] NSV Edit MCP ${BRIDGE_VERSION} sẵn sàng (userData: ${userDataDir}${appPath ? `, tự mở: ${appPath}` : ''})\n`)
}

/** chạy trực tiếp (node/electron-as-node nsv-mcp.cjs, tsx bridge.ts) → khởi động; import trong test → không */
function isEntry(): boolean {
  try {
    if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) return true
  } catch {
    /* ESM */
  }
  return /(?:^|[\\/])(?:nsv-mcp\.c?js|bridge\.[cm]?[jt]s)$/.test(process.argv[1] ?? '')
}

if (isEntry()) void main()
