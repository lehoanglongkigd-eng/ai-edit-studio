/**
 * (0.9.3) Nhạc nền đã nhập tự lưu vào Kho nhạc của app: chép vào «Nhạc đã nhập», không chép trùng,
 * bỏ qua file đã nằm trong kho và file không phải âm thanh.
 */
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { copyIntoLibrary, IMPORTED_FOLDER, insideDir } from '../src/main/music-lib/my-music'

describe('tự lưu nhạc nền vào kho', () => {
  it('chép một lần, lần sau nhận ra bài đã có; tên trùng mà khác file thì đặt tên mới', async () => {
    const root = mkdtempSync(join(tmpdir(), 'nsv-lib-'))
    const src = mkdtempSync(join(tmpdir(), 'nsv-src-'))
    const a = join(src, 'Nhạc nền vui.mp3')
    writeFileSync(a, Buffer.alloc(1000, 1))
    const r1 = await copyIntoLibrary([a, join(src, 'clip.mp4')], root)
    expect(r1.saved).toHaveLength(1)
    expect(readdirSync(join(root, IMPORTED_FOLDER))).toEqual(['Nhạc nền vui.mp3'])
    // lần 2: cùng tên + cùng dung lượng → không chép lại
    const r2 = await copyIntoLibrary([a], root)
    expect(r2.saved).toEqual([])
    expect(r2.known).toEqual([r1.saved[0]])
    // cùng tên nhưng là bài khác (khác dung lượng) → tên mới
    const other = mkdtempSync(join(tmpdir(), 'nsv-src2-'))
    const b = join(other, 'Nhạc nền vui.mp3')
    writeFileSync(b, Buffer.alloc(2000, 2))
    const r3 = await copyIntoLibrary([b], root)
    expect(r3.saved[0]).toMatch(/Nhạc nền vui \(2\)\.mp3$/)
    // file đã nằm trong kho → bỏ qua
    const r4 = await copyIntoLibrary([r1.saved[0]], root)
    expect(r4).toEqual({ saved: [], known: [r1.saved[0]] })
  })

  it('insideDir chỉ đúng với file nằm trong thư mục', () => {
    expect(insideDir('/a/b/c.mp3', '/a/b')).toBe(true)
    expect(insideDir('/a/bc/c.mp3', '/a/b')).toBe(false)
    expect(insideDir('/a/b', '/a/b')).toBe(false)
  })
})
