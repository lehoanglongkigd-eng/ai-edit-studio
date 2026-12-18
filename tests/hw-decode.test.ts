/**
 * (0.9.9) Chọn cách giải mã phần cứng khi xuất: Windows + NVIDIA → NVDEC (-hwaccel cuda) thay cho D3D11VA
 * (D3D11VA lỗi «Unable to lock D3D11VA surface» khi nhiều khúc xuất song song cùng giải mã HEVC 4K).
 */
import { describe, expect, it } from 'vitest'
import { resolveFfmpeg } from '../src/main/media/ffmpeg'
import { detectHw, hwDecodeFor } from '../src/main/render/hw'

describe('giải mã phần cứng khi xuất', () => {
  it('macOS VideoToolbox; Windows có NVENC + CUDA → cuda, còn lại D3D11VA; Linux không dùng', () => {
    expect(hwDecodeFor('darwin', 'h264_videotoolbox', false)).toBe('videotoolbox')
    expect(hwDecodeFor('darwin', null, false)).toBe('videotoolbox')
    expect(hwDecodeFor('win32', 'h264_nvenc', true)).toBe('cuda')
    // có NVENC nhưng không tạo được thiết bị CUDA → giữ D3D11VA như cũ
    expect(hwDecodeFor('win32', 'h264_nvenc', false)).toBe('d3d11va')
    expect(hwDecodeFor('win32', 'h264_qsv', true)).toBe('d3d11va')
    expect(hwDecodeFor('win32', 'h264_amf', false)).toBe('d3d11va')
    expect(hwDecodeFor('win32', null, false)).toBe('d3d11va')
    expect(hwDecodeFor('linux', 'h264_nvenc', true)).toBeNull()
  })

  // máy Windows thật: dò ra NVENC thì phải giải mã bằng CUDA (driver NVIDIA có NVENC là có CUDA)
  it.runIf(process.platform === 'win32')('Windows dò thật: có NVENC → giải mã CUDA, không có → D3D11VA', async () => {
    const hw = await detectHw(await resolveFfmpeg())
    expect(hw.decode).toBe(hw.encoder === 'h264_nvenc' ? 'cuda' : 'd3d11va')
  })
})
