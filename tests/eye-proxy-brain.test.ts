/**
 * Mắt Thần (vai media, đặt chữ tránh mặt), đọc kịch bản (chỉ lời thoại là lời nói), proxy xem trước,
 * tăng tốc phần cứng khi xuất, Bộ não Kiểu Edit (.aibrain).
 */
import { describe, expect, it } from 'vitest'
import { eyeTimes, faceOnCanvas, notBroll, pickTextY, summarizeEye, textBlockHeight, type EyeFrame } from '@shared/eye'
import { needsProxy, proxySize } from '@shared/proxy'
import type { AssetEye, Project } from '@shared/schema/project'
import { brainFile, parseBrainFile } from '@shared/styles/brain'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { learnStyle } from '@shared/styles/learn'
import { EditingStyleSchema } from '@shared/schema/style'
import { sec } from '@shared/time'
import { assetFromProbe, createImageClip, createProject, createVideoClip } from '@shared/timeline/factory'
import { ensureTrack } from '@shared/timeline/ops'
import { buildQuery, indexAsset, rankAssets } from '../src/main/ai/matcher'
import { parseScript, splitStageDirections, tablesToScripts } from '../src/main/ai/script'
import { proxyArgs } from '../src/main/media/proxy'
import { encoderArgs, softwareArgs } from '../src/main/render/hw'
import { buildVideoJob, planWindows } from '../src/main/render/graph'

const frame = (o: Partial<EyeFrame> = {}): EyeFrame => ({ faces: [], humans: [], text: [], labels: [], salient: [], ...o })
const FACE = [0.4, 0.3, 0.2, 0.11, 0.95]

describe('Mắt Thần — phân vai media', () => {
  it('video có mặt người + tiếng nói → người nói (không dùng làm B-roll)', () => {
    const e = summarizeEye({ kind: 'video', native: { ok: true, frames: [frame({ faces: [FACE] }), frame({ faces: [FACE] }), frame({ faces: [FACE] })] }, durationSec: 20, hasAudio: true, speechRatio: 0.7, cuts: [] })
    expect(e.role).toBe('talking')
    expect(e.faceBox).toEqual([0.4, 0.3, 0.2, 0.11])
    expect(notBroll(e)).toBe(true)
  })

  it('video nhiều điểm cắt (≥ 6/phút) → video đã dựng', () => {
    const e = summarizeEye({ kind: 'video', native: { ok: true, frames: [frame(), frame(), frame()] }, durationSec: 30, hasAudio: true, speechRatio: 0.6, cuts: [2, 4, 6, 9, 12, 15, 20] })
    expect(e.role).toBe('edited')
    expect(notBroll(e)).toBe(true)
  })

  it('không có công cụ hình (Windows) mà tiếng nói nhiều → vẫn nhận là người nói', () => {
    expect(summarizeEye({ kind: 'video', native: null, durationSec: 15, hasAudio: true, speechRatio: 0.55 }).role).toBe('talking')
  })

  it('ảnh người mẫu → có người; ảnh nồi cơm → sản phẩm; ảnh nhiều chữ → ảnh chữ/đồ hoạ', () => {
    expect(summarizeEye({ kind: 'image', native: { ok: true, frames: [frame({ faces: [FACE], labels: [['people', 0.8]] })] } }).role).toBe('person')
    const product = summarizeEye({ kind: 'image', native: { ok: true, frames: [frame({ labels: [['cookware', 0.7], ['kitchen', 0.4]] })] } })
    expect(product.role).toBe('product')
    expect(notBroll(product)).toBe(false)
    const lines = Array.from({ length: 9 }, (_, i) => ({ s: `Dòng chữ số ${i}`, box: [0, 0, 1, 0.05], conf: 0.9 }))
    expect(summarizeEye({ kind: 'image', native: { ok: true, frames: [frame({ text: lines })] } }).role).toBe('graphic')
  })

  it('bỏ mặt li ti (poster phía xa) và chữ độ tin thấp', () => {
    const e = summarizeEye({
      kind: 'image',
      native: { ok: true, frames: [frame({ faces: [[0.1, 0.1, 0.02, 0.02, 0.9]], text: [{ s: 'MC-570', box: [0, 0, 0.2, 0.05], conf: 0.9 }, { s: 'nhoe', box: [0, 0, 0.1, 0.05], conf: 0.2 }] })] },
    })
    expect(e.face).toBe(0)
    expect(e.text).toEqual(['MC-570'])
  })

  it('eyeTimes: 3–8 khung, rải đều trong video', () => {
    expect(eyeTimes(4)).toHaveLength(3)
    expect(eyeTimes(600)).toHaveLength(8)
    const t = eyeTimes(20)
    expect(t[0]).toBeGreaterThan(0)
    expect(t[t.length - 1]).toBeLessThan(20)
  })
})

