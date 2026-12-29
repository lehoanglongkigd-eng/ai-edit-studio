/** (0.10) Nối trang điện thoại với app: bật / tắt, mã ghép, thư mục được phép dùng, đổi lệnh từ điện thoại thành job */
import { createHash, randomBytes } from 'node:crypto'
import { readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { hostname, networkInterfaces } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { app, ipcMain, powerSaveBlocker, shell } from 'electron'
import { z } from 'zod'
import { accentOf } from '@shared/accent'
import { aiFootageSources, aiImageSource, canHear } from '@shared/ai-sources'
import { isLearnLink, linkIn, styleLine, type CapcutStyle } from '@shared/capcut-style'
import { CAPCUT_LINK } from '@shared/gallery'
import { buildCommand, commandGaps, commandMinutes, COUNTS, coverOf, draftOfJob, draftTitle, emptyCommand, FROM_CAPCUT, needsClaude, roughDraft, secsOf, sizeOf, takesFrom, targetOf, varietyOf, varietyText, vibeHints, voiceCost, wantsVoice, withVoice, type CommandDraft, type CommandTarget, type CoverLook } from '@shared/command'
import { MOODS } from '@shared/music-mood'
import { IPC } from '@shared/ipc'
import { PhoneCommandSchema, type PhoneCheck, type PhoneCommand, type PhoneFolder, type PhoneInfo, type PhoneJob, type PhoneLesson, type PhoneOptions, type PhoneSource } from '@shared/phone'
import type { PublicSettings, TtsProvider } from '@shared/schema/settings'
import { FORM_LABEL, VideoFormSchema, type VideoForm } from '@shared/templates/form'
import { AI_IMAGE_MAX, formOfJob, type JobState, type TemplateJobInput } from '@shared/templates/job'
import { notesAskForScenes } from '@shared/templates/notes'
import { jobHead, jobTitle, lengthText, needFar, reviewNotes, stepAt, stepNames, videoAt, videoPart, videoShort, videoTitle } from '@shared/templates/progress'
import { freshSec, jobShot, keepFiles, planFiles, scriptAt, spread, type Shot, type SourceFile } from '@shared/templates/shots'
import { PRESETS } from '@shared/templates/presets'
import { FACTS_SAY, FORM_SAY, IMAGE_NAME, LOOK_NAME, NEWS_SAY, READY, readyNote, SFX_NAME, SHELF, VOICE_SAY } from '@shared/templates/say'
import { topicChoices, topicStrays } from '@shared/templates/takes'
import { defaultTts, ttsLabel, VBEE_VOICES } from '@shared/tts-voices'
import { capcutLibrary, capcutStyles } from '../capcut/host'
import { renameRetry } from '../fs-retry'
import { kindFromExt } from '../media/probe'
import { paths, publicSettings } from '../store'
import { phoneAssets } from './assets'
import { dropDelivery, finishDelivery, INBOX, receivePiece, receiving, startDelivery } from './inbox'
import page from './page.html?raw'
import { newPushKeys, PhoneBellSchema, PushKeysSchema, sendPush, type PhoneBell, type PhoneNote, type PushKeys } from './push'
import { lanAddresses, lanName, PhoneError, startPhoneServer, tailnetAddress, type PhoneHandlers, type PhoneServer } from './server'
import worker from './sw.js?raw'
import { closeHttps, httpsHost, openHttps, TAILSCALE_APP, tailnet, warmHttps, type Tailnet } from './tailnet'

const FIRST_PORT = 8790
const MAX_ACTIVE = 10
const MAX_FOLDERS = 300
/** số hình trong tấm Source trên điện thoại */
const TILES = 4
const MAX_BELLS = 6
/** mã QR chứa được chừng này chữ (qr.ts) */
const QR_MAX = 106

interface PhoneFile {
  on: boolean
  key: string
  port: number
  folders: string[]
  /** (0.18) khoá ký thông báo của riêng PC này, các điện thoại đang nhận báo */
  push?: PushKeys
  bells: PhoneBell[]
  /** (0.18) địa chỉ https Tailscale đang mở cho trang điện thoại; `to` = cổng trong app mà nó chuyển tới */
  https?: { host: string; port: number; to: number }
}
const HttpsSchema = z.object({ host: z.string().min(3).max(253), port: z.number().int(), to: z.number().int() })
interface SourceLook {
  video: number
  image: number
  files: SourceFile[]
}
export interface PhoneDeps {
  submit(job: TemplateJobInput): Promise<JobState>
  list(limit: number): Promise<JobState[]>
  cancel(id: string): Promise<boolean>
  /** (0.16) «Cho app bấm lại» */
  retryVoice(id: string): Promise<boolean>
  /** (0.16) clip và ảnh trong một thư mục source, kể cả thư mục con */
  scan(folder: string): Promise<SourceLook>
  /** (0.16) ảnh nhỏ (JPEG) chụp từ clip; null = không chụp được */
  picture(shot: { path: string; sec?: number }, width: number): Promise<Buffer | null>
  /** (0.16) học mẫu từ link; bỏ trống = bản này không học được */
  learn?: { ready(): Promise<boolean>; run(link: string, say: (progress: number, message: string) => void): Promise<{ id: string; name: string }> }
  /** (0.18) điện thoại đang dùng app: app chạy nền thì chưa tự thoát */
  touch?(): void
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
/**
 * (0.18) chỉ khi chưa có file mới coi là trống. Đọc trượt một nhịp (phần mềm diệt virus đang giữ file) mà coi là trống thì lần ghi sau xoá mất mã QR
 * cố định, thư mục và những điện thoại đã ghép. File hỏng thật thì để riêng ra rồi mới làm lại từ đầu
 */
async function stored(): Promise<Partial<PhoneFile>> {
  for (let i = 0; ; i++) {
    try {
      const x: unknown = JSON.parse(await readFile(file(), 'utf8'))
      if (x && typeof x === 'object') return x
      throw new SyntaxError('không phải cài đặt của app')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
      if (i < 4) await new Promise((ok) => setTimeout(ok, 60 * 2 ** i))
      else if (!(e instanceof SyntaxError)) throw e
      else {
        // hai nơi cùng đọc thì chỉ một nơi dời được file, nơi kia thấy file không còn là đúng rồi
        await renameRetry(file(), `${file()}.hong`).catch((x: NodeJS.ErrnoException) => {
          if (x.code !== 'ENOENT') throw x
        })
        return {}
      }
    }
  }
}
async function load(): Promise<PhoneFile> {
  const x = await stored()
  return {
    on: x.on === true,
    key: typeof x.key === 'string' && x.key.length >= 16 ? x.key : newKey(),
    port: Number.isInteger(x.port) ? x.port! : FIRST_PORT,
    folders: Array.isArray(x.folders) ? x.folders.filter((f): f is string => typeof f === 'string') : [],
    push: PushKeysSchema.safeParse(x.push).data,
    bells: (Array.isArray(x.bells) ? x.bells : []).flatMap((b) => PhoneBellSchema.safeParse(b).data ?? []),
    https: HttpsSchema.safeParse(x.https).data,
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
/** source = một thư mục, hoặc (0.17) đúng một file video khi cắt livestream */
const isSource = (p: string): Promise<boolean> => stat(p).then((s) => s.isDirectory() || (s.isFile() && kindFromExt(p) === 'video'), () => false)
/** tên kèm thư mục cha, vì nhiều bộ source cùng tên «Gốc» */
const shortName = (p: string): string => [basename(dirname(p)), basename(p)].filter(Boolean).join(' › ') || p

/** thư mục gốc điện thoại mở được: PC cho phép, và source đã dựng trên PC gần đây */
export async function phoneRoots(allowed: string[], used: string[]): Promise<{ id: string; name: string; path: string; recent: boolean }[]> {
  const roots = [...new Set(allowed)]
  const recent = [...new Set(used)].filter((p) => isAbsolute(p) && !roots.includes(p)).slice(0, 8)
  const all = [...recent.map((path) => ({ path, recent: true })), ...roots.map((path) => ({ path, recent: false }))]
  const ok = await Promise.all(all.map((x) => isSource(x.path)))
  return all.filter((_, i) => ok[i]).map((x) => ({ ...x, id: folderId(x.path), name: x.recent ? shortName(x.path) : basename(x.path) || x.path }))
}

const inside = (base: string, p: string): boolean => {
  const r = relative(base, p)
  return !isAbsolute(r) && r.split(/[\\/]/)[0] !== '..'
}
/** mã → đường dẫn thật; ra ngoài thư mục gốc (kể cả qua lối tắt) thì không nhận. `clip` = một file video cũng được */
export async function folderPath(roots: { id: string; path: string }[], id: string, clip = false): Promise<{ root: string; path: string } | null> {
  const [key, rel = ''] = id.split('.')
  const root = roots.find((r) => r.id === key)?.path
  if (!root) return null
  const path = resolve(root, Buffer.from(rel, 'base64url').toString('utf8'))
  if (!inside(root, path) || !(await (clip ? isSource : isDir)(path))) return null
  const [a, b] = await Promise.all([realpath(root), realpath(path)]).catch(() => [])
  return a && b && inside(a, b) ? { root, path } : null
}

/** (0.18) nơi để clip gửi từ điện thoại, cạnh các bản dựng của app */
const inboxDir = async (): Promise<string> => join(paths.projectsDir(await publicSettings()), INBOX)
const roots = async (): Promise<Awaited<ReturnType<typeof phoneRoots>>> => {
  const [x, jobs, inbox] = await Promise.all([load(), deps ? deps.list(60).catch(() => []) : [], inboxDir()])
  return phoneRoots(
    [inbox, ...x.folders],
    jobs.filter((j) => j.job.origin !== 'phone').flatMap((j) => j.job.sourceFolders),
  )
}

async function openPhoneFolder(id: string): Promise<PhoneFolder> {
  const from = await roots()
  const at = await folderPath(from, id)
  if (!at) throw new PhoneError('Không còn thấy thư mục này trên máy tính.')
  const list = await readdir(at.path, { withFileTypes: true }).catch(() => {
    throw new PhoneError('Máy tính không mở được thư mục này.')
  })
  const dirs = list.filter((e) => e.isDirectory() && !/^[.$]/.test(e.name)).slice(0, 2000)
  const clips = list.filter((e) => e.isFile() && !e.name.startsWith('.') && kindFromExt(e.name) === 'video')
  // mới sửa trước: bộ source hôm nay, buổi livestream vừa quay nằm trên cùng
  const newest = async (from: typeof list): Promise<{ id: string; name: string }[]> => {
    const dated = await Promise.all(from.map(async (e) => ({ name: e.name, path: join(at.path, e.name), at: await stat(join(at.path, e.name)).then((s) => s.mtimeMs, () => 0) })))
    return dated.sort((a, b) => b.at - a.at).slice(0, MAX_FOLDERS).map((k) => ({ id: folderId(at.root, k.path), name: k.name }))
  }
  const [kids, files] = await Promise.all([newest(dirs), newest(clips.slice(0, 2000))])
  return {
    id,
    name: basename(at.path) || at.path,
    label: from.find((r) => r.path === at.path)?.name ?? shortName(at.path),
    up: at.path === at.root ? null : folderId(at.root, dirname(at.path)),
    videos: clips.length,
    images: list.filter((e) => e.isFile() && !e.name.startsWith('.') && kindFromExt(e.name) === 'image').length,
    kids,
    files,
  }
}

// ───────── hình cho các khung ─────────

const scans = new Map<string, { until: number; run: Promise<SourceLook> }>()
/** quét source; vừa quét xong chưa tới một phút thì lấy lại */
function lookInto(path: string): Promise<SourceLook> {
  const old = scans.get(path)
  if (old && Date.now() < old.until) return old.run
  const x = { until: Infinity, run: deps!.scan(path) }
  scans.set(path, x)
  x.run.then(
    () => (x.until = Date.now() + 60_000),
    () => scans.delete(path),
  )
  if (scans.size > 12) scans.delete(scans.keys().next().value!)
  return x.run
}
/** chờ tối đa `ms`, chưa xong thì null (việc vẫn chạy tiếp) */
const within = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  new Promise((ok, bad) => {
    const t = setTimeout(() => ok(null), ms)
    p.then(ok, bad).finally(() => clearTimeout(t))
  })
/** điện thoại không mở được file trên PC nên hình đi kèm luôn trong câu trả lời */
const pictures = (shots: Shot[], width: number): Promise<(string | null)[]> =>
  Promise.all(
    shots.map(async (s) => {
      const b = s && (await deps!.picture(s, width).catch(() => null))
      return b ? `data:image/jpeg;base64,${b.toString('base64')}` : null
    }),
  )

/** tổng số giây video trong source */
const lengthOf = (x: SourceLook): number => x.files.reduce((a, f) => a + (f.kind === 'video' ? f.sec : 0), 0)

// ───────── clip gửi từ điện thoại ─────────

/** đang nhận clip thì máy tính đừng ngủ */
let awake: { id: number; timer: NodeJS.Timeout } | null = null
function stayAwake(): void {
  if (awake) return
  const id = powerSaveBlocker.start('prevent-app-suspension')
  const timer = setInterval(() => {
    if (receiving()) return
    clearInterval(timer)
    powerSaveBlocker.stop(id)
    awake = null
  }, 20_000)
  timer.unref()
  awake = { id, timer }
}

// ───────── lệnh từ điện thoại ─────────

const hasVbee = (s: PublicSettings): boolean => s.secrets.vbee && s.secrets.vbeeApp
const capcutOk = process.platform === 'win32'

/** dịch vụ giọng khác đang chọn trong Cài đặt, khi đã có khoá */
function otherVoice(s: PublicSettings): TtsProvider | null {
  const v = s.providers.tts
  return v.type === 'openai-compatible' || ((v.type === 'elevenlabs' || v.type === 'fpt' || v.type === 'viettel') && s.secrets[v.type]) ? v : null
}

function voiceOf(c: PhoneCommand, s: PublicSettings): TtsProvider | null {
  if (c.voice === 'capcut') return capcutOk ? { type: 'capcut', ...(c.capcut === undefined ? {} : { voice: c.capcut }) } : null
  if (c.voice === 'other') return otherVoice(s)
  if (c.voice !== 'vbee' || !hasVbee(s)) return null
  const v = defaultTts('vbee', s.providers.tts)
  if (v.type !== 'vbee' || !c.vbee || c.vbee === v.voice) return v
  // chỉ nhận mã giọng có trong danh sách; tên cũ không đi theo giọng mới
  return VBEE_VOICES.some((x) => x.value === c.vbee) ? { ...v, voice: c.vbee, name: undefined } : v
}

async function draftOf(c: PhoneCommand): Promise<{ d: CommandDraft; to: CommandTarget; s: PublicSettings }> {
  const [s, styles, dir] = await Promise.all([publicSettings(), capcutStyles().catch(() => [] as CapcutStyle[]), c.folder ? roots().then((r) => folderPath(r, c.folder, true)) : null])
  return { d: { ...emptyCommand(), folders: dir ? [dir.path] : [], pick: c.pick, mode: c.mode, voice: voiceOf(c, s), script: c.script, topic: c.topic, text: c.text, own: c.own, same: c.same, takes: c.takes, look: c.look, mood: c.mood, images: c.images, sfx: c.sfx, stickers: c.stickers, cover: c.cover, facts: c.facts, sec: c.sec, count: c.count }, to: targetOf(c.pick, styles, c.mode), s }
}

/** dạng video đang dùng thật: mẫu Thời sự luôn có giọng đọc, xem `targetOf` */
const formOf = (d: CommandDraft, to: CommandTarget): VideoForm => (to.kind === 'news' ? 'voice' : d.mode)

function problemsOf(d: CommandDraft, to: CommandTarget, s: PublicSettings): PhoneCheck['problems'] {
  const live = formOf(d, to) === 'live'
  return [
    ...(live && !canHear(s) ? [{ at: 'ear' as const, say: 'Máy tính chưa nghe được lời trong clip. Trên máy tính, chọn «Cắt livestream» rồi bấm cài phần nghe, một lần là xong.' }] : []),
    ...(s.secrets.anthropic || !needsClaude(d) ? [] : [{ at: 'claude' as const, say: `Máy tính chưa kết nối Claude. Mở Cài đặt của CUKCUK trên máy tính để kết nối${live ? '' : ', hoặc chọn «Tôi tự viết»'}.` }]),
    ...commandGaps(d, to),
  ]
}

/** (0.16) câu gửi sang điện thoại chỉ giữ tên file, bỏ phần thư mục trên PC */
export const noPath = (x: string): string => x.replace(/(?:\b[A-Za-z]:|\\)[\\/](?:[^\\/:*?"<>|\r\n«»]+[\\/])*|\/(?:Users|Volumes|home)\/(?:[^/\r\n«»"]+\/)*/g, '')

/** kiểu chữ học từ mẫu có ghi file phông trên PC, điện thoại không cần biết */
const coverOut = (c: CoverLook): CoverLook => (c.sample ? { ...c, sample: { ...c.sample, font: undefined, anim: undefined } } : c)

const isActive = (j: JobState): boolean => j.status === 'running' || j.status === 'queued'
export function jobForPhone(j: JobState, styles: CapcutStyle[] = [], now = Date.now()): PhoneJob {
  const act = isActive(j)
  const d = roughDraft(j.job, styles)
  const head = jobHead(j, now, true)
  const need = j.need ? needFar(j.need) : null
  const shots = j.variants.map((_, i) => jobShot(j, i))
  return {
    id: j.id,
    name: jobTitle(j.job, styles),
    active: act,
    ok: j.status === 'done',
    title: head.title,
    note: noPath(head.note),
    step: stepAt(j),
    steps: stepNames(j.job),
    need: need && { ...need, body: noPath(need.body) },
    videos: j.variants.map((_, i) => ({ title: videoTitle(j, i), kicker: scriptAt(j.plan, i)?.kicker ?? '', line: videoShort(j, i), state: videoAt(j, i), part: Math.round(videoPart(j, i) * 100) / 100, real: shots[i].real, cover: Boolean(j.variants[i].thumbnailFile) })),
    cover: coverOut(coverOf(d, targetOf(d.pick, styles, d.mode))),
    pics: createHash('sha1').update(JSON.stringify(shots)).digest('hex').slice(0, 12),
    reuse: !act && Boolean(draftOfJob(j.job, styles)),
    quiet: FORM_SAY[formOfJob(j.job)].quiet,
    addVoice: formOfJob(j.job) === 'text' && !act && Boolean(draftOfJob(j.job, styles)),
    fresh: now - (j.finishedAt ?? 0) < 3 * 3600_000,
    capcut: j.variants.flatMap((v) => (v.capcut ? [v.capcut.name] : [])),
    notes: act ? [] : reviewNotes(j).slice(0, 8).map(noPath),
  }
}

/** điện thoại chỉ thấy và chỉ đụng được vào lệnh gửi từ điện thoại */
const mine = async (): Promise<JobState[]> => (deps ? await deps.list(100) : []).filter((j) => j.job.origin === 'phone')
const styleList = (): Promise<CapcutStyle[]> => capcutStyles().catch(() => [])

const sent = new Map<string, Promise<PhoneJob>>()
let lesson: PhoneLesson | null = null

const handlers: PhoneHandlers = {
  async options(): Promise<PhoneOptions> {
    const [s, styles, dirs, inbox, capcutVoices, canLearn, x] = await Promise.all([publicSettings(), styleList(), roots(), inboxDir(), capcutOk ? capcutLibrary().then((l) => l.voices, () => []) : [], deps?.learn?.ready().catch(() => false) ?? false, load()])
    const bell = bellOn(x, await netNow())
    const other = otherVoice(s)
    const mine = defaultTts('vbee', s.providers.tts)
    const voices = VBEE_VOICES.map((v) => ({ id: v.value, name: v.label.replace(/ [—·] /g, ', ') }))
    if (mine.type === 'vbee') {
      const at = voices.findIndex((v) => v.id === mine.voice)
      voices.unshift(at >= 0 ? voices.splice(at, 1)[0] : { id: mine.voice, name: mine.name?.trim() || 'Giọng đang chọn trên máy tính' })
    }
    const { key, say, top, low, on } = accentOf(s.look?.accent)
    return {
      pc: hostname(),
      accent: { key, say, top, low, on },
      capcut: capcutOk,
      claude: s.secrets.anthropic,
      vbee: hasVbee(s),
      vbeeVoices: voices,
      capcutVoices,
      otherVoice: other && ttsLabel(other).replace(/ · /g, ', '),
      imageBy: aiImageSource(s),
      imageMax: AI_IMAGE_MAX,
      canLearn,
      folders: dirs.map(({ id, name, recent }) => ({ id, name, recent })),
      inbox: folderId(inbox),
      bell: bell && x.push ? { key: x.push.pub, url: `https://${far}/` } : null,
      templates: [
        ...styles.map((x) => ({ id: x.id, name: x.name, note: styleLine(x), shelf: 'mine' as const, say: x.name, form: x.form, stickers: x.stickers, only: undefined })),
        ...READY.map((x) => ({ ...x, musicNote: readyNote(x, 'music'), shelf: 'base' as const, form: undefined, stickers: undefined, only: x.id === 'beauty' ? undefined : ('words' as const) })),
        ...PRESETS.flatMap((x) => (x.form === 'live' ? [] : [{ id: x.id, name: x.name, say: x.say, art: x.art, tint: x.tint, note: `${x.note} ${styleLine(x.style, false)}`, shelf: x.form, form: x.form, stickers: x.style.stickers, only: x.form === 'music' ? ('music' as const) : ('words' as const) }])),
      ].map((x) => {
        const mode = x.form ?? 'voice'
        const to = targetOf(x.id, styles, mode)
        return { ...x, kind: to.kind, cover: coverOut(coverOf({ ...emptyCommand(), pick: x.id, mode, topic: x.say }, to)) }
      }),
      shelves: SHELF,
      forms: VideoFormSchema.options.map((id) => ({ id, label: FORM_LABEL[id], secs: secsOf(id), ...FORM_SAY[id] })),
      voiceSay: VOICE_SAY,
      news: NEWS_SAY,
      facts: FACTS_SAY,
      // trang bản 0.17 còn mở trên điện thoại hỏi tên mọi kiểu chữ, cả kiểu không có chữ: thiếu là trang đứng
      names: { look: { ...LOOK_NAME, none: 'Không có chữ' }, sfx: SFX_NAME, images: IMAGE_NAME },
      moods: MOODS.map((m) => ({ id: m.id, name: m.label })),
      counts: COUNTS,
    }
  },
  folder: openPhoneFolder,
  async samples(): Promise<Record<string, string>> {
    const mine = (await styleList()).filter((x) => x.cover)
    const pics = await pictures(mine.map((x) => ({ path: x.cover! })), 200)
    return Object.fromEntries(mine.flatMap((x, i) => (pics[i] ? [[x.id, pics[i]!]] : [])))
  },
  async source(id, count): Promise<PhoneSource> {
    const at = await folderPath(await roots(), id, true)
    if (!at) throw new PhoneError('Không còn thấy thư mục này trên máy tính.')
    const x = await within(lookInto(at.path), 12_000)
    if (!x) return { ready: false }
    const some = (n: number): Shot[] => Array.from({ length: n }, (_, i) => spread(x.files, i, n))
    const [pics, tiles] = await Promise.all([pictures(some(count), 320), pictures(some(x.video ? TILES : Math.min(TILES, x.image)), 200)])
    const sec = lengthOf(x)
    return { ready: true, videos: x.video, images: x.image, long: sec >= 1 ? lengthText(sec) : '', pics, tiles }
  },
  async check(c): Promise<PhoneCheck> {
    const { d, to, s } = await draftOf(c)
    const claude = s.secrets.anthropic
    const from = takesFrom(d, to.kind, claude)
    const size = sizeOf(d, to.kind)
    const vibe = vibeHints(d, to)
    const mode = formOf(d, to)
    const live = mode === 'live'
    // livestream dài bao nhiêu thì nghe lâu bấy nhiêu, dạng khác thì đo những clip chưa đo; source đang đọc dở thì thôi, trang hỏi lại sau
    const look = d.folders.length ? await within(Promise.all(d.folders.map(lookInto)), 1500).catch(() => null) : null
    const sourceSec = (look ?? []).reduce((n, x) => n + (live ? lengthOf(x) : freshSec(keepFiles(x.files, d.drop))), 0)
    const seen = live ? d.folders.length > 0 && ((await deps?.list(60)) ?? []).some((j) => j.status === 'done' && formOfJob(j.job) === 'live' && d.folders.every((f) => j.job.sourceFolders.includes(f))) : Boolean(look) && !sourceSec
    return {
      ...size,
      news: to.kind === 'news',
      mode,
      cover: coverOut(coverOf(d, to, vibe)),
      titles: Array.from({ length: size.count }, (_, i) => draftTitle(d, to.kind, i, claude)),
      look: vibe.look,
      music: vibe.music + (capcutOk ? FROM_CAPCUT : ''),
      moodNow: vibe.moodNow,
      minutes: commandMinutes(d, to, { capcut: capcutOk, seen, ...(sourceSec ? { sourceSec } : {}) }),
      cost: voiceCost(d, to.kind, claude),
      how: varietyOf(d, to.kind),
      variety: varietyText(d, to.kind, claude),
      takes: from === null ? null : { from, choices: topicChoices(to.kind, mode), strays: topicStrays(to.kind, mode) },
      wantsVoice: wantsVoice(d, to),
      problems: problemsOf(d, to, s),
      notes: [
        ...(mode === 'voice' && d.voice?.type === 'capcut' && d.voice.voice !== '' ? ['App tự bấm tạo giọng trong CapCut, nên máy tính phải đang mở khoá màn hình.'] : []),
        ...(mode === 'voice' && d.voice?.type === 'capcut' && d.voice.voice === '' ? ['Tới bước tạo giọng, cần người ngồi ở máy tính bấm trong CapCut.'] : []),
        ...(to.kind !== 'news' && !live && mode !== 'music' && notesAskForScenes(d.text) && aiFootageSources(s).length ? ['Yêu cầu có nhắc thêm cảnh. Chỗ nào source không có, app tạo cảnh bằng AI và tính tiền vào tài khoản của bạn.'] : []),
      ],
    }
  },
  send(c) {
    const again = sent.get(c.once)
    if (again) return again
    const p = (async () => {
      if (!deps) throw new PhoneError('App trên máy tính chưa sẵn sàng, chờ vài giây rồi gửi lại.')
      const { d, to, s } = await draftOf(c)
      const bad = problemsOf(d, to, s)
      if (bad.length) throw new PhoneError(bad[0].say)
      if ((await deps.list(100)).filter(isActive).length >= MAX_ACTIVE) throw new PhoneError('Máy tính đang có quá nhiều video chờ dựng. Đợi bớt rồi gửi tiếp.')
      return jobForPhone(await deps.submit({ ...buildCommand(d, to, { capcut: capcutOk }), origin: 'phone' }), await styleList())
    })()
    sent.set(c.once, p)
    // gửi hỏng thì cho gửi lại bằng cùng mã
    p.catch(() => sent.delete(c.once))
    if (sent.size > 50) sent.delete(sent.keys().next().value!)
    return p
  },
  async jobs() {
    const [list, styles] = await Promise.all([mine(), styleList()])
    return list.slice(0, 10).map((j) => jobForPhone(j, styles))
  },
  async pics(id) {
    const j = (await mine()).find((x) => x.id === id)
    if (!j) return []
    // chưa xem source xong thì lấy hình rải đều trong thư mục, như lúc soạn
    const files = planFiles(j).length ? planFiles(j) : ((await within(Promise.all(j.job.sourceFolders.map(lookInto)), 12_000).catch(() => null)) ?? []).flatMap((x) => x.files)
    return pictures(j.variants.map((_, i) => jobShot(j, i, files).shot), 320)
  },
  async cover(id, n) {
    const j = (await mine()).find((x) => x.id === id)
    const file = j?.variants[n - 1]?.thumbnailFile
    const b = file ? await readFile(file).catch(() => null) : null
    if (!j || !b) throw new PhoneError('Không còn thấy ảnh bìa này trên máy tính.')
    return { image: `data:image/jpeg;base64,${b.toString('base64')}`, title: videoTitle(j, n - 1) }
  },
  again: async (id) => ((await mine()).some((j) => j.id === id) ? deps!.retryVoice(id) : false),
  cancel: async (id) => ((await mine()).some((j) => j.id === id) ? deps!.cancel(id) : false),
  async draft(id, voice) {
    const [list, styles, from] = await Promise.all([mine(), styleList(), roots()])
    const j = list.find((x) => x.id === id)
    const old = j && draftOfJob(j.job, styles)
    const d = old && voice ? withVoice(old) : old
    if (!d) throw new PhoneError('Không lấy lại được lệnh này.')
    const path = d.folders[0] ?? ''
    const root = from.find((r) => path && inside(r.path, path))
    const v = d.voice
    return {
      folderName: root ? (root.path === path ? root.name : shortName(path)) : '',
      command: PhoneCommandSchema.parse({
        ...d,
        folder: root ? folderId(root.path, path) : '',
        voice: !v || v.type === 'none' || v.type === 'system' ? null : v.type === 'capcut' || v.type === 'vbee' ? v.type : 'other',
        ...(v?.type === 'vbee' ? { vbee: v.voice } : {}),
        ...(v?.type === 'capcut' && v.voice !== undefined ? { capcut: v.voice } : {}),
      }),
    }
  },
  async learn(link) {
    if (lesson && !lesson.done && !lesson.error) return lesson
    const url = linkIn(link)
    if (!isLearnLink(url)) throw new PhoneError('Chỉ nhận link TikTok, YouTube hoặc mẫu CapCut.')
    // clip của mẫu CapCut tải thẳng, không cần công cụ tải video
    if (!deps?.learn || !(CAPCUT_LINK.test(url) || (await deps.learn.ready().catch(() => false)))) throw new PhoneError('Máy tính chưa có công cụ tải video. Trên máy tính, dán một link vào tấm «Mẫu» rồi bấm «Học», app sẽ hỏi cài một lần.')
    const now: PhoneLesson = { message: 'Đang tải video…', progress: 0 }
    lesson = now
    void deps.learn
      .run(url, (progress, message) => Object.assign(now, { progress, message }))
      .then(
        (done) => Object.assign(now, { progress: 1, message: 'Xong', done }),
        (e: Error) => {
          deps?.log?.(`[phone] học mẫu: ${e.message}`)
          Object.assign(now, { error: noPath(e.message.split('\n')[0]).slice(0, 300) })
        },
      )
    return now
  },
  lesson: async () => lesson,
  async upload({ files, into }) {
    const root = await inboxDir()
    // gửi thêm vào lượt trước; thư mục đó đã bị xoá thì coi như lượt mới
    const at = into ? await folderPath([{ id: folderId(root), path: root }], into) : null
    const r = await startDelivery(root, at && at.path !== root ? at.path : null, files)
    stayAwake()
    return r
  },
  piece: (id, n, at, body) => receivePiece(id, n, at, body),
  async uploaded(id) {
    const [{ dir, files }, root] = await Promise.all([finishDelivery(id), inboxDir()])
    scans.delete(dir)
    const [one] = files
    return { folder: { id: folderId(root, dir), name: shortName(dir) }, clip: files.length === 1 && kindFromExt(one) === 'video' ? { id: folderId(root, one), name: basename(one) } : null }
  },
  unsend: dropDelivery,
  async bell(one, hello) {
    const keys = await queued(async () => {
      const x = await load()
      if (!x.push || !far) throw new PhoneError('Trên máy tính, mở CUKCUK, bấm «Điện thoại» rồi bấm «Bật báo» trước nhé.')
      await save({ ...x, bells: [...x.bells.filter((b) => b.endpoint !== one.endpoint), one].slice(-MAX_BELLS) })
      return x.push
    })
    // vừa bật thì báo thử ngay một tin, để người dùng thấy là được
    if (!hello || (await sendPush(one, keys, { id: 'cukcuk', title: 'Đã bật báo', body: 'Dựng xong, máy tính sẽ báo ở đây.' }, { wait: 1500, log: deps?.log })) === 'ok') return { ok: true }
    await dropBells([one.endpoint])
    throw new PhoneError('Máy tính chưa gửi được thông báo tới điện thoại này. Kiểm tra mạng của máy tính rồi bấm lại.')
  },
  async unbell(endpoint) {
    await dropBells([endpoint])
    return { ok: true }
  },
}

// ───────── (0.18) báo về điện thoại ─────────

/** tên máy trên địa chỉ https, khi đang mở */
let far: string | undefined
/** đang nhờ Tailscale mở địa chỉ https: chờ người dùng bấm cho phép ở trang nào, đang xin chứng chỉ (`wait`), hoặc vì sao chưa được */
let opening: { stop?: AbortController; ask?: string; wait?: boolean; problem?: string } = {}
/** lượt `keepFar` đang chờ. Người dùng vừa bật hay tắt báo thì lượt đó thôi, kẻo nó mở lại thứ vừa tắt */
let keeping = {}
const netNow = async (): Promise<Tailnet> => (await within(tailnet(), 2500)) ?? { state: 'out' }
/** đang báo được: đã mở địa chỉ https, Tailscale đang chạy. Đổi tên máy trong Tailscale thì địa chỉ cũ hết dùng được */
const bellOn = (x: PhoneFile, net: Tailnet): boolean => Boolean(x.https && net.state === 'on' && net.host === x.https.host)

const dropBells = (gone: string[]): Promise<void> =>
  queued(async () => {
    const x = await load()
    const bells = x.bells.filter((b) => !gone.includes(b.endpoint))
    if (bells.length !== x.bells.length) await save({ ...x, bells })
  })

/** báo cho mọi điện thoại đã bật nhận */
export async function ringPhones(note: PhoneNote): Promise<void> {
  const x = await load()
  if (!x.on || !x.push || !x.https) return
  const keys = x.push
  const text = { ...note, title: noPath(note.title), body: noPath(note.body) }
  const gone = await Promise.all(x.bells.map(async (b) => ((await sendPush(b, keys, text, { log: deps?.log })) === 'gone' ? [b.endpoint] : [])))
  if (gone.flat().length) await dropBells(gone.flat())
}

/** không giữ hàng đợi trong lúc chờ: có khi vài phút sau người dùng mới bấm cho phép trên trang Tailscale */
async function openFar(): Promise<void> {
  keeping = {}
  opening.stop?.abort()
  const now: typeof opening = { stop: new AbortController() }
  opening = now
  try {
    const [net, to] = [await tailnet(true), server?.port]
    if (!to) throw new Error('Bật «Cho điện thoại gửi lệnh dựng video» trước.')
    if (net.state !== 'on') throw new Error(net.state === 'none' ? 'PC này chưa cài Tailscale.' : 'Tailscale trên PC này đang tắt hoặc chưa đăng nhập.')
    const port = await openHttps(to, (url) => (now.ask = url), { signal: now.stop!.signal })
    if (opening !== now) return
    await queued(async () => {
      const x = await load()
      await save({ ...x, push: x.push ?? newPushKeys(), https: { host: net.host, port, to } })
      far = httpsHost(net.host, port)
    })
    const warm: typeof opening = { stop: now.stop, wait: true }
    opening = warm
    void warmHttps(`https://${far}/icon.png`, { signal: now.stop!.signal }).then((ok) => {
      if (opening === warm) opening = ok ? {} : { problem: 'Địa chỉ mới chưa mở được từ PC này. Quét mã mà điện thoại không vào được thì chờ vài phút rồi quét lại.' }
    })
  } catch (e) {
    if (opening === now) opening = { problem: (e as Error).message.split('\n')[0] }
  }
}
async function closeFar(): Promise<void> {
  keeping = {}
  opening.stop?.abort()
  opening = {}
  const x = await load()
  if (x.https) await closeHttps(x.https.to).catch((e: Error) => deps?.log?.(`[phone] ${e.message}`))
  await queued(async () => {
    far = undefined
    await save({ ...(await load()), https: undefined })
  })
}
/**
 * Mỗi lần mở app: địa chỉ https đã bật có còn chuyển đúng tới app không (cổng quen bị chiếm nên app sang cổng khác, Tailscale bị cài lại), kẻo
 * trang đã ghim trên điện thoại không mở được. Máy vừa bật thì Tailscale lên sau app nên hỏi vài lần.
 */
async function keepFar(): Promise<void> {
  const s = server
  const mine = (keeping = {})
  const over = (): boolean => !s || server !== s || keeping !== mine
  for (const sec of [1, 15, 60, 240]) {
    await new Promise((ok) => setTimeout(ok, sec * 1000).unref())
    const { https } = await load()
    if (!https || over()) return
    if ((await tailnet(true)).state !== 'on') continue
    if (over()) return
    if (https.to !== s!.port) await closeHttps(https.to).catch(() => undefined)
    return over() ? undefined : openFar()
  }
}

// ───────── bật / tắt ─────────

async function apply(x: PhoneFile): Promise<void> {
  await server?.close()
  server = null
  problem = ''
  far = x.https && httpsHost(x.https.host, x.https.port)
  if (!x.on) {
    // tắt điện thoại thì đóng luôn địa chỉ https, kẻo chương trình khác lấy cổng đó là lộ ra; bật lại thì `keepFar` mở lại đúng địa chỉ cũ
    opening.stop?.abort()
    opening = {}
    if (x.https) await closeHttps(x.https.to).catch((e: Error) => deps?.log?.(`[phone] ${e.message}`))
    return
  }
  // bản phát triển: chạy thử chỉ trong máy, khỏi hiện hộp hỏi quyền mạng của Windows
  const bind = app.isPackaged ? undefined : process.env.NSV_PHONE_BIND
  try {
    server = await startPhoneServer({ ports: [x.port, ...[0, 1, 2, 3, 4].map((i) => FIRST_PORT + i).filter((p) => p !== x.port), 0], ...(bind ? { bind } : {}), name: lanName(hostname()), far: () => far, key: x.key, page, worker, assets: phoneAssets, handlers, onSeen: () => ((seenAt = Date.now()), deps?.touch?.()), log: deps?.log })
    // cổng bận chỉ đổi tạm: lần mở sau vẫn thử cổng cũ trước, để mã QR đã in / đã ghim không hỏng
    if (server.port !== x.port && x.port) problem = 'Cổng quen của app đang bị chương trình khác dùng, nên mã QR đã lưu tạm thời không mở được. Khởi động lại PC rồi mở CUKCUK.'
    deps?.log?.(`[phone] cổng ${server.port}`)
    if (x.https) void keepFar()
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
  const anywhere = tailnetAddress(networkInterfaces())
  const link = (host: string): string => `http://${host}:${server!.port}/#${x.key}`
  const [net, inbox] = await Promise.all([netNow(), inboxDir()])
  const bell = bellOn(x, net)
  const { ask, wait, problem: trouble } = opening
  return {
    on: x.on,
    running: !!server,
    tailscale: net.state,
    bell: { on: bell, phones: x.bells.length, ...(ask ? { ask } : {}), ...(wait ? { wait } : {}), ...(trouble ? { problem: trouble } : {}) },
    ...((await isDir(inbox)) ? { inbox } : {}),
    ...(problem ? { problem } : x.on && server && !at.length && !anywhere ? { problem: 'PC chưa vào mạng nào. Nối Wi-Fi hoặc dây mạng rồi mở lại cửa sổ này.' } : {}),
    links: server
      ? [
          ...(bell ? [{ name: 'Mọi nơi, có báo khi dựng xong', url: `https://${far}/#${x.key}`, kind: 'anywhere' as const }] : []),
          ...(anywhere ? [{ name: 'Mọi nơi: Wi-Fi và 4G', url: link(anywhere), kind: 'anywhere' as const }] : []),
          ...(name ? [{ name: 'Chỉ cùng mạng với PC', url: link(name), kind: 'fixed' as const }] : []),
          ...at.map((a) => ({ name: `Địa chỉ số ${a.name} (${a.ip})`, url: link(a.ip), kind: 'ip' as const })),
        ].filter((l) => Buffer.byteLength(l.url) <= QR_MAX)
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
    opening.stop?.abort()
    await server?.close()
    server = null
  })

export function registerPhoneIpc(): void {
  ipcMain.handle(IPC.phoneInfo, () => queued(info))
  ipcMain.handle(IPC.phoneSetOn, (_e, on: boolean) => change((x) => ({ ...x, on: on === true }), true))
  ipcMain.handle(IPC.phoneRenew, () => change((x) => ({ ...x, key: newKey(), bells: [] }), true))
  ipcMain.handle(IPC.phoneBell, async (_e, on: unknown) => {
    if (on !== true) await closeFar()
    else {
      // chờ một lát cho kịp thấy kết quả; còn phải bấm cho phép trên trang Tailscale thì trả lời luôn, cửa sổ hỏi lại sau
      let done = false
      void openFar().finally(() => (done = true))
      for (let i = 0; i < 45 && !done && !opening.ask; i++) await new Promise((ok) => setTimeout(ok, 200))
    }
    return queued(info)
  })
  ipcMain.handle(IPC.phoneTailscale, () => shell.openPath(TAILSCALE_APP))
  ipcMain.handle(IPC.phoneSetFolders, async (_e, list: unknown) => {
    const want = [...new Set((Array.isArray(list) ? list : []).map(String).filter((p) => isAbsolute(p)).map((p) => resolve(p)))].slice(0, 20)
    return change((x) => ({ ...x, folders: want }), false)
  })
}
