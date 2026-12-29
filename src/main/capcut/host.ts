/** (0.10) Nối phần CapCut với app đang chạy: kho trên máy (đệm) + ghi dự án rồi bật CapCut. Dùng chung cho nút bấm và lượt dựng */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { CapcutStyleSchema, freeName, type CapcutDraftInfo, type CapcutLearnRequest, type CapcutLearnVideoRequest, type CapcutStyle } from '@shared/capcut-style'
import type { CapcutResult, SampleResult } from '@shared/ipc'
import type { BrandKit } from '@shared/library'
import type { Project } from '@shared/schema/project'
import { listLibrary } from '../library'
import { runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'
import { writeLog } from '../log'
import { paths } from '../store'
import { allowPath } from '../protocol'
import { exportToCapcut, findDraftsDir } from './export'
import { fontBook, windowsFontDirs } from './fonts'
import { styleFromSample } from './from-sample'
import { learnStyle, listDrafts, readStyles, writeStyles } from './style'
import { autoVoice, Busy, NeedsYou, openRobot } from './auto-voice'
import type { CapcutAuto } from './voice'
import { EMPTY_LIBRARY, scanCapcutLibrary, type CapcutLibrary } from './library'

const madeFile = (): string => join(paths.userData, 'capcut-made.json')
/** dự án CapCut do app tạo — không tính là «gu» của người dùng, nếu không app sẽ học lại chính nó */
const madeByApp = async (): Promise<Set<string>> =>
  new Set(await readFile(madeFile(), 'utf8').then((s) => (JSON.parse(s) as unknown[]).filter((x): x is string => typeof x === 'string')).catch(() => []))

/** quét lại chỉ đọc dự án vừa đổi nên gọi mỗi lần cũng nhanh */
export const capcutLibrary = async (): Promise<CapcutLibrary> => scanCapcutLibrary({ cacheFile: join(paths.cache, 'capcut-library.json'), skip: await madeByApp() }).catch(() => EMPTY_LIBRARY)

// ───────── «Mẫu của tôi» ─────────

const stylesFile = (): string => join(paths.userData, 'capcut-styles.json')
const draftsRoot = async (): Promise<string> => {
  const root = await findDraftsDir()
  if (!root) throw new Error('Không thấy CapCut trên máy này. Cài CapCut bản máy tính, mở lên một lần rồi thử lại.')
  return root
}
/** (0.17) khung hình của từng clip mẫu, để người dùng nhìn là nhận ra mẫu nào */
const coversDir = (): string => join(paths.userData, 'mau')
export async function capcutStyles(): Promise<CapcutStyle[]> {
  return (await readStyles(stylesFile())).map((s) => {
    const here = (p: string | undefined): string | undefined => (p && existsSync(p) ? (allowPath(p), p) : undefined)
    return s.cover || s.clip ? { ...s, cover: here(s.cover), clip: here(s.clip) } : s
  })
}
let turn: Promise<unknown> = Promise.resolve()
/** (0.18) mọi lần sửa danh sách mẫu đi lần lượt, đọc rồi ghi liền một mạch: học một clip mất cả phút, trong lúc đó người dùng có thể vừa đổi tên hay xoá mẫu khác */
function editStyles(fn: (all: CapcutStyle[]) => CapcutStyle[]): Promise<CapcutStyle[]> {
  const run = turn.then(async () => {
    const next = fn(await capcutStyles())
    await writeStyles(stylesFile(), next)
    return next
  })
  turn = run.catch(() => undefined)
  return run
}
export async function capcutDrafts(): Promise<CapcutDraftInfo[]> {
  const list = await listDrafts(await draftsRoot(), await madeByApp())
  // chỉ mở đường cho ảnh bìa, không phải cả thư mục dự án
  for (const d of list) if (d.cover) allowPath(d.cover)
  return list
}
export async function learnCapcutStyle(req: CapcutLearnRequest): Promise<CapcutStyle> {
  const s = await learnStyle(await draftsRoot(), req)
  await editStyles((all) => [s, ...all])
  return s
}
/** phần đuôi link chỉ để theo dõi người xem hay nhớ giây đang xem. Đuôi lạ thì coi là mã của video: thà có hai mẫu giống nhau còn hơn đè mất mẫu cũ */
const TRACKING = /^(?:utm_\w+|_[rtd]|s|t|si|pp|fs|app|ref|refsrc|feature|start|from|from_page|enter_from|source|lang|locale|hl|gl|ab_channel|is_\w+|sender_\w+|web_id|share_\w+|igsh|igshid|fbclid|gclid|mibextid|rdid|sfnsn)$/i
/** cùng một video, dù link chép ở chỗ khác nhau */
const sameLink = (a = '', b = ''): boolean => {
  const key = (x: string): string => {
    const u = URL.parse(/^https?:\/\//i.test(x) ? x : `https://${x}`)
    if (!u) return x
    const own = [...u.searchParams].filter(([k]) => !TRACKING.test(k)).map((p) => p.join('=')).sort()
    return [u.hostname.replace(/^(?:www|m)\./, ''), u.pathname.replace(/\/+$/, ''), ...own].join(' ')
  }
  return Boolean(a && b) && key(a) === key(b)
}
/**
 * (0.11) kết quả xem video mẫu → «mẫu của tôi», lưu luôn. (0.17) Tên, chủ đề, dạng video app tự nhận ra; giữ lại một khung hình làm bìa.
 * (0.18) Học lại link cũ thì làm mới mẫu cũ chứ không thêm một mẫu y hệt; tên người dùng tự đặt được giữ
 */
export async function learnFromVideo(r: SampleResult, req: CapcutLearnVideoRequest, b: FfmpegBins): Promise<CapcutStyle> {
  const library = await capcutLibrary()
  const brands = (await listLibrary('brands').catch(() => [])) as BrandKit[]
  const fonts = fontBook(windowsFontDirs(), brands.flatMap((k) => [k.heading, k.body]).flatMap((f) => (f.file ? [{ name: f.name, path: f.file }] : [])), library.fonts)
  const title = (req.title?.trim() || r.style.sample?.sources[0]?.name || 'Video mẫu').slice(0, 80)
  const id = (await capcutStyles()).find((x) => sameLink(x.link, req.link))?.id ?? `cc_${randomUUID().slice(0, 8)}`
  // tên file bìa mới mỗi lần: màn hình nhớ hình theo tên file
  const file = join(coversDir(), `${id}-${randomUUID().slice(0, 4)}`)
  const cover = `${file}.jpg`
  const clip = `${file}.mp4`
  await mkdir(coversDir(), { recursive: true })
  await runFfmpegCapture(b, ['-loglevel', 'error', '-y', '-ss', String(r.about?.coverSec ?? 1), '-i', req.path, '-frames:v', '1', '-vf', 'scale=540:-2', '-q:v', '3', cover]).catch(() => undefined)
  // (0.18) mười giây đầu, bản nhỏ không tiếng: rê chuột vào mẫu là nhớ ra ngay clip nào
  await runFfmpegCapture(b, ['-loglevel', 'error', '-y', '-t', '10', '-i', req.path, '-an', '-vf', 'fps=24,scale=360:-2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', clip]).catch(() => undefined)
  const seen = styleFromSample(r, {
    library,
    font: (css, weight) => {
      try {
        return fonts.pick(css, weight, 'Mẹo nhỏ được Ưng ý').path
      } catch {
        return null
      }
    },
  })
  const past: CapcutStyle[] = []
  const [s] = await editStyles((all) => {
    const old = all.find((x) => x.id === id)
    const rest = all.filter((x) => x.id !== id)
    if (old) past.push(old)
    const next = CapcutStyleSchema.parse({
      id,
      ...(old?.named ? { name: old.name, named: true } : { name: freeName((req.name.trim() || r.about?.name || title).slice(0, 56), rest.map((x) => x.name)) }),
      kind: req.kind ?? r.about?.subject ?? 'knowledge',
      from: [title],
      ...(existsSync(cover) ? { cover } : {}),
      ...(existsSync(clip) ? { clip } : {}),
      ...(req.link ? { link: req.link.slice(0, 500) } : {}),
      createdAt: new Date().toISOString(),
      ...seen,
    })
    return [next, ...rest]
  })
  for (const x of past) await dropFiles(x)
  for (const f of [s.cover, s.clip]) if (f) allowPath(f)
  return s
}
/** hình bìa và clip xem lại của một mẫu đã xoá hoặc vừa học lại */
async function dropFiles(s: CapcutStyle): Promise<void> {
  for (const f of [s.cover, s.clip]) if (f && dirname(f) === coversDir()) await rm(f, { force: true }).catch(() => undefined)
}
/** (0.18) đổi tên mẫu; tên trống hoặc quá dài thì giữ phần dùng được */
export async function renameCapcutStyle(id: string, name: string): Promise<CapcutStyle[]> {
  const want = name.replace(/\s+/g, ' ').trim().slice(0, 56)
  if (!want) return capcutStyles()
  return editStyles((all) => all.map((x) => (x.id === id ? { ...x, name: freeName(want, all.flatMap((y) => (y.id === id ? [] : [y.name]))), named: true } : x)))
}
export async function removeCapcutStyle(id: string): Promise<CapcutStyle[]> {
  const gone: CapcutStyle[] = []
  const left = await editStyles((all) => {
    gone.push(...all.filter((x) => x.id === id))
    return all.filter((x) => x.id !== id)
  })
  for (const x of gone) await dropFiles(x)
  return left
}

const capcutExe = (): string => join(process.env.LOCALAPPDATA ?? '', 'CapCut', 'Apps', 'CapCut.exe')
const capcutRunning = async (): Promise<boolean> => (await promisify(execFile)('tasklist', ['/FI', 'IMAGENAME eq CapCut.exe', '/NH'], { windowsHide: true })).stdout.toLowerCase().includes('capcut.exe')

async function withRobot<T>(f: (a: ReturnType<typeof autoVoice>) => Promise<T>, need?: { ocr: boolean }): Promise<T> {
  const robot = await openRobot(paths.cache, need)
  try {
    return await f(autoVoice(robot, { log: (m) => writeLog('info', `[capcut] ${m}`) }))
  } finally {
    robot.stop()
  }
}

/** (0.16) «Mở CapCut»: đang chạy thì đưa cửa sổ lên trước (bật lần hai CapCut lờ đi), chưa chạy thì bật */
export async function openCapcut(): Promise<void> {
  if (process.platform !== 'win32') throw new Error('Chỉ mở được CapCut từ app trên Windows.')
  if ((await capcutRunning().catch(() => false)) && (await withRobot((a) => a.show(), { ocr: false }).catch(() => false))) return
  const err = await shell.openPath(capcutExe())
  if (err) throw new Error('Không mở được CapCut. Bạn mở CapCut bằng tay nhé.')
}

/** (0.12) tự bấm tạo giọng trong CapCut; tên trống / không phải Windows → undefined */
export function capcutAuto(voice: string): CapcutAuto | undefined {
  if (!voice.trim() || process.platform !== 'win32') return undefined
  // (0.17) lần trước trượt giữa chừng thì lần này đóng dự án, làm lại từ trang chủ
  let fresh = false
  return {
    voice: voice.trim(),
    run: async (o) => {
      // chạy lại job cũ: dự án giọng đã có sẵn nhưng CapCut có thể đang tắt
      if (process.env.LOCALAPPDATA && !(await capcutRunning().catch(() => true))) await shell.openPath(capcutExe())
      try {
        const done = await withRobot((a) => a.run({ ...o, fresh, voice: (o.voice || voice).trim() }))
        fresh = false
        return done
      } catch (e) {
        fresh = !(e instanceof Busy)
        writeLog('warn', `[capcut] chưa tự bấm được giọng: ${(e as Error).message}`)
        throw e
      }
    },
    close: (folder) => withRobot((a) => a.close(folder)),
    again: (e) => !(e instanceof NeedsYou),
  }
}

export async function sendToCapcut(project: Project, file: string | null, b: FfmpegBins, o: { rawText?: boolean; /** bìa một màu để bộ tự bấm tìm ra dự án */ mark?: string; /** (0.17) ảnh bìa đã làm */ cover?: string } = {}): Promise<CapcutResult> {
  const brands = (await listLibrary('brands').catch(() => [])) as BrandKit[]
  const r = await exportToCapcut(project, file, {
    ...(o.rawText ? { rawText: true } : {}),
    ...(o.mark ? { paint: async (out: string) => void (await runFfmpegCapture(b, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${o.mark!.replace('#', '0x')}:s=720x1280`, '-frames:v', '1', '-q:v', '2', out])) } : {}),
    ...(o.cover ? { paint: async (out: string) => void (await runFfmpegCapture(b, ['-loglevel', 'error', '-y', '-i', o.cover!, '-frames:v', '1', '-vf', 'scale=720:-2', '-q:v', '2', out])) } : {}),
    library: await capcutLibrary(),
    brandFonts: brands.flatMap((k) => [k.heading, k.body]).flatMap((f) => (f.file ? [{ name: f.name, path: f.file }] : [])),
    cover: async (src, atSec, out) => void (await runFfmpegCapture(b, ['-loglevel', 'error', '-y', ...(atSec > 0 ? ['-ss', String(atSec)] : []), '-i', src, '-frames:v', '1', '-vf', 'scale=720:-2', out])),
    running: capcutRunning,
    launch: async (exe) => {
      const err = await shell.openPath(exe)
      if (err) throw new Error(err)
    },
  })
  await writeFile(madeFile(), JSON.stringify([...(await madeByApp()), r.name].slice(-2000))).catch(() => undefined)
  return r
}
