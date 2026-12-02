/**
 * THƯ VIỆN CỦA TÔI (main): kiểu chữ, template, bộ nhận diện thương hiệu (JSON trong userData/library),
 * sticker (PNG), logo & phông chữ thương hiệu (chép vào userData/library/files), nhập/xuất file .aibrand.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { IPC } from '@shared/ipc'
import { newId } from '@shared/ids'
import { stickerFileName } from '@shared/stickers'
import { BrandKitSchema, LIBRARY_SCHEMAS, type BrandFile, type BrandKit, type LibraryKind } from '@shared/library'
import { brandFromPdf } from './ai/brand'
import { allowPath } from './protocol'
import { getSecret, loadSettings, paths } from './store'

const KINDS: LibraryKind[] = ['textPresets', 'templates', 'brands']
const root = (): string => join(paths.userData, 'library')
const kindFile = (k: LibraryKind): string => join(root(), `${k}.json`)
export const stickerDir = (): string => join(root(), 'stickers')
const filesDir = (): string => join(root(), 'files')
const STICKER_EXTS = new Set(['.png', '.webp', '.gif', '.jpg', '.jpeg'])
const FONT_EXTS = ['ttf', 'otf', 'woff', 'woff2']
const LOGO_EXTS = ['png', 'webp', 'jpg', 'jpeg']

const win = (e: IpcMainInvokeEvent): BrowserWindow | undefined => BrowserWindow.fromWebContents(e.sender) ?? undefined

function assertKind(k: string): asserts k is LibraryKind {
  if (!KINDS.includes(k as LibraryKind)) throw new Error(`Loại thư viện không hợp lệ: ${k}`)
}

/** Đọc danh sách (bỏ qua mục hỏng thay vì làm hỏng cả thư viện) */
export async function listLibrary(k: LibraryKind): Promise<unknown[]> {
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(kindFile(k), 'utf8'))
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const schema = LIBRARY_SCHEMAS[k]
  return raw.flatMap((x) => {
    const r = schema.safeParse(x)
    return r.success ? [r.data] : []
  })
}

async function writeLibrary(k: LibraryKind, items: unknown[]): Promise<void> {
  await mkdir(root(), { recursive: true })
  const f = kindFile(k)
  const tmp = `${f}.tmp`
  await writeFile(tmp, JSON.stringify(items, null, 2))
  await copyFile(tmp, f)
  await rm(tmp, { force: true })
}

export async function saveLibraryItem(k: LibraryKind, item: { id: string }): Promise<void> {
  const parsed = LIBRARY_SCHEMAS[k].parse(item) as { id: string }
  const list = (await listLibrary(k)) as { id: string }[]
  const i = list.findIndex((x) => x.id === parsed.id)
  if (i >= 0) list[i] = parsed
  else list.push(parsed)
  await writeLibrary(k, list)
}

async function removeLibraryItem(k: LibraryKind, id: string): Promise<void> {
  const list = (await listLibrary(k)) as { id: string }[]
  await writeLibrary(
    k,
    list.filter((x) => x.id !== id),
  )
}

/** Chép file vào thư viện (tên theo nội dung → nạp lại cùng file không nhân bản) */
async function storeFile(src: string, sub: string): Promise<string> {
  const buf = await readFile(src)
  const h = createHash('sha1').update(buf).digest('hex').slice(0, 12)
  const dir = join(filesDir(), sub)
  await mkdir(dir, { recursive: true })
  const safe = basename(src)
    .replace(/\.[^.]+$/, '')
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .slice(0, 40)
  const out = join(dir, `${safe}-${h}${extname(src).toLowerCase()}`)
  if (!existsSync(out)) await writeFile(out, buf)
  allowPath(dir)
  return out
}

async function storeBuffer(buf: Buffer, name: string, sub: string): Promise<string> {
  const h = createHash('sha1').update(buf).digest('hex').slice(0, 12)
  const dir = join(filesDir(), sub)
  await mkdir(dir, { recursive: true })
  const out = join(dir, `${name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40)}-${h}${extname(name).toLowerCase()}`)
  if (!existsSync(out)) await writeFile(out, buf)
  allowPath(dir)
  return out
}

/** Đóng gói bộ nhận diện thành file .aibrand (nhúng logo & phông) */
export async function packBrand(kit: BrandKit): Promise<BrandFile> {
  const files: Record<string, string> = {}
  const pack = async (file: string | undefined): Promise<string | undefined> => {
    if (!file || !existsSync(file)) return undefined
    const key = basename(file)
    files[key] = (await readFile(file)).toString('base64')
    return key
  }
  const k: BrandKit = JSON.parse(JSON.stringify(kit))
  for (const l of k.logos) l.file = (await pack(l.file)) ?? l.file
  for (const f of [k.heading, k.body]) if (f.file) f.file = await pack(f.file)
  return { format: 'aibrand', version: 1, kit: k, files }
}

/** Mở file .aibrand: giải nén logo/phông vào thư viện, trả về bộ nhận diện đã lưu */
export async function unpackBrand(text: string): Promise<BrandKit> {
  const raw = JSON.parse(text) as Partial<BrandFile>
  if (raw.format !== 'aibrand' || !raw.kit) throw new Error('File không phải bộ nhận diện (.aibrand).')
  const files = raw.files ?? {}
  const unpack = async (key: string | undefined, sub: string): Promise<string | undefined> => {
    if (!key) return undefined
    const b64 = files[key]
    if (!b64) return existsSync(key) ? key : undefined
    return storeBuffer(Buffer.from(b64, 'base64'), key, sub)
  }
  const k = raw.kit as BrandKit
  const logos = []
  for (const l of k.logos ?? []) {
    const f = await unpack(l.file, 'logos')
    if (f) logos.push({ ...l, file: f })
  }
  const heading = { ...k.heading, file: await unpack(k.heading?.file, 'fonts') }
  const body = { ...k.body, file: await unpack(k.body?.file, 'fonts') }
  const kit = BrandKitSchema.parse({ ...k, logos, heading, body, updatedAt: new Date().toISOString() })
  await saveLibraryItem('brands', kit)
  return kit
}