describe('Mắt Thần — đặt chữ không che mặt', () => {
  it('khung dọc 4K đặt kín khung 9:16 → toạ độ mặt giữ nguyên', () => {
    const f = faceOnCanvas([0.4, 0.3, 0.2, 0.1], 2160, 3840, 1080, 1920, 'fill', { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 })
    expect(f!.y).toBeCloseTo(0.3, 3)
    expect(f!.h).toBeCloseTo(0.1, 3)
  })

  it('không có gì cần tránh → giữ vị trí mong muốn', () => {
    expect(pickTextY(0.3, 0.08, [])).toBeCloseTo(0.3, 2)
  })

  it('mặt ở 0,25–0,45 → đẩy tiêu đề ra khỏi vùng mặt, gần chỗ mong muốn nhất', () => {
    const h = 0.08
    const y = pickTextY(0.3, h, [{ y0: 0.25, y1: 0.45 }])
    const top = y - h / 2
    const bottom = y + h / 2
    expect(bottom <= 0.25 || top >= 0.45).toBe(true)
  })

  it('tránh cả mặt lẫn phụ đề', () => {
    const h = 0.1
    const avoid = [
      { y0: 0.2, y1: 0.5 },
      { y0: 0.65, y1: 0.75 },
    ]
    const y = pickTextY(0.3, h, avoid)
    for (const r of avoid) expect(Math.min(y + h / 2, r.y1) - Math.max(y - h / 2, r.y0)).toBeLessThanOrEqual(0)
  })

  it('khối chữ dài nhiều dòng cao hơn chữ ngắn', () => {
    expect(textBlockHeight('A-100: 900K', 72, 1.2, 0.9, '9:16')).toBeLessThan(textBlockHeight('VOUCHER ĐỘC QUYỀN TRÊN LIVE MUA NGAY HÔM NAY GIÁ SIÊU HỜI', 72, 1.2, 0.9, '9:16'))
  })
})

describe('Mắt Thần — chọn hình minh hoạ', () => {
  const eye = (role: AssetEye['role'], text: string[] = []): AssetEye => ({ v: 1, role, face: 0, people: 0, text, labels: [], native: true })
  const img = (name: string, e?: AssetEye) => {
    const a = assetFromProbe(`/m/${name}`, 'image', { width: 1080, height: 1080, hasAudio: false, hasVideo: true })
    if (e) a.eye = e
    return a
  }
  const vid = (name: string, e: AssetEye) => {
    const a = assetFromProbe(`/m/${name}`, 'video', { width: 1080, height: 1920, duration: sec(10), hasAudio: true, hasVideo: true })
    a.eye = e
    return a
  }
  const opts = { kinds: ['image', 'video'] as ('image' | 'video')[], usage: new Map<string, number>(), avoidReuse: false, preferVideo: false }

  it('không lấy clip người đang nói / video đã dựng làm B-roll', () => {
    const idx = [vid('noi-chien-host.mp4', eye('talking')), vid('noi-chien-teaser.mp4', eye('edited')), img('noi-chien.jpg', eye('product'))]
    const r = rankAssets(buildQuery('nồi chiên'), idx.map(indexAsset), opts)
    expect(r.map((c) => c.asset.name)).toEqual(['noi-chien.jpg'])
  })

  it('ảnh tên chung chung nhưng Mắt Thần đọc thấy mã trên hình → khớp đúng sản phẩm', () => {
    const idx = [img('IMG_0001.jpg', eye('product', ['MAGIC A-091', 'Nồi lẩu hấp'])), img('IMG_0002.jpg', eye('product', ['MAGIC A-105']))]
    const r = rankAssets(buildQuery('Nồi lẩu A-091 chỉ 700K'), idx.map(indexAsset), opts)
    expect(r[0].asset.name).toBe('IMG_0001.jpg')
    expect(r[0].reason).toContain('Mắt Thần')
    expect(r.find((c) => c.asset.name === 'IMG_0002.jpg')).toBeUndefined()
  })
})

