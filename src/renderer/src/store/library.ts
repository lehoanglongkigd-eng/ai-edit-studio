/**
 * Thư viện của tôi phía giao diện: kiểu chữ, template, bộ nhận diện thương hiệu, sticker của tôi.
 * Nạp một lần khi mở app; phông chữ thương hiệu (file người dùng nạp) được đăng ký vào trình duyệt
 * để Preview và Export (chữ vẽ ở renderer) dùng đúng phông.
 */
import { create } from 'zustand'
import { mediaUrl } from '@shared/ipc'
import type { BrandKit, ClipTemplate, LibraryKind, TextPreset } from '@shared/library'
import { api } from '../api'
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