export function registerLibraryIpc(): void {
  // các thư mục thư viện được phép hiển thị trong app
  allowPath(stickerDir())
  allowPath(filesDir())

  ipcMain.handle(IPC.libList, (_e, k: string) => {
    assertKind(k)
    return listLibrary(k)
  })
  ipcMain.handle(IPC.libSave, (_e, k: string, item: { id: string }) => {
    assertKind(k)
    return saveLibraryItem(k, item)
  })
  ipcMain.handle(IPC.libRemove, (_e, k: string, id: string) => {
    assertKind(k)
    return removeLibraryItem(k, id)
  })

  /** PNG sticker đã vẽ → cạnh dự án (đi theo dự án) hoặc thư mục sticker chung */
  ipcMain.handle(IPC.libStickerFile, async (_e, key: string, pngBase64: string, projectFile: string | null) => {
    const dir = projectFile ? join(dirname(projectFile), 'stickers') : join(paths.cache, 'stickers')
    await mkdir(dir, { recursive: true })
    const out = join(dir, stickerFileName(key))
    if (!existsSync(out)) await writeFile(out, Buffer.from(pngBase64, 'base64'))
    allowPath(dir)
    return out
  })

  ipcMain.handle(IPC.libCustomStickers, async () => {
    const dir = stickerDir()
    await mkdir(dir, { recursive: true })
    const list = (await readdir(dir)).filter((f) => STICKER_EXTS.has(extname(f).toLowerCase()))
    const withTime = await Promise.all(list.map(async (f) => ({ p: join(dir, f), t: (await stat(join(dir, f))).mtimeMs })))
    return withTime.sort((a, b) => b.t - a.t).map((x) => x.p)
  })
  ipcMain.handle(IPC.libImportStickers, async (e) => {
    const r = await dialog.showOpenDialog(win(e)!, {
      title: 'Thêm sticker của tôi',
      filters: [{ name: 'Ảnh sticker (PNG nền trong, WebP, GIF, JPG)', extensions: ['png', 'webp', 'gif', 'jpg', 'jpeg'] }],
      properties: ['openFile', 'multiSelections'],
    })
    const dir = stickerDir()
    await mkdir(dir, { recursive: true })
    const out: string[] = []
    for (const f of r.filePaths) {
      const dest = join(dir, `${Date.now().toString(36)}-${basename(f).replace(/[^\p{L}\p{N}._-]+/gu, '_')}`)
      await copyFile(f, dest)
      out.push(dest)
    }
    return out
  })
  ipcMain.handle(IPC.libRemoveSticker, async (_e, p: string) => {
    // chỉ xoá file nằm trong thư mục sticker của tôi
    if (dirname(p) !== stickerDir()) throw new Error('Chỉ xoá được sticker trong thư viện của tôi.')
    await rm(p, { force: true })
  })

  ipcMain.handle(IPC.libImportFile, async (e, kind: 'logo' | 'font') => {
    const r = await dialog.showOpenDialog(win(e)!, {
      title: kind === 'logo' ? 'Chọn file logo (PNG nền trong suốt là đẹp nhất)' : 'Chọn file phông chữ thương hiệu',
      filters: [kind === 'logo' ? { name: 'Logo', extensions: LOGO_EXTS } : { name: 'Phông chữ', extensions: FONT_EXTS }],
      properties: ['openFile', ...(kind === 'logo' ? (['multiSelections'] as const) : [])],
    })
    const out: string[] = []
    for (const f of r.filePaths) out.push(await storeFile(f, kind === 'logo' ? 'logos' : 'fonts'))
    return out
  })

  ipcMain.handle(IPC.libImportBrand, async (e) => {
    const r = await dialog.showOpenDialog(win(e)!, {
      title: 'Nạp bộ nhận diện thương hiệu',
      filters: [{ name: 'Bộ nhận diện (.aibrand)', extensions: ['aibrand'] }],
      properties: ['openFile'],
    })
    const f = r.filePaths[0]
    if (!f) return null
    return unpackBrand(await readFile(f, 'utf8'))
  })
  ipcMain.handle(IPC.libBrandFromPdf, async (_e, pdf: string) => {
    const s = await loadSettings()
    const model = s.providers.llm.type === 'anthropic' ? s.providers.llm.model : undefined
    return brandFromPdf(pdf, await getSecret('anthropic'), model)
  })
  ipcMain.handle(IPC.libExportBrand, async (e, kit: BrandKit) => {
    const r = await dialog.showSaveDialog(win(e)!, {
      title: 'Xuất bộ nhận diện thương hiệu',
      defaultPath: `${kit.name.replace(/[\\/:*?"<>|]+/g, '-')}.aibrand`,
      filters: [{ name: 'Bộ nhận diện (.aibrand)', extensions: ['aibrand'] }],
    })
    if (!r.filePath) return null
    await writeFile(r.filePath, JSON.stringify(await packBrand(kit)))
    return r.filePath
  })
}

export const newBrandId = (): string => newId('brand')
