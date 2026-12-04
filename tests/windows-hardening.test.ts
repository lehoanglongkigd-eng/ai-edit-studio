/**
 * Chống văng / lỗi trên Windows: hàng chờ giới hạn ffmpeg (thumbnail, sóng âm), chia lượt whisper dưới giới hạn dòng lệnh,
 * đổi tên file có thử lại khi bị khoá tạm.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { limiter } from '../src/main/media/probe'
import { argGroups } from '../src/main/ai/providers/speech'
import { renameRetry } from '../src/main/fs-retry'

describe('chống văng trên Windows', () => {
  it('hàng chờ: không bao giờ quá n việc cùng lúc, chạy đủ mọi việc, lỗi một việc không chặn việc sau', async () => {
    const run = limiter(3)
    let active = 0
    let peak = 0
    const done: number[] = []
    const jobs = Array.from({ length: 40 }, (_, i) =>
      run(async () => {
        active++
        peak = Math.max(peak, active)
        await new Promise((r) => setTimeout(r, (i * 7) % 5))
        active--
        if (i === 5) throw new Error('hỏng')
        done.push(i)
        return i
      }),
    )
    const res = await Promise.allSettled(jobs)
    expect(peak).toBe(3)
    expect(done).toHaveLength(39)
    expect(res[5].status).toBe('rejected')
    // việc đến sau vẫn chạy được ngay khi rảnh
    expect(await run(async () => 'ok')).toBe('ok')
  })

  it('whisper: chia nhóm file để dòng lệnh dưới giới hạn, giữ thứ tự, không mất file', () => {
    const files = Array.from({ length: 700 }, (_, i) => `C:\\Users\\NSV32\\AppData\\Roaming\\AI Edit Studio\\cache\\tmp\\asr2-abc123\\a-${String(i).padStart(3, '0')}.wav`)
    const groups = argGroups(files, 20_000)
    expect(groups.length).toBeGreaterThan(1)
    expect(groups.flat()).toEqual(files)
    for (const g of groups) expect(g.reduce((n, f) => n + f.length + 4, 0)).toBeLessThanOrEqual(20_000)
    expect(argGroups(['a.wav'], 20_000)).toEqual([['a.wav']])
    expect(argGroups([], 20_000)).toEqual([])
  })

  it('đổi tên có thử lại: chạy như rename thường; lỗi thật (không tồn tại) báo ngay', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nsv-rn-'))
    try {
      await writeFile(join(dir, 'a.tmp'), 'x')
      await renameRetry(join(dir, 'a.tmp'), join(dir, 'a.json'))
      expect(await readFile(join(dir, 'a.json'), 'utf8')).toBe('x')
      const t0 = Date.now()
      await expect(renameRetry(join(dir, 'khong-co.tmp'), join(dir, 'b.json'))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(Date.now() - t0).toBeLessThan(200)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
