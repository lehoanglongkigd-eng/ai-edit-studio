/** (0.10) Nối phần CapCut với app đang chạy: kho trên máy (đệm) + ghi dự án rồi bật CapCut. Dùng chung cho nút bấm và Mẫu nhanh */
import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { CapcutStyleSchema, type CapcutDraftInfo, type CapcutLearnRequest, type CapcutLearnVideoRequest, type CapcutStyle } from '@shared/capcut-style'
import type { CapcutResult, SampleResult } from '@shared/ipc'
import type { BrandKit } from '@shared/library'
import type { Project } from '@shared/schema/project'
import { listLibrary } from '../library'
import { runFfmpegCapture, type FfmpegBins } from '../media/ffmpeg'
import { paths } from '../store'
import { allowPath } from '../protocol'
import { exportToCapcut, findDraftsDir } from './export'
import { fontBook, windowsFontDirs } from './fonts'
import { styleFromSample } from './from-sample'
import { learnStyle, listDrafts, readStyles, writeStyles } from './style'
import { autoVoice, Busy, openRobot } from './auto-voice'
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
export const capcutStyles = (): Promise<CapcutStyle[]> => readStyles(stylesFile())
export async function capcutDrafts(): Promise<CapcutDraftInfo[]> {
  const list = await listDrafts(await draftsRoot(), await madeByApp())
  // chỉ mở đường cho ảnh bìa, không phải cả thư mục dự án
  for (const d of list) if (d.cover) allowPath(d.cover)
  return list
}
export async function learnCapcutStyle(req: CapcutLearnRequest): Promise<CapcutStyle> {
  const s = await learnStyle(await draftsRoot(), req)
  await writeStyles(stylesFile(), [s, ...(await capcutStyles())])
  return s
}
/** (0.11) kết quả xem video mẫu → «mẫu của tôi», lưu luôn */
export async function learnFromVideo(r: SampleResult, req: CapcutLearnVideoRequest): Promise<CapcutStyle> {
  const library = await capcutLibrary()
  const brands = (await listLibrary('brands').catch(() => [])) as BrandKit[]
  const fonts = fontBook(windowsFontDirs(), brands.flatMap((k) => [k.heading, k.body]).flatMap((f) => (f.file ? [{ name: f.name, path: f.file }] : [])), library.fonts)
  const title = (req.title?.trim() || r.style.sample?.sources[0]?.name || 'Video mẫu').slice(0, 80)
  const s = CapcutStyleSchema.parse({
    id: `cc_${randomUUID().slice(0, 8)}`,
    name: (req.name.trim() || title).slice(0, 60),
    kind: req.kind,
    from: [title],
    ...(req.link ? { link: req.link.slice(0, 500) } : {}),
    createdAt: new Date().toISOString(),
    ...styleFromSample(r, {
      library,
      font: (css, weight) => {
        try {
          return fonts.pick(css, weight, 'Mẹo nhỏ được Ưng ý').path
        } catch {
          return null
        }
      },
    }),
  })
  await writeStyles(stylesFile(), [s, ...(await capcutStyles())])
  return s
}
export async function removeCapcutStyle(id: string): Promise<CapcutStyle[]> {
  const left = (await capcutStyles()).filter((x) => x.id !== id)
  await writeStyles(stylesFile(), left)
  return left
}

const capcutRunning = async (): Promise<boolean> => (await promisify(execFile)('tasklist', ['/FI', 'IMAGENAME eq CapCut.exe', '/NH'], { windowsHide: true })).stdout.toLowerCase().includes('capcut.exe')

/** (0.12) tự bấm tạo giọng trong CapCut; tên trống / không phải Windows → undefined */
export function capcutAuto(voice: string): CapcutAuto | undefined {
  if (!voice.trim() || process.platform !== 'win32') return undefined
  const withRobot = async <T>(f: (a: ReturnType<typeof autoVoice>) => Promise<T>): Promise<T> => {
    const robot = await openRobot(paths.cache)
    try {
      return await f(autoVoice(robot))
    } finally {
      robot.stop()
    }
  }
  return {
    voice: voice.trim(),
    run: async (o) => {
      // chạy lại job cũ: dự án giọng đã có sẵn nhưng CapCut có thể đang tắt
      if (process.env.LOCALAPPDATA && !(await capcutRunning().catch(() => true))) await shell.openPath(join(process.env.LOCALAPPDATA, 'CapCut', 'Apps', 'CapCut.exe'))
      return withRobot((a) => a.run({ ...o, voice: (o.voice || voice).trim() }))
    },
    close: (folder) => withRobot((a) => a.close(folder)),
    again: (e) => e instanceof Busy,
  }
}

export async function sendToCapcut(project: Project, file: string | null, b: FfmpegBins, o: { rawText?: boolean; /** bìa một màu để bộ tự bấm tìm ra dự án */ mark?: string } = {}): Promise<CapcutResult> {
  const brands = (await listLibrary('brands').catch(() => [])) as BrandKit[]
  const r = await exportToCapcut(project, file, {
    ...(o.rawText ? { rawText: true } : {}),
    ...(o.mark ? { paint: async (out: string) => void (await runFfmpegCapture(b, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${o.mark!.replace('#', '0x')}:s=720x1280`, '-frames:v', '1', '-q:v', '2', out])) } : {}),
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
