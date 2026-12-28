/**
 * (0.10) «MỞ TRONG CAPCUT» — ghi dự án thành một thư mục dự án CapCut MỚI (không bao giờ ghi đè, không đụng dự án CapCut khác)
 * rồi mở CapCut. File media không chép: CapCut trỏ thẳng tới file gốc nên đừng xoá / dời chúng.
 */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { resolveAssetPath } from '@shared/paths'
import type { CapcutResult } from '@shared/ipc'
import type { CapcutLook } from '@shared/capcut-style'
import type { Project, TextClip, TransitionType } from '@shared/schema/project'
import { renameRetry } from '../fs-retry'
import { boxPng, type BoxSpec } from './box-art'
import { buildDraft, draftFiles } from './draft'
import { nearTextAnimation, nearTransition, soundAt, type CapcutLibrary } from './library'
import { capcutFontFiles, fontBook, windowsFontDirs, type FontBook } from './fonts'

export interface CapcutDeps {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  /** thư mục dự án CapCut (mặc định: tự tìm) */
  draftsDir?: string
  fonts?: FontBook
  /** kho CapCut trên máy (nhạc, chuyển cảnh) */
  library?: CapcutLibrary
  /** giữ chữ nguyên một dòng (dự án lời đọc: xuống dòng làm giọng đọc ngắt câu) */
  rawText?: boolean
  brandFonts?: { name: string; path: string }[]
  /** lấy một khung làm ảnh bìa */
  cover?(src: string, atSec: number, out: string): Promise<void>
  /** (0.12) vẽ sẵn ảnh bìa (dự án không có hình) */
  paint?(out: string): Promise<void>
  /** CapCut đang mở sẵn → không bật lại, khỏi chen vào lúc người dùng đang dựng dự án khác */
  running?(): Promise<boolean>
  /** mở CapCut */
  launch?(exe: string): Promise<void>
}

/** thư mục dự án CapCut: theo cài đặt trong CapCut, không có thì chỗ mặc định; null = máy chưa cài */
export async function findDraftsDir(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  if (!env.LOCALAPPDATA) return null
  const data = join(env.LOCALAPPDATA, 'CapCut', 'User Data')
  const conf = await readFile(join(data, 'Config', 'globalSetting'), 'utf8').catch(() => '')
  const set = /^currentCustomDraftPath=(.+)$/m.exec(conf)?.[1].trim().replace(/\\\\/g, '\\')
  return [set, join(data, 'Projects', 'com.lveditor.draft')].find((d): d is string => !!d && existsSync(d)) ?? null
}

