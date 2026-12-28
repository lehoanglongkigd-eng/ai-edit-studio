/**
 * Lưu trữ cục bộ (thư mục userData của app):
 *   settings.json  — cấu hình nhà cung cấp AI, đường dẫn FFmpeg…
 *   secrets.json   — API key MÃ HOÁ bằng safeStorage (Keychain macOS / DPAPI Windows)
 *   styles/*.json  — kiểu edit của người dùng (ghi đè/bổ sung kiểu mặc định)
 *   recent.json    — dự án gần đây
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import { APP_NAME, OLD_NAME } from '@shared/app'
import type { RecentProject, StyleVersion } from '@shared/ipc'
import { migrateImageSettings } from '@shared/ai-image'
import { AppSettingsSchema, cleanSecret, DEFAULT_SETTINGS, SECRET_NAMES, type AppSettings, type PublicSettings, type SecretName, type SettingsUpdate } from '@shared/schema/settings'
import { EditingStyleSchema, type EditingStyle } from '@shared/schema/style'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
export { brainFile, parseBrainFile } from '@shared/styles/brain'

/** app.getPath ném lỗi (không trả '') khi thư mục hệ thống bị chuyển hướng / mất (Documents trên OneDrive hỏng…) → '' */
export function safeGetPath(name: Parameters<typeof app.getPath>[0]): string {
  try {
    return app.getPath(name)
  } catch {
    return ''
  }
}

