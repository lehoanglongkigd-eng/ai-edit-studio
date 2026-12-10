/**
 * Khung hình cho AI thị giác: app xem 3 clip song song — tên file tạm phải riêng cho mỗi lần gọi
 * (trước 0.9 chỉ dùng mili-giây → 2 clip trùng tên, clip này xoá khung của clip kia → «ENOENT»).
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { visionFrameFile, visionFrames } from '../src/main/media/analyze'

const HAS_FF = spawnSync('ffmpeg', ['-version']).status === 0
const root = mkdtempSync(join(tmpdir(), 'nsv-vframes-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('visionFrameFile', () => {
  it('cùng mili-giây, cùng số thứ tự → vẫn khác tên', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_796_000_000_000)
    try {
      const names = new Set(Array.from({ length: 50 }, () => visionFrameFile('/tmp/x', 0)))
      expect(names.size).toBe(50)
    } finally {
      now.mockRestore()
    }
  })
})

describe.skipIf(!HAS_FF)('visionFrames', () => {
  it('3 clip cùng lúc, cùng mili-giây → không clip nào mất khung', async () => {
    const files = [0, 1, 2].map((i) => {
      const f = join(root, `clip${i}.mp4`)
      spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=320x240:rate=10:duration=2`, '-pix_fmt', 'yuv420p', f])
      return f
    })
    const tmp = join(root, 'tmp')
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_796_000_000_000)
    try {
      const out = await Promise.all(files.map((f) => visionFrames({ ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', major: 7, version: '7', probeVersion: '7' }, f, 'video', 2_000_000, tmp)))
      expect(out.map((x) => x.length)).toEqual([3, 3, 3])
      expect(out.flat().every((b) => b.length > 100)).toBe(true)
    } finally {
      now.mockRestore()
    }
    expect(readdirSync(tmp)).toEqual([]) // dọn sạch file tạm
  })
})
