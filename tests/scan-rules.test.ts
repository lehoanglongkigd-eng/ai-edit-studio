import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { scanMediaFolderDetailed } from '../src/main/media/probe'

const TEASER = '/Users/mac/Công việc/Magic branding/Teaser live 27-11'

describe('luật quét media', () => {
  let root = ''
  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true })
  })

  it('bỏ thư mục Premiere, ảnh chụp khung hình, bản dựng cũ, file trùng', async () => {
    root = await mkdtemp(join(tmpdir(), 'nsv-scan-'))
    const w = (p: string, data = 'x'): Promise<void> => writeFile(join(root, p), data)
    await mkdir(join(root, 'Gốc/AutoEdit/review'), { recursive: true })
    await mkdir(join(root, 'Gốc/AutoEdit/Adobe Premiere Pro Auto-Save'), { recursive: true })
    await mkdir(join(root, 'Media Cache Files'), { recursive: true })
    await mkdir(join(root, 'old-edit/voice'), { recursive: true })
    await mkdir(join(root, 'B-roll'), { recursive: true })
    await w('Gốc/C5008.MP4')
    await w('Gốc/AutoEdit/Magic.prproj')
    await w('Gốc/AutoEdit/still.png')
    await w('Gốc/AutoEdit/review/f_001.0.png')
    await w('Gốc/AutoEdit/Adobe Premiere Pro Auto-Save/a.prproj')
    await w('Media Cache Files/x.mp4')
    await w('old-edit/project.json', '{}')
    await w('old-edit/project.ai-original.json', '{}')
    await w('old-edit/voice/a.m4a')
    await w('B-roll/A-100_can.mp4', 'abc')
    await w('A-100_can.mp4', 'abc')
    await w('frame_17s.png')
    await w('A-105.jpg')
    const r = await scanMediaFolderDetailed(root)
    // Windows trả đường dẫn bằng «\» → đổi về «/» để so
    const rel = (p: string): string => p.slice(root.length + 1).replace(/\\/g, '/')
    const names = r.files.map(rel)
    expect(names).toEqual(['A-100_can.mp4', 'A-105.jpg', 'Gốc/C5008.MP4'])
    const reasons = r.ignored.map((i) => rel(i.path))
    expect(reasons).toEqual(expect.arrayContaining(['Gốc/AutoEdit/review', 'Gốc/AutoEdit/still.png', 'Media Cache Files', 'old-edit', 'frame_17s.png', 'B-roll/A-100_can.mp4']))
  })

  it.skipIf(!existsSync(TEASER))('thư mục teaser 27.11 thật: không lấy gì trong Gốc/AutoEdit', async () => {
    const r = await scanMediaFolderDetailed(TEASER)
    expect(r.files.some((f) => f.includes('/AutoEdit/'))).toBe(false)
    expect(r.files.filter((f) => /\/Gốc\/C50\d\d\.MP4$/.test(f.normalize('NFC'))).length).toBe(26)
    expect(r.files.some((f) => f.endsWith('A-105.jpg'))).toBe(true)
  })
})
