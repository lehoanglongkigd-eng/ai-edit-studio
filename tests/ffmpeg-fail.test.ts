/**
 * ffmpeg thoát lỗi mà không in lý do (lần chạy thật 0.9.0: «FFmpeg lỗi (mã 222):» trống trơn) → thông báo có lý do dễ hiểu
 * và lệnh lỗi được ghi lại (móc ghi log đặt từ main).
 */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { ffmpegExitHint, runFfmpeg, runFfmpegCapture, setFfmpegFailHook, type FfmpegBins } from '../src/main/media/ffmpeg'

const dir = mkdtempSync(join(tmpdir(), 'nsv-ff-'))
const fake = (name: string, body: string): FfmpegBins => {
  const p = join(dir, name)
  writeFileSync(p, `#!/bin/sh\n${body}\n`)
  chmodSync(p, 0o755)
  return { ffmpeg: p, ffprobe: p, major: 6, version: '6.1', probeVersion: '6.1' }
}

afterEach(() => setFfmpegFailHook(null))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe.skipIf(process.platform === 'win32')('ffmpeg lỗi không ghi lý do', () => {
  it('mã 222 (ERANGE) không stderr → báo lý do + gợi ý mã hoá phần mềm; móc log nhận đủ lệnh', async () => {
    const seen: { args: string[]; code: number | null }[] = []
    setFfmpegFailHook(({ args, code }) => seen.push({ args, code }))
    const err = await runFfmpeg(fake('ff222', 'exit 222'), ['-i', 'a b.mov', 'out.mp4']).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toMatch(/^FFmpeg lỗi \(mã 222\): .*VideoToolbox.*phần mềm/)
    expect(seen).toHaveLength(1)
    expect(seen[0].code).toBe(222)
    expect(seen[0].args).toContain('a b.mov')
  })

  it('có stderr thì giữ nguyên dòng lỗi của ffmpeg', async () => {
    const err = await runFfmpegCapture(fake('ffmsg', 'echo "Invalid data found when processing input" 1>&2; exit 1'), ['-i', 'x']).catch((e: Error) => e)
    expect((err as Error).message).toBe('FFmpeg lỗi (mã 1): Invalid data found when processing input')
  })

  it('gợi ý theo mã thoát', () => {
    expect(ffmpegExitHint(222)).toMatch(/ERANGE/)
    expect(ffmpegExitHint(256 - 28)).toMatch(/ổ đĩa đầy/)
    expect(ffmpegExitHint(null)).toMatch(/dừng giữa chừng/)
    expect(ffmpegExitHint(1)).toBe('ffmpeg không ghi lý do')
  })
})
