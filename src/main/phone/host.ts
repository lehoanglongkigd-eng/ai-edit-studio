/** (0.10) Nối trang điện thoại với app: bật / tắt, mã ghép, thư mục được phép dùng, đổi lệnh từ điện thoại thành job */
import { createHash, randomBytes } from 'node:crypto'
import { readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { hostname, networkInterfaces } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { app, ipcMain } from 'electron'
import { aiFootageSources } from '@shared/ai-sources'
import { styleSummary, type CapcutStyle } from '@shared/capcut-style'
import { buildCommand, commandProblems, COUNTS, emptyCommand, needsClaude, SECS, sizeOf, takesFrom, targetOf, varietyHint, varietyOf, vibeHints, type CommandDraft, type CommandTarget } from '@shared/command'
import { MOODS } from '@shared/music-mood'
import { IPC } from '@shared/ipc'
import type { PhoneCheck, PhoneCommand, PhoneFolder, PhoneInfo, PhoneJob, PhoneOptions } from '@shared/phone'
import type { PublicSettings, TtsProvider } from '@shared/schema/settings'
import type { JobState, TemplateJobInput } from '@shared/templates/job'
import { notesAskForScenes } from '@shared/templates/notes'
import { TOPIC_CHOICES } from '@shared/templates/takes'
import { defaultTts, VBEE_VOICES } from '@shared/tts-voices'
import { capcutStyles } from '../capcut/host'
import { renameRetry } from '../fs-retry'
import { kindFromExt } from '../media/probe'
import { paths, publicSettings } from '../store'
import page from './page.html?raw'
import { lanAddresses, lanName, PhoneError, startPhoneServer, tailnetAddress, type PhoneHandlers, type PhoneServer } from './server'

const FIRST_PORT = 8790
const MAX_ACTIVE = 10
const MAX_FOLDERS = 300

interface PhoneFile {
  on: boolean
  key: string
  port: number
  folders: string[]
}
export interface PhoneDeps {
  submit(job: TemplateJobInput): Promise<JobState>
  list(limit: number): Promise<JobState[]>
  cancel(id: string): Promise<boolean>
  log?(m: string): void
}

let deps: PhoneDeps | null = null
let server: PhoneServer | null = null
let problem = ''
let seenAt = 0
/** bật / tắt / đổi mã chạy lần lượt, bấm liên tục cũng không mở hai cổng */
let turn: Promise<unknown> = Promise.resolve()

const file = (): string => join(paths.userData, 'phone.json')
const newKey = (): string => randomBytes(16).toString('base64url')
async function load(): Promise<PhoneFile> {
  const x = await readFile(file(), 'utf8').then((s) => JSON.parse(s) as Partial<PhoneFile>).catch(() => ({}) as Partial<PhoneFile>)
  return {
    on: x.on === true,
    key: typeof x.key === 'string' && x.key.length >= 16 ? x.key : newKey(),
    port: Number.isInteger(x.port) ? x.port! : FIRST_PORT,
    folders: Array.isArray(x.folders) ? x.folders.filter((f): f is string => typeof f === 'string') : [],
  }
}
async function save(x: PhoneFile): Promise<void> {
  const tmp = `${file()}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify(x, null, 2), { mode: 0o600 })
  await renameRetry(tmp, file())
}

// ───────── thư mục điện thoại được chọn ─────────

const rootKey = (path: string): string => createHash('sha256').update(path.toLowerCase()).digest('hex').slice(0, 16)
/** mã thư mục = mã thư mục gốc + đường đi bên trong nó: mở lại app vẫn đúng, điện thoại không biết đường dẫn thật */
export const folderId = (root: string, path = root): string => {
  const rel = relative(root, path)
  return rel ? `${rootKey(root)}.${Buffer.from(rel).toString('base64url')}` : rootKey(root)
}
const isDir = (p: string): Promise<boolean> => stat(p).then((s) => s.isDirectory(), () => false)
/** tên kèm thư mục cha, vì nhiều bộ source cùng tên «Gốc» */
const shortName = (p: string): string => [basename(dirname(p)), basename(p)].filter(Boolean).join(' › ') || p

/** thư mục gốc điện thoại mở được: PC cho phép, và source đã dựng trên PC gần đây */
export async function phoneRoots(allowed: string[], used: string[]): Promise<{ id: string; name: string; path: string; recent: boolean }[]> {
  const roots = [...new Set(allowed)]
  const recent = [...new Set(used)].filter((p) => isAbsolute(p) && !roots.includes(p)).slice(0, 8)
  const all = [...recent.map((path) => ({ path, recent: true })), ...roots.map((path) => ({ path, recent: false }))]
  const ok = await Promise.all(all.map((x) => isDir(x.path)))
  return all.filter((_, i) => ok[i]).map((x) => ({ ...x, id: folderId(x.path), name: x.recent ? shortName(x.path) : basename(x.path) || x.path }))
}

/** mã → đường dẫn thật; ra ngoài thư mục gốc (kể cả qua lối tắt) thì không nhận */
export async function folderPath(roots: { id: string; path: string }[], id: string): Promise<{ root: string; path: string } | null> {
  const [key, rel = ''] = id.split('.')
  const root = roots.find((r) => r.id === key)?.path
  if (!root) return null
  const path = resolve(root, Buffer.from(rel, 'base64url').toString('utf8'))
  const inside = (base: string, p: string): boolean => {
    const r = relative(base, p)
    return !isAbsolute(r) && r.split(/[\\/]/)[0] !== '..'
  }
  if (!inside(root, path) || !(await isDir(path))) return null
  const [a, b] = await Promise.all([realpath(root), realpath(path)]).catch(() => [])
  return a && b && inside(a, b) ? { root, path } : null
}

const roots = async (): Promise<Awaited<ReturnType<typeof phoneRoots>>> => {
  const [x, jobs] = await Promise.all([load(), deps ? deps.list(60).catch(() => []) : []])
  return phoneRoots(
    x.folders,
    jobs.filter((j) => j.job.origin !== 'phone').flatMap((j) => j.job.sourceFolders),
  )
}

async function openPhoneFolder(id: string): Promise<PhoneFolder> {
  const from = await roots()
  const at = await folderPath(from, id)
  if (!at) throw new PhoneError('Không còn thấy thư mục này trên PC.')
  const list = await readdir(at.path, { withFileTypes: true }).catch(() => {
    throw new PhoneError('PC không mở được thư mục này.')
  })
  const dirs = list.filter((e) => e.isDirectory() && !/^[.$]/.test(e.name)).slice(0, 2000)
  const dated = await Promise.all(dirs.map(async (e) => ({ name: e.name, path: join(at.path, e.name), at: await stat(join(at.path, e.name)).then((s) => s.mtimeMs, () => 0) })))
  const count = (kind: string): number => list.filter((e) => e.isFile() && !e.name.startsWith('.') && kindFromExt(e.name) === kind).length
  return {
    id,
    name: basename(at.path) || at.path,
    label: from.find((r) => r.path === at.path)?.name ?? shortName(at.path),
    up: at.path === at.root ? null : folderId(at.root, dirname(at.path)),
    videos: count('video'),
    images: count('image'),
    // mới sửa trước: bộ source hôm nay nằm trên cùng
    kids: dated.sort((a, b) => b.at - a.at).slice(0, MAX_FOLDERS).map((k) => ({ id: folderId(at.root, k.path), name: k.name })),
  }
}

// ───────── lệnh từ điện thoại ─────────

const hasVbee = (s: PublicSettings): boolean => s.secrets.vbee && s.secrets.vbeeApp
const capcutOk = process.platform === 'win32'

function voiceOf(c: PhoneCommand, s: PublicSettings): TtsProvider | null {
  if (c.voice === 'capcut') return capcutOk ? { type: 'capcut' } : null
  if (c.voice !== 'vbee' || !hasVbee(s)) return null
  const v = defaultTts('vbee', s.providers.tts)
  if (v.type !== 'vbee' || !c.vbee || c.vbee === v.voice) return v
  // chỉ nhận mã giọng có trong danh sách; tên cũ không đi theo giọng mới
  return VBEE_VOICES.some((x) => x.value === c.vbee) ? { ...v, voice: c.vbee, name: undefined } : v
}

async function draftOf(c: PhoneCommand): Promise<{ d: CommandDraft; to: CommandTarget; s: PublicSettings }> {
  const [s, styles, dir] = await Promise.all([publicSettings(), capcutStyles().catch(() => [] as CapcutStyle[]), c.folder ? roots().then((r) => folderPath(r, c.folder)) : null])
  return { d: { ...emptyCommand(), folders: dir ? [dir.path] : [], pick: c.pick, voice: voiceOf(c, s), script: c.script, topic: c.topic, text: c.text, own: c.own, same: c.same, takes: c.takes, look: c.look, mood: c.mood, facts: c.facts, sec: c.sec, count: c.count }, to: targetOf(c.pick, styles), s }
}

function problemsOf(d: CommandDraft, to: CommandTarget, s: PublicSettings): string[] {
  return [...(s.secrets.anthropic || !needsClaude(d) ? [] : ['PC chưa kết nối Claude. Mở Cài đặt của NSV Edit trên PC để kết nối.']), ...commandProblems(d, to)]
}

export const jobForPhone = (j: JobState): PhoneJob => {
  const active = j.status === 'running' || j.status === 'queued'
  const p = j.job.template.params
  return {
    id: j.id,
    name: j.job.name,
    text: 'topic' in p ? p.topic : p.hook.text,
    active,
    ok: j.status === 'done',
    progress: j.progress,
    message: j.message,
    capcut: j.variants.flatMap((v) => (v.capcut ? [v.capcut.name] : [])),
    notes: active ? [] : [...new Set([...j.variants.flatMap((v) => v.warnings), ...(j.notes ?? [])])].slice(0, 8),
    at: j.createdAt,
  }
}

const sent = new Map<string, Promise<PhoneJob>>()

const handlers: PhoneHandlers = {
  async options(): Promise<PhoneOptions> {
    const [s, styles, dirs] = await Promise.all([publicSettings(), capcutStyles().catch(() => [] as CapcutStyle[]), roots()])
    const mine = defaultTts('vbee', s.providers.tts)
    const voices = VBEE_VOICES.map((v) => ({ id: v.value, name: v.label }))
    if (mine.type === 'vbee') {
      const at = voices.findIndex((v) => v.id === mine.voice)
      voices.unshift(at >= 0 ? voices.splice(at, 1)[0] : { id: mine.voice, name: mine.name?.trim() || 'Giọng đang chọn trên PC' })
    }
    return {
      pc: hostname(),
      capcut: capcutOk,
      claude: s.secrets.anthropic,
      vbee: hasVbee(s),
      vbeeVoices: voices,
      folders: dirs.map(({ id, name, recent }) => ({ id, name, recent })),
      templates: [
        { id: 'knowledge', name: 'Kiến thức', hint: '', mine: false },
        { id: 'beauty', name: 'Beauty', hint: '', mine: false },
        { id: 'news', name: 'Thời sự', hint: '', mine: false },
        ...styles.map((x) => ({ id: x.id, name: x.name, hint: `${styleSummary(x).slice(0, 2).join('. ')}.`, mine: true })),
      ],
      moods: MOODS.map((m) => ({ id: m.id, name: m.label })),
      secs: SECS,
      counts: COUNTS,
    }
  },
  folder: openPhoneFolder,
  async check(c): Promise<PhoneCheck> {
    const { d, to, s } = await draftOf(c)
    const from = takesFrom(d, to.kind, s.secrets.anthropic)
    return {
      ...sizeOf(d, to.kind),
      news: to.kind === 'news',
      ...vibeHints(d, to),
      how: varietyOf(d, to.kind),
      variety: varietyHint(d, to.kind, s.secrets.anthropic),
      takes: from === null ? null : { from, choices: TOPIC_CHOICES[to.kind] },
      problems: problemsOf(d, to, s),
      notes: [
        ...(d.voice?.type === 'capcut' ? ['Giọng CapCut: app tự bấm trong CapCut trên PC, nên PC phải đang mở khoá màn hình. Giọng có dấu ✦ tốn điểm CapCut.'] : []),
        ...(d.voice?.type === 'vbee' ? ['Vbee tính phí theo tài khoản Vbee của bạn.'] : []),
        ...(to.kind !== 'news' && notesAskForScenes(d.text) && aiFootageSources(s).length ? ['Yêu cầu có nhắc thêm cảnh. Chỗ nào source không có, app tạo cảnh bằng AI và tính tiền vào tài khoản của bạn.'] : []),
      ],
    }
  },
  send(c) {
    const again = sent.get(c.once)
    if (again) return again
    const p = (async () => {
      if (!deps) throw new PhoneError('App trên PC chưa sẵn sàng, chờ vài giây rồi gửi lại.')
      const { d, to, s } = await draftOf(c)
      const bad = problemsOf(d, to, s)
      if (bad.length) throw new PhoneError(bad[0])
      if ((await deps.list(100)).filter((j) => jobForPhone(j).active).length >= MAX_ACTIVE) throw new PhoneError('PC đang có quá nhiều video chờ dựng. Đợi bớt rồi gửi tiếp.')
      return jobForPhone(await deps.submit({ ...buildCommand(d, to, { capcut: capcutOk }), origin: 'phone' }))
    })()
    sent.set(c.once, p)
    // gửi hỏng thì cho gửi lại bằng cùng mã
    p.catch(() => sent.delete(c.once))
    if (sent.size > 50) sent.delete(sent.keys().next().value!)
    return p
  },
  jobs: async () => (deps ? await deps.list(100) : []).filter((j) => j.job.origin === 'phone').slice(0, 10).map(jobForPhone),
  // chỉ huỷ được lệnh gửi từ điện thoại
  cancel: async (id) => (deps && (await deps.list(100)).some((j) => j.id === id && j.job.origin === 'phone') ? deps.cancel(id) : false),
}

// ───────── bật / tắt ─────────

async function apply(x: PhoneFile): Promise<void> {
  await server?.close()
  server = null
  problem = ''
  if (!x.on) return
  // bản phát triển: chạy thử chỉ trong máy, khỏi hiện hộp hỏi quyền mạng của Windows
  const bind = app.isPackaged ? undefined : process.env.NSV_PHONE_BIND
  try {
    server = await startPhoneServer({ ports: [x.port, ...[0, 1, 2, 3, 4].map((i) => FIRST_PORT + i).filter((p) => p !== x.port), 0], ...(bind ? { bind } : {}), name: lanName(hostname()), key: x.key, page, handlers, onSeen: () => (seenAt = Date.now()), log: deps?.log })
    // cổng bận chỉ đổi tạm: lần mở sau vẫn thử cổng cũ trước, để mã QR đã in / đã ghim không hỏng
    if (server.port !== x.port && x.port) problem = 'Cổng quen của app đang bị chương trình khác dùng, nên mã QR đã lưu tạm thời không mở được. Khởi động lại PC rồi mở NSV Edit.'
    deps?.log?.(`[phone] cổng ${server.port}`)
  } catch (e) {
    problem = `Chưa bật được: ${(e as Error).message.split('\n')[0]}`
  }
}
const queued = <T>(fn: () => Promise<T>): Promise<T> => {
  const p = turn.then(fn, fn)
  turn = p.catch(() => undefined)
  return p
}
async function change(patch: (x: PhoneFile) => PhoneFile, restart: boolean): Promise<PhoneInfo> {
  return queued(async () => {
    const x = patch(await load())
    await save(x)
    if (restart) await apply(x)
    return info()
  })
}

async function info(): Promise<PhoneInfo> {
  const x = await load()
  const at = lanAddresses(networkInterfaces())
  const name = lanName(hostname())
  const far = tailnetAddress(networkInterfaces())
  const link = (host: string): string => `http://${host}:${server!.port}/#${x.key}`
  return {
    on: x.on,
    running: !!server,
    ...(problem ? { problem } : x.on && server && !at.length && !far ? { problem: 'PC chưa vào mạng nào. Nối Wi-Fi hoặc dây mạng rồi mở lại cửa sổ này.' } : {}),
    links: server
      ? [
          ...(far ? [{ name: 'Mọi nơi: Wi-Fi và 4G', url: link(far), kind: 'anywhere' as const }] : []),
          ...(name ? [{ name: 'Chỉ cùng mạng với PC', url: link(name), kind: 'fixed' as const }] : []),
          ...at.map((a) => ({ name: `Địa chỉ số ${a.name} (${a.ip})`, url: link(a.ip), kind: 'ip' as const })),
        ]
      : [],
    folders: x.folders,
    ...(seenAt ? { seenAt } : {}),
  }
}

export const startPhone = (d: PhoneDeps): Promise<void> => {
  deps = d
  return queued(async () => apply(await load()))
}
export const closePhone = (): Promise<void> =>
  queued(async () => {
    await server?.close()
    server = null
  })

export function registerPhoneIpc(): void {
  ipcMain.handle(IPC.phoneInfo, () => queued(info))
  ipcMain.handle(IPC.phoneSetOn, (_e, on: boolean) => change((x) => ({ ...x, on: on === true }), true))
  ipcMain.handle(IPC.phoneRenew, () => change((x) => ({ ...x, key: newKey() }), true))
  ipcMain.handle(IPC.phoneSetFolders, async (_e, list: unknown) => {
    const want = [...new Set((Array.isArray(list) ? list : []).map(String).filter((p) => isAbsolute(p)).map((p) => resolve(p)))].slice(0, 20)
    return change((x) => ({ ...x, folders: want }), false)
  })
}