describe('Kịch bản — chỉ lời thoại là lời nói', () => {
  it('tách chỉ dẫn diễn xuất & nhãn người nói, giữ ngoặc có số', () => {
    expect(splitStageDirections('(cười, chỉ vào nồi) Host: Nồi này (8 lít) chỉ 700K')).toEqual({ spoken: 'Nồi này (8 lít) chỉ 700K', acting: ['cười, chỉ vào nồi'] })
  })

  it('dòng "Hình ảnh:", "Diễn xuất:" là gợi ý chèn cảnh — không thành lời đọc/phụ đề', () => {
    const scenes = parseScript('# HOOK\nHình ảnh: cận mặt người mẫu cầm nồi\nDiễn xuất: hào hứng\nBlack Friday đã tới rồi!')
    expect(scenes).toHaveLength(1)
    expect(scenes[0].narration).toBe('Black Friday đã tới rồi!')
    expect(scenes[0].narration).not.toMatch(/Hình ảnh|Diễn xuất|cận mặt/)
  })

  it('bảng có cột Hook/Hình ảnh/Diễn xuất: mỗi hàng một phân cảnh, lời thoại riêng, phần còn lại làm gợi ý hình', () => {
    const html =
      '<table><tr><td>Phân cảnh</td><td>Lời thoại</td><td>Hình ảnh</td><td>Diễn xuất</td></tr>' +
      '<tr><td>HOOK</td><td>(hô to) Sale lớn nhất năm!</td><td>Cận mặt host</td><td>Vỗ tay</td></tr>' +
      '<tr><td>Thân</td><td>Nồi cơm AC-261 chỉ 1 triệu 9</td><td>Cảnh nồi cơm</td><td></td></tr></table>'
    const [sc] = tablesToScripts(html)
    expect(sc.scenes).toBe(2)
    expect(sc.columns?.narration).toBe('Lời thoại')
    const scenes = parseScript(sc.text)
    expect(scenes.map((s) => s.narration)).toEqual(['Sale lớn nhất năm!', 'Nồi cơm AC-261 chỉ 1 triệu 9'])
    expect(scenes[0].title).toMatch(/HOOK/)
    expect(sc.text).toMatch(/GỢI Ý HÌNH: [^\]]*Cận mặt host/)
    expect(sc.text).toMatch(/hô to|Vỗ tay/)
  })
})

describe('Proxy xem trước', () => {
  it('chỉ tạo proxy cho video nặng', () => {
    expect(needsProxy('video', { width: 3840, height: 2160, codec: 'h264' })).toBe(true)
    expect(needsProxy('video', { width: 1080, height: 1920, codec: 'hevc' })).toBe(true)
    expect(needsProxy('video', { width: 1080, height: 1920, codec: 'h264', sizeBytes: 20e6, duration: sec(20) })).toBe(false)
    expect(needsProxy('video', { width: 1920, height: 1080, codec: 'h264', sizeBytes: 300e6, duration: sec(20) })).toBe(true)
    expect(needsProxy('image', { width: 6000, height: 4000 })).toBe(false)
  })

  it('cạnh ngắn 540, giữ tỉ lệ & số chẵn; nguồn nhỏ giữ nguyên', () => {
    expect(proxySize(2160, 3840)).toEqual({ width: 540, height: 960 })
    expect(proxySize(3840, 2160)).toEqual({ width: 960, height: 540 })
    expect(proxySize(480, 270)).toEqual({ width: 480, height: 270 })
  })

  it('proxy giữ thời gian gốc, khung khoá dày để tua mượt, có tiếng', () => {
    const a = proxyArgs('/v/a.mp4', '/c/p.mp4', 2160, 3840)
    expect(a.join(' ')).toContain('scale=540:960')
    expect(a.join(' ')).toContain('-fps_mode passthrough')
    expect(a.join(' ')).toContain('-g 12')
    expect(a).toContain('0:a:0?')
  })
})

