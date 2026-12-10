/** (0.9.4) Video HDR điện thoại (HLG / PQ) → chuyển về SDR BT.709 ở mọi chỗ giải mã hình — FFmpeg thật */
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { canTonemap, hdrKindOf, probeHdr, sdrFilterFor, tonemapFilter } from '../src/main/media/hdr'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'
import { probeMedia } from '../src/main/media/probe'
import { exportProject } from '../src/main/render/exporter'
import { assetFromProbe, createProject } from '@shared/timeline/factory'
import { insertMedia } from '@shared/timeline/ops'
import type { VideoClip } from '@shared/schema/project'

describe('HDR → SDR', () => {
  it('nhận loại HDR theo color_transfer; filter ghi rõ thông số vào', () => {
    expect(hdrKindOf('arib-std-b67')).toBe('hlg')
    expect(hdrKindOf('smpte2084')).toBe('pq')
    expect(hdrKindOf('bt709')).toBeNull()
    expect(hdrKindOf(undefined)).toBeNull()
    const f = tonemapFilter('hlg')
    expect(f).toContain('tin=arib-std-b67')
    expect(f).toContain('npl=203')
    expect(f).toContain('tonemap=tonemap=hable')
    expect(f.endsWith('format=yuv420p')).toBe(true)
    expect(tonemapFilter('pq')).toContain('tin=smpte2084')
  })

  describe('FFmpeg thật', () => {
    let bins: FfmpegBins
    const root = join(tmpdir(), `aies-hdr-${Date.now()}`)
    const hlg = join(root, 'hlg.mp4')
    const sdr = join(root, 'sdr.mp4')
    beforeAll(async () => {
      bins = await resolveFfmpeg()
      await mkdir(root, { recursive: true })
      const src = ['-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=1']
      await runFfmpegCapture(bins, ['-loglevel', 'error', ...src, '-c:v', 'libx265', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p10le', '-color_trc', 'arib-std-b67', '-color_primaries', 'bt2020', '-colorspace', 'bt2020nc', hlg])
      await runFfmpegCapture(bins, ['-loglevel', 'error', ...src, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', sdr])
    })

    it('đọc nhãn HLG, video thường → null; filter chạy được trên FFmpeg đóng gói', async () => {
      expect(await canTonemap(bins)).toBe(true)
      expect(await probeHdr(bins, hlg)).toBe('hlg')
      expect(await probeHdr(bins, sdr)).toBeNull()
      expect(await sdrFilterFor(bins, sdr)).toBeNull()
      const f = await sdrFilterFor(bins, hlg)
      expect(f).toBe(tonemapFilter('hlg'))
      const out = join(root, 'frame.png')
      await runFfmpegCapture(bins, ['-loglevel', 'error', '-i', hlg, '-vf', `scale=80:-2,${f}`, '-frames:v', '1', out])
    })

    it('xuất thật: clip HDR có và không có Ken Burns (zoompan) — chuyển màu chạy TRƯỚC zoompan, không lỗi zscale', async () => {
      const pr = await probeMedia(bins, hlg)
      const p = createProject({ aspectRatio: '9:16' })
      const a = assetFromProbe(pr.path, pr.kind, pr.meta)
      const c1 = insertMedia(p, a, 0) as VideoClip
      c1.kenBurns = { fromScale: 1, toScale: 1.15, fromX: 0.5, fromY: 0.5, toX: 0.4, toY: 0.6 }
      insertMedia(p, a, 1_000_000)
      const out = join(root, 'hdr-export.mp4')
      await exportProject({ project: p, outPath: out, overlays: [], quality: 'draft', hardware: false, resolvePath: (x) => x.path, bins, tmpDir: join(root, 'tmp-export'), chunkSec: 2 })
      const back = await probeMedia(bins, out)
      expect((back.meta.duration ?? 0) / 1e6).toBeGreaterThan(1.5)
    })
  })
})
