// 0.9 — trang chủ 2 lối vào + hộp «Dựng video AI» có tab: store aiTab / openAi / openSample, nhớ tab, chuyển khoá cũ; đường dẫn rút gọn ở mục Gần đây
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shortProjectPath } from '@shared/paths'

function fakeStorage(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init))
  return {
    get length() {
      return m.size
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  }
}

async function loadStore(init?: Record<string, string>) {
  vi.resetModules()
  const ls = fakeStorage(init)
  vi.stubGlobal('localStorage', ls)
  const mod = await import('../src/renderer/src/store/editor')
  return { ...mod, ls }
}

describe('hộp «Dựng video AI» — tab', () => {
  beforeEach(() => vi.unstubAllGlobals())
  afterEach(() => vi.unstubAllGlobals())

  it('lần đầu mở → tab Mẫu nhanh', async () => {
    const { editor } = await loadStore()
    expect(editor().aiTab).toBe('quick')
    editor().openAi()
    expect(editor().dialog).toBe('ai')
    expect(editor().aiTab).toBe('quick')
  })

  it('người dùng cũ (0.8) đang ở chế độ thư mục dự án → tab «Từ thư mục dự án»', async () => {
    expect((await loadStore({ 'nsv.autoedit.mode': 'project' })).editor().aiTab).toBe('folder')
    expect((await loadStore({ 'nsv.autoedit.mode': 'montage' })).editor().aiTab).toBe('folder')
    expect((await loadStore({ 'nsv.autoedit.mode': 'quick' })).editor().aiTab).toBe('quick')
  })

  it('openAi(tab) mở đúng tab và nhớ cho lần sau (trừ tab Viết kịch bản)', async () => {
    const { editor, ls } = await loadStore()
    editor().openAi('folder')
    expect(editor().dialog).toBe('ai')
    expect(ls.getItem('nsv.ai.tab')).toBe('folder')
    editor().openAi('write')
    expect(editor().aiTab).toBe('write')
    expect(ls.getItem('nsv.ai.tab')).toBe('folder')
    editor().set('dialog', null)
    // mở lại không chỉ định tab (nút trên thanh trên) → về tab dựng gần nhất, không kẹt ở «Viết kịch bản»
    editor().openAi()
    expect(editor().aiTab).toBe('folder')
  })

  it('tab đã nhớ thắng khoá cũ', async () => {
    const { editor } = await loadStore({ 'nsv.ai.tab': 'sample', 'nsv.autoedit.mode': 'project' })
    expect(editor().aiTab).toBe('sample')
  })

  it('openSample (thả clip mẫu ở bảng bên trái) → tab Edit theo mẫu, giữ clip thả sẵn', async () => {
    const { editor, ls } = await loadStore()
    editor().openSample(['/a/mau.mp4'])
    expect(editor().dialog).toBe('ai')
    expect(editor().aiTab).toBe('sample')
    expect(editor().sampleFiles).toEqual(['/a/mau.mp4'])
    expect(ls.getItem('nsv.ai.tab')).toBe('sample')
  })

  it('không có localStorage (chặn bộ nhớ) vẫn chạy', async () => {
    vi.resetModules()
    vi.stubGlobal('localStorage', undefined)
    const { editor } = await import('../src/renderer/src/store/editor')
    expect(editor().aiTab).toBe('quick')
    editor().openAi('folder')
    expect(editor().aiTab).toBe('folder')
  })
})

describe('mục Gần đây — đường dẫn rút gọn', () => {
  it('bỏ project.json, giữ 2 thư mục cuối', () => {
    expect(shortProjectPath('/Users/mac/Documents/AI Edit Studio/Thời sự-202612091146/Thời sự_v1/project.json')).toBe('…/Thời sự-202612091146/Thời sự_v1')
    expect(shortProjectPath('/Users/mac/Documents/AI Edit Studio/video gôac-202612091149/project.json')).toBe('…/AI Edit Studio/video gôac-202612091149')
  })
  it('đường dẫn Windows', () => {
    expect(shortProjectPath('C:\\Users\\An\\Videos\\Dự án\\project.json')).toBe('…/Videos/Dự án')
  })
  it('đường dẫn ngắn giữ nguyên', () => {
    expect(shortProjectPath('/proj/project.json')).toBe('proj')
  })
})
