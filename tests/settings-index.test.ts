import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { AppSettingsSchema, DEFAULT_SETTINGS } from '@shared/schema/settings'
import { autosaveMs, blocksOf, dirtyTabs, searchSettings, SETTINGS_BLOCKS, SETTINGS_TABS } from '@shared/settings-index'
import { cacheUsage, clearCache } from '../src/main/cache-admin'

describe('Cài đặt kiểu CapCut — mục lục + tìm kiếm', () => {
  it('đủ 5 mục, mỗi mục có khối, id khối không trùng', () => {
    expect(SETTINGS_TABS.map((t) => t.label)).toEqual(['Cài đặt AI', 'Giọng đọc', 'Nguồn media & nhạc', 'Hiệu năng', 'Chung'])
    for (const t of SETTINGS_TABS) expect(blocksOf(t.id).length).toBeGreaterThan(0)
    expect(new Set(SETTINGS_BLOCKS.map((b) => b.id)).size).toBe(SETTINGS_BLOCKS.length)
  })

  it('tìm không dấu, nhiều từ phải khớp hết, rỗng = không lọc', () => {
    expect(searchSettings('')).toBeNull()
    expect(searchSettings('   ')).toBeNull()
    expect([...searchSettings('giong doc')!]).toEqual(expect.arrayContaining(['tts', 'isolate']))
    expect(searchSettings('whisper')).toEqual(new Set(['asr']))
    expect(searchSettings('VBEE')).toEqual(new Set(['tts']))
    expect(searchSettings('bộ nhớ đệm')!.has('cache')).toBe(true)
    expect(searchSettings('chi phí')!.has('director')).toBe(true)
    expect(searchSettings('proxy')!.has('proxy')).toBe(true)
    expect(searchSettings('xyz khong co')!.size).toBe(0)
  })

  it('đánh dấu đúng mục có thay đổi chưa lưu (cả key vừa dán / xoá)', () => {
    const saved = structuredClone(DEFAULT_SETTINGS)
    const draft = structuredClone(DEFAULT_SETTINGS)
    expect(dirtyTabs(saved, draft, {}).size).toBe(0)
    draft.render = { hardware: false }
    draft.providers.tts = { type: 'vbee', voice: 'hn_female_ngochuyen_full_48k-fhg', speed: 1 }
    expect([...dirtyTabs(saved, draft, {})].sort()).toEqual(['performance', 'voice'])
    // key rỗng (chưa gõ gì) không tính; null = xoá key
    expect([...dirtyTabs(saved, saved, { anthropic: '  ', audd: null })]).toEqual(['media'])
    // cổng MCP ghi ngay nên không tính là chưa lưu
    expect(dirtyTabs(saved, { ...saved, control: { enabled: false } }, {}).size).toBe(0)
  })

  it('tự lưu: mặc định 20 giây, kẹp 5–300; cài đặt cũ không có «general» vẫn đọc được', () => {
    expect(autosaveMs(undefined)).toBe(20_000)
    expect(autosaveMs(1)).toBe(5_000)
    expect(autosaveMs(9999)).toBe(300_000)
    const { general: _g, ...old } = { ...DEFAULT_SETTINGS, general: undefined }
    void _g
    expect(AppSettingsSchema.safeParse(old).success).toBe(true)
    expect(AppSettingsSchema.parse({ ...DEFAULT_SETTINGS, general: { autosaveSec: 45 } }).general).toEqual({ autosaveSec: 45 })
    expect(AppSettingsSchema.safeParse({ ...DEFAULT_SETTINGS, general: { autosaveSec: 1 } }).success).toBe(false)
  })
})

describe('Bộ nhớ đệm', () => {
  const dirs: string[] = []
  afterAll(async () => {
    for (const d of dirs) await rm(d, { recursive: true, force: true })
  })

  it('dọn phân tích / ảnh thu nhỏ / file tạm cũ; giữ proxy, hiệu ứng âm, sticker, file tạm mới', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nsv-cache-'))
    dirs.push(root)
    const put = async (rel: string, bytes: number): Promise<string> => {
      const f = join(root, rel)
      await mkdir(join(f, '..'), { recursive: true })
      await writeFile(f, Buffer.alloc(bytes))
      return f
    }
    await put('asr2/a.json', 1000)
    await put('thumbs/x.jpg', 500)
    await put('proxy/p.mp4', 4000)
    await put('audiofx/f.m4a', 300)
    await put('stickers/s.png', 200)
    await put('voice-traits.json', 50)
    const oldTmp = await put('tmp/brain-1/old.jpg', 700)
    await put('tmp/brain-2/new.jpg', 900)
    const old = new Date(Date.now() - 3 * 3600_000)
    await utimes(oldTmp, old, old)

    const u = await cacheUsage(root)
    expect(u.bytes).toBe(1000 + 500 + 4000 + 300 + 200 + 50 + 700 + 900)
    expect(u.clearable).toBe(1000 + 500 + 700 + 900)
    expect(u.files).toBe(8)

    const freed = await clearCache(root)
    expect(freed).toBe(1000 + 500 + 700)
    expect((await readdir(root)).sort()).toEqual(['audiofx', 'proxy', 'stickers', 'tmp', 'voice-traits.json'])
    expect(await readdir(join(root, 'tmp', 'brain-2'))).toEqual(['new.jpg'])
    expect(await readdir(join(root, 'tmp', 'brain-1'))).toEqual([])
    // thư mục cache chưa có → 0, không lỗi
    expect(await clearCache(join(root, 'khong-co'))).toBe(0)
    expect((await cacheUsage(join(root, 'khong-co'))).bytes).toBe(0)
  })
})
