/**
 * Thư viện của tôi phía giao diện: kiểu chữ, template, bộ nhận diện thương hiệu, sticker của tôi.
 * Nạp một lần khi mở app; phông chữ thương hiệu (file người dùng nạp) được đăng ký vào trình duyệt
 * để Preview và Export (chữ vẽ ở renderer) dùng đúng phông.
 */
import { create } from 'zustand'
import { mediaUrl } from '@shared/ipc'
import type { BrandKit, ClipTemplate, LibraryKind, TextPreset } from '@shared/library'
import type { Project } from '@shared/schema/project'
import { api, cleanError, isDesktop } from '../api'
import { clearTextCache } from '../lib/textRaster'

interface LibraryState {
  loaded: boolean
  textPresets: TextPreset[]
  templates: ClipTemplate[]
  brands: BrandKit[]
  stickers: string[]
  load(): Promise<void>
  save<K extends LibraryKind>(kind: K, item: K extends 'brands' ? BrandKit : K extends 'templates' ? ClipTemplate : TextPreset): Promise<void>
  remove(kind: LibraryKind, id: string): Promise<void>
  reloadStickers(): Promise<void>
}

const registered = new Set<string>()

/** Đăng ký phông thương hiệu (file .ttf/.otf/.woff) để canvas vẽ được */
export async function registerBrandFonts(brands: BrandKit[]): Promise<void> {
  const jobs: Promise<unknown>[] = []
  for (const b of brands)
    for (const f of [b.heading, b.body]) {
      if (!f.file) continue
      const key = `${f.name}|${f.file}`
      if (registered.has(key)) continue
      registered.add(key)
      try {
        const face = new FontFace(f.name, `url("${mediaUrl(f.file)}")`, { weight: '100 900' })
        document.fonts.add(face)
        jobs.push(face.load().catch(() => registered.delete(key)))
      } catch {
        registered.delete(key)
      }
    }
  if (jobs.length) {
    await Promise.all(jobs)
    clearTextCache()
  }
}

/** Đăng ký phông Google Fonts đã tải (mỗi mặt chữ: độ đậm, nghiêng, unicode-range) — gọi lại sau khi tải thêm */
export async function registerGoogleFonts(): Promise<void> {
  const faces = await api.library.googleFonts().catch(() => [])
  const jobs: Promise<unknown>[] = []
  for (const f of faces) {
    const key = `g|${f.path}|${f.weight}|${f.style}`
    if (registered.has(key)) continue
    registered.add(key)
    try {
      const face = new FontFace(f.family, `url("${mediaUrl(f.path)}") format("woff2")`, { weight: f.weight, style: f.style, ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}) })
      document.fonts.add(face)
      jobs.push(face.load().catch(() => registered.delete(key)))
    } catch {
      registered.delete(key)
    }
  }
  if (jobs.length) {
    await Promise.all(jobs)
    clearTextCache()
  }
}

/**
 * Dự án dùng phông Google chưa có trong máy (vd mở dự án chép từ máy khác) → hỏi «Bạn có muốn tải không?» rồi tải.
 * Trả thông báo cho người dùng (null = không thiếu gì / người dùng bỏ qua).
 */
export async function ensureProjectFonts(project: Project): Promise<string | null> {
  const want = (project.fonts ?? []).filter((f) => f.source === 'google').map((f) => f.family)
  if (!want.length || !isDesktop) return null
  const have = new Set((await api.library.googleFonts().catch(() => [])).map((f) => f.family.toLowerCase()))
  const miss = want.filter((f) => !have.has(f.toLowerCase()))
  if (!miss.length) {
    await registerGoogleFonts()
    return null
  }
  if (!window.confirm(`Dự án dùng phông chưa có trong máy: ${miss.join(', ')}.\nBạn có muốn tải không? (Google Fonts, miễn phí — giấy phép SIL OFL)\n\nKhông tải thì chữ hiện bằng phông gần nhất có sẵn.`)) return null
  const failed: string[] = []
  for (const f of miss) await api.library.downloadGoogleFont(f).catch((e) => failed.push(`${f} (${cleanError(e)})`))
  await registerGoogleFonts()
  return failed.length ? `Chưa tải được phông: ${failed.join(' · ')}` : `Đã tải phông ${miss.join(', ')}`
}

export const useLibrary = create<LibraryState>((set, get) => ({
  loaded: false,
  textPresets: [],
  templates: [],
  brands: [],
  stickers: [],
  async load() {
    const [textPresets, templates, brands, stickers] = await Promise.all([
      api.library.list('textPresets'),
      api.library.list('templates'),
      api.library.list('brands'),
      api.library.customStickers().catch(() => [] as string[]),
    ])
    set({
      loaded: true,
      textPresets: textPresets as TextPreset[],
      templates: templates as ClipTemplate[],
      brands: brands as BrandKit[],
      stickers,
    })
    void registerBrandFonts(brands as BrandKit[])
    void registerGoogleFonts()
  },
  async save(kind, item) {
    await api.library.save(kind, item)
    const list = (get()[kind] as { id: string }[]).filter((x) => x.id !== item.id)
    set({ [kind]: [...list, item] } as Partial<LibraryState>)
    if (kind === 'brands') void registerBrandFonts([item as BrandKit])
  },
  async remove(kind, id) {
    await api.library.remove(kind, id)
    set({ [kind]: (get()[kind] as { id: string }[]).filter((x) => x.id !== id) } as Partial<LibraryState>)
  },
  async reloadStickers() {
    set({ stickers: await api.library.customStickers() })
  },
}))

export const library = (): LibraryState => useLibrary.getState()

/** Bộ nhận diện đang gắn với dự án */
export function activeBrand(brandId: string | undefined, brands: BrandKit[]): BrandKit | null {
  return (brandId && brands.find((b) => b.id === brandId)) || null
}
