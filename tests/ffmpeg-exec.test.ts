import { chmodSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ensureExecutable } from '../src/main/media/ffmpeg'

// 0.9.1 bản Apple Silicon: ffprobe đóng gói chỉ có quyền 644 → app báo «Không tìm thấy FFmpeg»
describe.skipIf(process.platform === 'win32')('ensureExecutable', () => {
  it('thêm quyền chạy cho binary thiếu quyền, rồi không làm gì nữa', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nsv-exec-'))
    const f = join(dir, 'ffprobe')
    writeFileSync(f, '#!/bin/sh\necho ok\n')
    chmodSync(f, 0o644)
    expect(ensureExecutable(f)).toBe(true)
    expect(statSync(f).mode & 0o777).toBe(0o755)
    expect(ensureExecutable(f)).toBe(false)
  })
  it('file không tồn tại → bỏ qua', () => {
    expect(ensureExecutable(join(tmpdir(), 'khong-co-file-nay-nsv'))).toBe(false)
  })
})
