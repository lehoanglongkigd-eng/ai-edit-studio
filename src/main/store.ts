/**
 * Lưu trữ cục bộ (thư mục userData của app):
 *   settings.json  — cấu hình nhà cung cấp AI, đường dẫn FFmpeg…
 *   secrets.json   — API key MÃ HOÁ bằng safeStorage (Keychain macOS / DPAPI Windows)
 *   styles/*.json  — kiểu edit của người dùng (ghi đè/bổ sung kiểu mặc định)
 *   recent.json    — dự án gần đây
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import type { RecentProject } from '@shared/ipc'
import { AppSettingsSchema, DEFAULT_SETTINGS, SECRET_NAMES, type AppSettings, type PublicSettings, type SecretName, type SettingsUpdate } from '@shared/schema/settings'
import { EditingStyleSchema, type EditingStyle } from '@shared/schema/style'
import { BUILTIN_STYLES } from '@shared/styles/builtins'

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
    return settings.projectsDir || join(app.getPath('documents'), 'AI Edit Studio')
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
    return s.enc ? safeStorage.decryptString(Buffer.from(s.value, 'base64')) : Buffer.from(s.value, 'base64').toString('utf8')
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
    for (const [k, v] of Object.entries(u.secrets) as [SecretName, string | null | undefined][]) {
      if (v === undefined) continue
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

export async function saveStyle(style: EditingStyle): Promise<EditingStyle> {
  const s = EditingStyleSchema.parse({ ...style, builtIn: false, updatedAt: new Date().toISOString() })
  await mkdir(paths.styles, { recursive: true })
  await writeFile(styleFile(s.id), JSON.stringify(s, null, 2))
  return s
}

export async function removeStyle(id: string): Promise<void> {
  const f = styleFile(id)
  if (existsSync(f)) await rm(f)
  else if (BUILTIN_STYLES.some((s) => s.id === id)) throw new Error('Không thể xoá kiểu edit mặc định.')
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