describe('Xuất video — tăng tốc phần cứng', () => {
  it('bitrate GPU theo độ phân giải; có phương án phần mềm', () => {
    const at = (args: string[]): string => args[args.indexOf('-b:v') + 1]
    expect(at(encoderArgs('h264_videotoolbox', 'standard', 1080, 1920))).toBe('12M')
    expect(at(encoderArgs('h264_videotoolbox', 'standard', 2160, 3840))).toBe('48M')
    expect(encoderArgs('h264_nvenc', 'high', 1920, 1080)).toContain('-cq')
    expect(softwareArgs('draft')).toEqual(['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28'])
  })

  it('ảnh tĩnh giải mã một lần rồi lặp khung trong filter; chỉ HEVC giải mã bằng GPU (H.264 / chưa rõ codec → CPU)', () => {
    const p: Project = createProject({ name: 't', aspectRatio: '9:16' })
    const track = ensureTrack(p, 'video', 'main')
    const img = assetFromProbe('/m/a.jpg', 'image', { width: 1080, height: 1080, hasAudio: false, hasVideo: true })
    const v = assetFromProbe('/m/b.mp4', 'video', { width: 2160, height: 3840, duration: sec(10), hasAudio: true, hasVideo: true, codec: 'hevc' })
    const h = assetFromProbe('/m/c.mp4', 'video', { width: 3840, height: 2160, duration: sec(10), hasAudio: true, hasVideo: true, codec: 'h264' })
    const u = assetFromProbe('/m/d.mp4', 'video', { width: 1080, height: 1920, duration: sec(10), hasAudio: true, hasVideo: true })
    p.assets.push(img, v, h, u)
    track.clips.push(
      createImageClip(img, 0, { duration: sec(2) }),
      createVideoClip(v, sec(2), { duration: sec(1) }),
      createVideoClip(h, sec(3), { duration: sec(1) }),
      createVideoClip(u, sec(4), { duration: sec(1) }),
    )
    const w = planWindows(sec(5), p.settings.fps, 60)[0]
    const job = buildVideoJob(p, w, (a) => a.path, new Map(), { hwDecode: 'videotoolbox', decodeThreads: 4 })
    const imgIdx = job.inputArgs.indexOf('/m/a.jpg')
    expect(job.inputArgs.slice(Math.max(0, imgIdx - 6), imgIdx)).not.toContain('-loop')
    expect(job.graph).toMatch(/loop=loop=\d+:size=1/)
    const argsBefore = (file: string): string => {
      const i = job.inputArgs.indexOf(file)
      const prev = job.inputArgs.lastIndexOf('-i', i - 2)
      return job.inputArgs.slice(prev + 1, i).join(' ')
    }
    expect(argsBefore('/m/b.mp4')).toContain('-hwaccel videotoolbox -threads 4')
    expect(argsBefore('/m/c.mp4')).not.toContain('-hwaccel')
    expect(argsBefore('/m/d.mp4')).not.toContain('-hwaccel')
  })
})

describe('Bộ não Kiểu Edit — file .aibrain', () => {
  it('xuất rồi nạp lại đủ kiểu edit, bài học & từ điển sửa lỗi', () => {
    const st = JSON.parse(JSON.stringify(BUILTIN_STYLES[0]))
    st.examples = [{ at: '2026-12-02T00:00:00Z', kind: 'visual', context: 'Nồi cơm', ai: 'ảnh A', user: 'ảnh B' }]
    st.corrections = [{ from: 'Nhơn Lí', to: 'Nhơn Lý', count: 2 }]
    st.learning.samples = 3
    const back = parseBrainFile(brainFile([st], '0.4.3'))
    expect(back).toHaveLength(1)
    expect(back[0].examples?.[0].user).toBe('ảnh B')
    expect(back[0].corrections?.[0].to).toBe('Nhơn Lý')
    expect(back[0].learning.samples).toBe(3)
  })

  it('từ chối file không phải bộ não', () => {
    expect(() => parseBrainFile(JSON.stringify({ name: 'x' }))).toThrow(/bộ não/)
  })

  it('học từ dự án có nhiều kiểu chuyển cảnh & hiệu ứng phủ vẫn lưu được (schema hợp lệ)', () => {
    const { style } = learnStyle(
      BUILTIN_STYLES[1],
      { avgShotSec: 2, transitionTypes: ['fade', 'zoom-in'], overlays: [{ effect: 'grain', intensity: 0.4 }] },
      'project',
      'eye1',
    )
    const parsed = EditingStyleSchema.safeParse(style)
    expect(parsed.success).toBe(true)
    const obs = style.learning.history[style.learning.history.length - 1].observed
    expect(obs.transitionTypes).toBe('fade, zoom-in')
    expect(obs.overlays).toBe('grain')
  })
})