/** tên thư mục hợp lệ, chưa có trong `root` (trùng thì thêm v2, v3…) */
export function freeDraftName(root: string, wanted: string, taken: (p: string) => boolean = existsSync): string {
  const base = wanted.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'CUKCUK'
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} v${n}`
    if (!taken(join(root, name))) return name
  }
}

export async function exportToCapcut(project: Project, projectFile: string | null, d: CapcutDeps = {}): Promise<CapcutResult> {
  const env = d.env ?? process.env
  if ((d.platform ?? process.platform) !== 'win32') throw new Error('Nút này hiện chỉ dùng được trên Windows.')
  const root = d.draftsDir ?? (await findDraftsDir(env))
  if (!root) throw new Error('Không thấy CapCut trên máy này. Cài CapCut bản máy tính, mở lên một lần rồi thử lại.')
  const fonts = d.fonts ?? fontBook(windowsFontDirs(env), d.brandFonts, d.library?.fonts, () => capcutFontFiles(env))
  const id = (): string => randomUUID().toUpperCase()
  // «mẫu của tôi»: phông, hiệu ứng chữ, chuyển cảnh lấy đúng thứ người dùng đã dùng; thiếu trên máy → như thường
  const mine = project.capcut
  const lookOf = (c?: TextClip): CapcutLook | undefined => (!mine || !c || !mine.families.includes(c.style.fontFamily) ? undefined : c.kind === 'subtitle' ? mine.style.sub : c.kind === 'title' ? (c.start < 300_000 ? mine.style.hook : mine.style.title) : undefined)
  const own = (mine?.style.transitions ?? []).flatMap((x) => d.library?.transitions.find((t) => t.id === x.id) ?? [])
  let cut = 0
  const name = freeDraftName(root, project.name)
  const folder = join(root, name)
  // (0.13) ảnh hộp chữ nằm trong chính dự án CapCut: hộp giống nhau dùng chung một file
  const boxes = new Map<string, { file: string; spec: BoxSpec }>()
  const draft = buildDraft(project, {
    id,
    box: (spec) => {
      const key = JSON.stringify(spec)
      const old = boxes.get(key)
      if (!old) boxes.set(key, { file: `hop-chu-${boxes.size + 1}.png`, spec })
      return join(folder, 'nsv', old?.file ?? `hop-chu-${boxes.size}.png`)
    },
    font: (css, weight, text, c) => {
      const f = lookOf(c)?.font ?? (c?.kind === 'subtitle' && mine?.families.includes(c.style.fontFamily) ? mine.style.title?.font : undefined)
      return (f && fonts.file?.(f, text)) || fonts.pick(css, weight, text)
    },
    ...(d.library ? { sound: (p: string) => soundAt(d.library!, p)?.material ?? null } : {}),
    ...(d.library?.transitions.length ? { transition: (t: TransitionType, turn: number) => (own.length ? own[cut++ % own.length] : nearTransition(d.library!.transitions, t, turn)) } : {}),
    // (0.13) cụm phụ đề chỉ hiện chừng một giây, hiệu ứng chữ CapCut chiếm nửa thời gian đọc → nảy nhẹ như «Mẫu nhanh»
    ...(d.library?.textIn.length
      ? { textIn: (t: string, c: TextClip) => d.library!.textIn.find((a) => a.id === lookOf(c)?.anim?.id) ?? (c.kind === 'subtitle' && c.duration < 1_500_000 ? null : nearTextAnimation(d.library!.textIn, t)) }
      : {}),
    ...(d.library?.stickers.length ? { sticker: (id: string) => d.library!.stickers.find((s) => s.id === id) ?? null } : {}),
    ...(d.rawText ? { rawText: true } : {}),
    path: (a) => {
      if (/^(data:|https?:|blob:)/.test(a.path)) return null
      const path = resolveAssetPath(projectFile, a.path)
      return existsSync(path) ? path : null
    },
  })
  if (!(draft.content.tracks as unknown[]).length) throw new Error('Dự án chưa có gì để đưa sang CapCut.')
  if (!draft.media.some((m) => !m.drawn) && draft.notes[0]?.startsWith('Bỏ qua')) throw new Error('File hình của dự án này không còn trên máy nên chưa đưa sang CapCut được.')
  const nowUs = Date.now() * 1000
  // ghi vào thư mục tạm rồi đổi tên một lần → CapCut không bao giờ thấy dự án dở dang
  const tmp = join(root, `.nsv-${randomUUID().slice(0, 8)}`)
  try {
    for (const [file, data] of Object.entries(draftFiles(draft, { name, folder, root, nowUs, id }))) {
      await mkdir(dirname(join(tmp, file)), { recursive: true })
      await writeFile(join(tmp, file), JSON.stringify(data), 'utf8')
    }
    if (boxes.size) await mkdir(join(tmp, 'nsv'), { recursive: true })
    for (const b of boxes.values()) await writeFile(join(tmp, 'nsv', b.file), boxPng(b.spec))
    const sec = Math.floor(nowUs / 1e6)
    await writeFile(join(tmp, 'draft_settings'), `[General]\ndraft_create_time=${sec}\ndraft_last_edit_time=${sec}\n`, 'utf8')
    const first = draft.media.find((m) => !m.drawn)
    if (d.paint) await d.paint(join(tmp, 'draft_cover.jpg')).catch(() => undefined)
    else if (first && d.cover) await d.cover(first.path, first.still ? 0 : Math.min(1, first.durationUs / 2e6), join(tmp, 'draft_cover.jpg')).catch(() => undefined)
    await renameRetry(tmp, folder)
  } catch (e) {
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined)
    throw e
  }
  const exe = env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'CapCut', 'Apps', 'CapCut.exe') : ''
  const running = d.running ? await d.running().catch(() => false) : false
  const opened = !running && Boolean(d.launch && exe && existsSync(exe)) && (await d.launch!(exe).then(() => true, () => false))
  return { name, folder, notes: draft.notes, opened, running }
}
