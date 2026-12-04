/**
 * CÀI KẾT NỐI CLAUDE — ghi mục "nsv-edit" vào claude_desktop_config.json (một cú bấm trong app) và dựng sẵn lệnh
 * `claude mcp add …` cho Claude Code. Chỉ dùng node (không electron) để test được.
 *
 * An toàn: file cấu hình hỏng → KHÔNG ghi; luôn sao lưu <file>.bak-YYYYMMDD-HHmmss trước khi sửa; giữ nguyên mọi
 * khoá / server khác; ghi nguyên tử.
 */
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { renameRetry } from '../fs-retry'
import os from 'node:os'
import path from 'node:path'

export const MCP_SERVER_NAME = 'nsv-edit'

export interface McpServerEntry {
  command: string
  args: string[]
  env: Record<string, string>
}

export type InstallResult = { ok: true; configPath: string; backup?: string; replaced: boolean } | { ok: false; error: string }
export type UninstallResult = { ok: true; configPath: string; backup?: string; removed: boolean } | { ok: false; error: string }

export function claudeDesktopConfigPath(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
  if (platform === 'win32') return path.win32.join(env.APPDATA || path.win32.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
  return path.posix.join(home, '.config', 'Claude', 'claude_desktop_config.json')
}

/** lệnh chạy cầu MCP bằng chính file chạy của app ở chế độ node */
export function buildServerEntry(o: { execPath: string; bridgePath: string; userDataDir: string; appPath?: string }): McpServerEntry {
  return {
    command: o.execPath,
    args: [o.bridgePath, '--user-data-dir', o.userDataDir, ...(o.appPath ? ['--app', o.appPath] : [])],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  }
}

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const pad = (n: number): string => String(n).padStart(2, '0')

/** 20261203-145501 (giờ máy) */
function stamp(d = new Date()): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

type Loaded = { exists: false; config: Json } | { exists: true; config: Json; mode: number } | { error: string }

async function loadConfig(file: string): Promise<Loaded> {
  let raw: string
  let mode = 0o644
  try {
    raw = await readFile(file, 'utf8')
    mode = (await stat(file)).mode & 0o777
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { exists: false, config: {} }
    return { error: `Không đọc được ${file}: ${errMsg(e)}` }
  }
  if (!raw.trim()) return { exists: true, config: {}, mode }
  let config: unknown
  try {
    config = JSON.parse(raw)
  } catch (e) {
    return { error: `File cấu hình Claude Desktop không phải JSON hợp lệ nên KHÔNG ghi đè (${errMsg(e)}). Sửa tay hoặc đổi tên file rồi thử lại: ${file}` }
  }
  if (!isObject(config)) return { error: `File cấu hình Claude Desktop không phải object JSON nên KHÔNG ghi đè: ${file}` }
  if (config.mcpServers !== undefined && !isObject(config.mcpServers)) return { error: `"mcpServers" trong ${file} không phải object nên KHÔNG ghi đè.` }
  return { exists: true, config, mode }
}

/** sao lưu <file>.bak-YYYYMMDD-HHmmss (trùng giây thì thêm -2, -3… — không bao giờ ghi đè bản sao lưu cũ) */
async function backup(file: string): Promise<string> {
  const base = `${file}.bak-${stamp()}`
  for (let i = 1; ; i++) {
    const target = i === 1 ? base : `${base}-${i}`
    try {
      await copyFile(file, target, constants.COPYFILE_EXCL)
      return target
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || i > 50) throw e
    }
  }
}

async function writeAtomic(file: string, data: Json, mode: number): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode })
  try {
    await renameRetry(tmp, file)
  } catch (e) {
    await unlink(tmp).catch(() => undefined)
    throw e
  }
}

export async function installClaudeDesktop(entry: McpServerEntry, configPath: string = claudeDesktopConfigPath()): Promise<InstallResult> {
  const loaded = await loadConfig(configPath)
  if ('error' in loaded) return { ok: false, error: loaded.error }
  const servers = isObject(loaded.config.mcpServers) ? loaded.config.mcpServers : {}
  const replaced = Object.hasOwn(servers, MCP_SERVER_NAME)
  try {
    const bak = loaded.exists ? await backup(configPath) : undefined
    const next = { ...loaded.config, mcpServers: { ...servers, [MCP_SERVER_NAME]: { command: entry.command, args: [...entry.args], env: { ...entry.env } } } }
    await writeAtomic(configPath, next, loaded.exists ? loaded.mode : 0o644)
    return { ok: true, configPath, ...(bak ? { backup: bak } : {}), replaced }
  } catch (e) {
    return { ok: false, error: `Không ghi được cấu hình Claude Desktop: ${errMsg(e)}` }
  }
}

export async function uninstallClaudeDesktop(configPath: string = claudeDesktopConfigPath()): Promise<UninstallResult> {
  const loaded = await loadConfig(configPath)
  if ('error' in loaded) return { ok: false, error: loaded.error }
  const servers = isObject(loaded.config.mcpServers) ? loaded.config.mcpServers : {}
  if (!loaded.exists || !Object.hasOwn(servers, MCP_SERVER_NAME)) return { ok: true, configPath, removed: false }
  try {
    const bak = await backup(configPath)
    const rest = { ...servers }
    delete rest[MCP_SERVER_NAME]
    await writeAtomic(configPath, { ...loaded.config, mcpServers: rest }, loaded.mode)
    return { ok: true, configPath, backup: bak, removed: true }
  } catch (e) {
    return { ok: false, error: `Không ghi được cấu hình Claude Desktop: ${errMsg(e)}` }
  }
}

/** mục "nsv-edit" hiện có trong cấu hình (để biết có cần cài lại khi app đổi chỗ) — null nếu chưa cài / không đọc được */
export async function claudeDesktopEntry(configPath: string = claudeDesktopConfigPath()): Promise<McpServerEntry | null> {
  const loaded = await loadConfig(configPath)
  if ('error' in loaded || !loaded.exists) return null
  const servers = loaded.config.mcpServers
  const entry = isObject(servers) ? servers[MCP_SERVER_NAME] : undefined
  return isObject(entry) ? (entry as unknown as McpServerEntry) : null
}

export async function isClaudeDesktopInstalled(configPath: string = claudeDesktopConfigPath()): Promise<boolean> {
  return (await claudeDesktopEntry(configPath)) !== null
}

/** trích dẫn một đối số cho shell POSIX (sh/bash/zsh) */
export function shellQuote(s: string): string {
  if (s === '') return "''"
  return /^[A-Za-z0-9_\-+=.,/:@%]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`
}

/** lệnh dán vào terminal để thêm vào Claude Code (phạm vi user) */
export function claudeCodeCommand(entry: McpServerEntry): string {
  const env = Object.entries(entry.env).flatMap(([k, v]) => ['-e', shellQuote(`${k}=${v}`)])
  return ['claude', 'mcp', 'add', MCP_SERVER_NAME, '--scope', 'user', ...env, '--', shellQuote(entry.command), ...entry.args.map(shellQuote)].join(' ')
}