export const paths = {
  get userData(): string {
    return app.getPath('userData')
  },
  get styles(): string {
    return join(app.getPath('userData'), 'styles')
  },
  get cache(): string {
    return join(app.getPath('userData'), 'cache')
  },
  get settings(): string {
    return join(app.getPath('userData'), 'settings.json')
  },
  get secrets(): string {
    return join(app.getPath('userData'), 'secrets.json')
  },
  get recent(): string {
    return join(app.getPath('userData'), 'recent.json')
  },
  projectsDir(settings: AppSettings): string {
    return settings.projectsDir || join(safeGetPath('documents') || homedir(), 'AI Edit Studio')
  },
  /** nơi lưu video app tự xuất. (0.17) máy đã có thư mục mang tên cũ của app thì xuất tiếp vào đó, khỏi chia video ra hai nơi */
  outDir(settings: AppSettings): string {
    const base = safeGetPath('videos') || join(homedir(), process.platform === 'win32' ? 'Videos' : 'Movies')
    return settings.templates?.outDir?.trim() || join(base, existsSync(join(base, OLD_NAME)) ? OLD_NAME : APP_NAME)
  },
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

// ---------- Settings & secrets ----------
let settingsCache: AppSettings | null = null

export async function loadSettings(): Promise<AppSettings> {
  if (settingsCache) return settingsCache
  const raw = await readJson<unknown>(paths.settings, null)
  const parsed = AppSettingsSchema.safeParse(raw)
  settingsCache = parsed.success ? parsed.data : structuredClone(DEFAULT_SETTINGS)
  // gpt-image-1 đã bị OpenAI tắt (23/10/2026) → gpt-image-2 (ghi lại ở lần lưu cài đặt tiếp theo)
  if (migrateImageSettings(settingsCache)) console.log('[settings] AI tạo ảnh: gpt-image-1 → gpt-image-2')
  return settingsCache
}

type SecretFile = Partial<Record<SecretName, { enc: boolean; value: string }>>

async function loadSecrets(): Promise<SecretFile> {
  return readJson<SecretFile>(paths.secrets, {})
}

let secretCache: SecretFile | null = null

export async function getSecret(name: SecretName): Promise<string | null> {
  secretCache = secretCache ?? (await loadSecrets())
  const s = secretCache[name]
  if (!s) return null
  try {
    // khoá lưu từ bản cũ có thể dính khoảng trắng / xuống dòng khi dán → làm sạch khi đọc
    return cleanSecret(s.enc ? safeStorage.decryptString(Buffer.from(s.value, 'base64')) : Buffer.from(s.value, 'base64').toString('utf8')) || null
  } catch {
    return null
  }
}

/** Lấy sẵn toàn bộ key (để truyền getter đồng bộ cho registry) */
export async function secretSnapshot(): Promise<(n: SecretName) => string | null> {
  const values = new Map<SecretName, string | null>()
  for (const n of SECRET_NAMES) values.set(n, await getSecret(n))
  return (n) => values.get(n) ?? null
}

export async function publicSettings(): Promise<PublicSettings> {
  const s = await loadSettings()
  secretCache = secretCache ?? (await loadSecrets())
  const secrets = Object.fromEntries(SECRET_NAMES.map((n) => [n, Boolean(secretCache?.[n])])) as Record<SecretName, boolean>
  return { ...s, secrets }
}

export async function updateSettings(u: SettingsUpdate): Promise<PublicSettings> {
  await mkdir(paths.userData, { recursive: true })
  if (u.settings) {
    const parsed = AppSettingsSchema.parse(u.settings)
    settingsCache = parsed
    await writeFile(paths.settings, JSON.stringify(parsed, null, 2))
  }
  if (u.secrets) {
    const file = await loadSecrets()
    for (const [k, raw] of Object.entries(u.secrets) as [SecretName, string | null | undefined][]) {
      if (raw === undefined) continue
      const v = raw === null ? null : cleanSecret(raw)
      if (v === null || v === '') {
        delete file[k]
      } else if (safeStorage.isEncryptionAvailable()) {
        file[k] = { enc: true, value: safeStorage.encryptString(v).toString('base64') }
      } else {
        file[k] = { enc: false, value: Buffer.from(v, 'utf8').toString('base64') }
      }
    }
    await writeFile(paths.secrets, JSON.stringify(file, null, 2), { mode: 0o600 })
    secretCache = file
  }
  return publicSettings()
}

// ---------- Styles ----------
const styleFile = (id: string): string => join(paths.styles, `${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`)

export async function listStyles(): Promise<EditingStyle[]> {
  await mkdir(paths.styles, { recursive: true })
  const user: EditingStyle[] = []
  for (const f of await readdir(paths.styles)) {
    if (!f.endsWith('.json')) continue
    const parsed = EditingStyleSchema.safeParse(await readJson(join(paths.styles, f), null))
    if (parsed.success) user.push(parsed.data)
  }
  const byId = new Map<string, EditingStyle>(BUILTIN_STYLES.map((s) => [s.id, s]))
  for (const s of user) byId.set(s.id, s)
  return [...byId.values()]
}

/** "Bộ não Kiểu Edit": mỗi lần lưu, bản cũ được cất vào styles/.history/<id>/ — quay lại được (giữ 40 bản gần nhất) */
const MAX_VERSIONS = 40
const historyDir = (id: string): string => join(paths.styles, '.history', id.replace(/[^a-zA-Z0-9_-]/g, '_'))

async function snapshotStyle(id: string, reason: string): Promise<void> {
  const f = styleFile(id)
  if (!existsSync(f)) return
  const cur = EditingStyleSchema.safeParse(await readJson(f, null))
  if (!cur.success) return
  const dir = historyDir(id)
  await mkdir(dir, { recursive: true })
  const at = new Date().toISOString()
  await writeFile(join(dir, `${at.replace(/[:.]/g, '-')}.json`), JSON.stringify({ at, reason, style: cur.data }))
  const files = (await readdir(dir)).filter((x) => x.endsWith('.json')).sort()
  for (const old of files.slice(0, Math.max(0, files.length - MAX_VERSIONS))) await rm(join(dir, old), { force: true })
}

export async function saveStyle(style: EditingStyle, reason = 'Lưu'): Promise<EditingStyle> {
  const s = EditingStyleSchema.parse({ ...style, builtIn: false, updatedAt: new Date().toISOString() })
  await mkdir(paths.styles, { recursive: true })
  await snapshotStyle(s.id, reason).catch(() => undefined)
  await writeFile(styleFile(s.id), JSON.stringify(s, null, 2))
  return s
}

export async function removeStyle(id: string): Promise<void> {
  const f = styleFile(id)
  if (existsSync(f)) {
    // vẫn giữ lịch sử phiên bản → khôi phục được nếu xoá nhầm
    await snapshotStyle(id, 'Trước khi xoá').catch(() => undefined)
    await rm(f)
  } else if (BUILTIN_STYLES.some((s) => s.id === id)) throw new Error('Không thể xoá kiểu edit mặc định.')
}

/** Các phiên bản đã cất của một kiểu edit (mới nhất trước) */
export async function listStyleVersions(id: string): Promise<StyleVersion[]> {
  const dir = historyDir(id)
  if (!existsSync(dir)) return []
  const out: StyleVersion[] = []
  for (const f of (await readdir(dir)).filter((x) => x.endsWith('.json')).sort().reverse()) {
    const v = await readJson<{ at: string; reason: string; style: EditingStyle } | null>(join(dir, f), null)
    const parsed = v ? EditingStyleSchema.safeParse(v.style) : null
    if (!v || !parsed?.success) continue
    const st = parsed.data
    out.push({
      file: f,
      at: v.at,
      reason: v.reason,
      version: st.version,
      samples: st.learning.samples,
      examples: st.examples?.length ?? 0,
      corrections: st.corrections?.length ?? 0,
    })
  }
  return out
}

/** Quay lại một phiên bản (bản hiện tại cũng được cất trước khi ghi đè) */
export async function restoreStyleVersion(id: string, file: string): Promise<EditingStyle> {
  const v = await readJson<{ style: EditingStyle } | null>(join(historyDir(id), file.replace(/[\\/]/g, '')), null)
  if (!v) throw new Error('Không tìm thấy phiên bản này.')
  const st = EditingStyleSchema.parse(v.style)
  return saveStyle({ ...st, id }, `Trước khi quay lại bản v${st.version}`)
}


// ---------- Recent ----------
export async function listRecent(): Promise<RecentProject[]> {
  const r = await readJson<RecentProject[]>(paths.recent, [])
  return r.filter((x) => existsSync(x.file)).slice(0, 15)
}

export async function addRecent(item: RecentProject): Promise<void> {
  const r = (await readJson<RecentProject[]>(paths.recent, [])).filter((x) => x.file !== item.file)
  r.unshift(item)
  await mkdir(paths.userData, { recursive: true })
  await writeFile(paths.recent, JSON.stringify(r.slice(0, 30), null, 2))
}
