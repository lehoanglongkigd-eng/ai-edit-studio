/**
 * (0.9.9) Xuất video: tăng tốc phần cứng lỗi → hạ từng bậc. Giải mã GPU lỗi thì chỉ chuyển giải mã sang CPU, VẪN giữ bộ mã hoá
 * GPU; mã hoá GPU cũng lỗi mới chuyển sang phần mềm. Máy Windows + NVIDIA: D3D11VA giải mã HEVC lỗi «Unable to lock D3D11VA
 * surface» khi nhiều khúc chạy song song, trước đây kéo theo bỏ luôn NVENC → bị đẩy sang mã hoá phần mềm oan.
 * Giả lập không cần GPU: -hwaccel tên lạ (ffmpeg báo «Unrecognized hwaccel») + bộ mã hoá chắc chắn không có trên hệ điều hành đang chạy.
 */
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { HwInfo } from '@shared/ipc'
import { assetFromProbe, createProject } from '@shared/timeline/factory'
import { insertMedia } from '@shared/timeline/ops'
import { resolveFfmpeg, runFfmpeg, type FfmpegBins } from '../src/main/media/ffmpeg'
import { probeMedia } from '../src/main/media/probe'
import { exportProject } from '../src/main/render/exporter'
import { makeTestMedia } from './helpers/media'

// chạy thật như cũ, chỉ ghi lại tham số từng lần gọi ffmpeg
vi.mock('../src/main/media/ffmpeg', async (importOriginal) => {
  const m = await importOriginal<typeof import('../src/main/media/ffmpeg')>()
  return { ...m, runFfmpeg: vi.fn(m.runFfmpeg) }
})

// Mac không có NVENC; Windows không có VideoToolbox
const NO_ENCODER = process.platform === 'darwin' ? 'h264_nvenc' : 'h264_videotoolbox'
const NO_HWACCEL = 'khong-co-hwaccel'

let bins: FfmpegBins
let media: Record<string, string>
const root = join(tmpdir(), `aies-hwfallback-${Date.now()}`)

beforeAll(async () => {
  bins = await resolveFfmpeg()
  media = await makeTestMedia(bins, join(root, 'media'))
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

/** các lần dựng khúc hình: giải mã bằng -hwaccel nào, mã hoá bằng gì */
function chunkRuns(): { decode: string | null; encoder: string }[] {
  return vi
    .mocked(runFfmpeg)
    .mock.calls.map((c) => c[1])
    .filter((a) => a.includes('-frames:v'))
    .map((a) => ({ decode: a.includes('-hwaccel') ? a[a.indexOf('-hwaccel') + 1] : null, encoder: a[a.indexOf('-c:v') + 1] }))
}

async function exportWith(hw: HwInfo, name: string): Promise<{ notices: string[]; runs: { decode: string | null; encoder: string }[] }> {
  const p = createProject({ aspectRatio: '16:9', name })
  p.settings.width = 320
  p.settings.height = 180
  const pr = await probeMedia(bins, media.video)
  // giải mã GPU chỉ dùng cho HEVC/ProRes → gắn nhãn HEVC để khúc hình có -hwaccel
  insertMedia(p, assetFromProbe(pr.path, pr.kind, { ...pr.meta, codec: 'hevc' }), 0)
  const notices: string[] = []
  vi.mocked(runFfmpeg).mockClear()
  const out = join(root, 'out', `${name}.mp4`)
  await exportProject({
    project: p,
    outPath: out,
    overlays: [],
    quality: 'draft',
    hardware: true,
    hw,
    resolvePath: (a) => a.path,
    bins,
    tmpDir: join(root, `tmp-${name}`),
    chunkSec: 1,
    parallel: 4,
    onNotice: (m) => notices.push(m),
  })
  const res = await probeMedia(bins, out)
  expect(res.kind).toBe('video')
  expect(res.meta.duration! / 1e6).toBeGreaterThan(3.5)
  return { notices, runs: chunkRuns() }
}

describe('Xuất: tăng tốc phần cứng lỗi → hạ từng bậc', () => {
  it('giải mã GPU lỗi → giải mã CPU nhưng vẫn giữ bộ mã hoá GPU; mã hoá GPU cũng lỗi mới sang phần mềm', async () => {
    const { notices, runs } = await exportWith({ encoder: NO_ENCODER, encoderLabel: 'GPU thử', decode: NO_HWACCEL, tried: [] }, 'ca-hai-loi')
    // bậc 1: giải mã GPU + mã hoá GPU
    expect(runs.some((r) => r.decode === NO_HWACCEL && r.encoder === NO_ENCODER)).toBe(true)
    // bậc 2: bỏ giải mã GPU, VẪN giữ bộ mã hoá GPU
    expect(runs.some((r) => r.decode === null && r.encoder === NO_ENCODER)).toBe(true)
    // không bao giờ bỏ bộ mã hoá GPU khi giải mã GPU còn đang dùng
    expect(runs.some((r) => r.decode !== null && r.encoder === 'libx264')).toBe(false)
    // bậc 3: giải mã CPU + mã hoá phần mềm
    expect(runs.some((r) => r.decode === null && r.encoder === 'libx264')).toBe(true)
    // mỗi thông báo đúng một lần, đúng thứ tự
    expect(notices).toHaveLength(2)
    expect(notices[0]).toBe('Giải mã video bằng GPU bị lỗi trên máy này → giải mã bằng CPU, vẫn mã hoá bằng GPU thử.')
    expect(notices[1]).toMatch(/mã hoá phần mềm/)
  })

  it('chỉ giải mã GPU lỗi (máy không có bộ mã hoá GPU) → giải mã CPU, không báo chuyển sang mã hoá phần mềm', async () => {
    const { notices, runs } = await exportWith({ encoder: null, encoderLabel: null, decode: NO_HWACCEL, tried: [] }, 'chi-giai-ma-loi')
    expect(runs.some((r) => r.decode === NO_HWACCEL)).toBe(true)
    expect(runs.every((r) => r.encoder === 'libx264')).toBe(true)
    expect(runs.at(-1)).toEqual({ decode: null, encoder: 'libx264' })
    expect(notices).toEqual(['Giải mã video bằng GPU bị lỗi trên máy này → giải mã bằng CPU.'])
  })
})
