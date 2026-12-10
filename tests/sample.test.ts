/**
 * «EDIT THEO MẪU» — đo clip mẫu (cắt cứng, hoà tan, chớp sáng), nghe nhạc (trúng nhịp, nhạc dưới giọng),
 * ghép thành kiểu edit có `sample`, Claude giả (không gọi mạng), và chạy trọn lượt học trên clip FFmpeg tạo sẵn.
 */
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { EditingStyleSchema } from '@shared/schema/style'
import { chunkNarration, splitWords } from '@shared/subtitles'
import { createProject, createTextClip, createTrack } from '@shared/timeline/factory'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { setClaudeFactory } from '../src/main/brain/claude/client'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'
import { analyzeSamples } from '../src/main/sample'
import { applySampleTextMotion } from '../src/main/sample/apply'
import { cutsOnBeat, speechFromTranscript, underVoiceDb } from '../src/main/sample/audio'
import { buildSampleStyle, sampleFont, type ClipMeasure } from '../src/main/sample/build'
import { claudeAnalyzeSample, type SampleAnalysis } from '../src/main/sample/claude'
import { analyzeCuts, frameMeta, hookShotSec, parseFrameMeta, type FrameMeta } from '../src/main/sample/measure'
import { defaultSfxFor, detectSfx, SFX_RATE, sfxRulesFrom } from '../src/main/sample/sfx-detect'
import { fakeClaude } from './helpers/fake-claude'

const BASE = BUILTIN_STYLES[0]

/** dãy khung giả 15 khung/giây: nhiễu nhẹ + cắt cứng / hoà tan / chớp sáng ở mốc biết trước */
function frames(sec: number, o: { cuts?: number[]; dissolve?: [number, number]; flash?: number } = {}): FrameMeta[] {
  const out: FrameMeta[] = []
  for (let i = 0; i < sec * 15; i++) {
    const t = Math.round((i / 15) * 1e4) / 1e4
    let scene = 0.004 + ((i * 7) % 5) * 0.001
    let ydif = 2.5 + ((i * 3) % 4) * 0.2
    let yavg = 90
    if (o.cuts?.some((c) => Math.abs(c - t) < 1 / 30)) {
      scene = 0.7
      ydif = 40
    }
    if (o.dissolve && t > o.dissolve[0] && t <= o.dissolve[1] + 1e-6) {
      scene = i % 3 ? 0.002 : 0.03 // điểm cảnh gần như 0 suốt lúc hoà tan (như FFmpeg thật)
      ydif = 7.5
    }
    if (o.flash != null && t >= o.flash && t < o.flash + 0.14) yavg = 220
    out.push({ t, scene, yavg, ydif })
  }
  return out
}

const near = (xs: number[], x: number, tol = 0.07): boolean => xs.some((v) => Math.abs(v - x) <= tol)

describe('đo hình clip mẫu', () => {
  it('đọc log metadata của FFmpeg (3 bộ in / khung) → 1 khung, đủ điểm cảnh + độ sáng + độ lệch', () => {
    const log = [
      '[Parsed_metadata_4 @ 0x1] frame:0    pts:0       pts_time:0',
      '[Parsed_metadata_4 @ 0x1] lavfi.scene_score=0.000000',
      '[Parsed_metadata_5 @ 0x2] frame:0    pts:0       pts_time:0',
      '[Parsed_metadata_5 @ 0x2] lavfi.signalstats.YAVG=125.079',
      '[Parsed_metadata_6 @ 0x3] frame:0    pts:0       pts_time:0',
      '[Parsed_metadata_6 @ 0x3] lavfi.signalstats.YDIF=0',
      '[Parsed_metadata_4 @ 0x1] frame:1    pts:1       pts_time:0.0666667',
      '[Parsed_metadata_4 @ 0x1] lavfi.scene_score=0.532187',
      '[Parsed_metadata_5 @ 0x2] frame:1    pts:1       pts_time:0.0666667',
      '[Parsed_metadata_5 @ 0x2] lavfi.signalstats.YAVG=83',
      '[Parsed_metadata_6 @ 0x3] frame:1    pts:1       pts_time:0.0666667',
      '[Parsed_metadata_6 @ 0x3] lavfi.signalstats.YDIF=56.1984',
    ].join('\n')
    expect(parseFrameMeta(log)).toEqual([
      { t: 0, scene: 0, yavg: 125.079, ydif: 0 },
      { t: 0.0666667, scene: 0.532187, yavg: 83, ydif: 56.1984 },
    ])
  })

  it('cắt cứng đúng mốc, hoà tan đo đúng thời lượng, chớp sáng — không báo cắt giả', () => {
    const r = analyzeCuts(frames(10, { cuts: [2, 4, 8.5], dissolve: [5.4, 6.0], flash: 7 }))
    expect(r.cuts).toHaveLength(3)
    for (const c of [2, 4, 8.5]) expect(near(r.cuts, c)).toBe(true)
    expect(r.dissolves).toHaveLength(1)
    expect(r.dissolves[0].durationSec).toBeGreaterThan(0.5)
    expect(r.dissolves[0].durationSec).toBeLessThan(0.75)
    expect(near([r.dissolves[0].t], 5.7, 0.1)).toBe(true)
    expect(r.flashes).toHaveLength(1)
    expect(near(r.flashes, 7)).toBe(true)
  })

  it('clip nhiều chuyển động (điểm cảnh cao đều) → ngưỡng tự nâng, không báo cắt giả', () => {
    const f = frames(6, { cuts: [3] }).map((x, i) => (x.scene < 0.5 ? { ...x, scene: 0.12 + (i % 4) * 0.02 } : x))
    const r = analyzeCuts(f)
    expect(r.cuts).toHaveLength(1)
    expect(near(r.cuts, 3)).toBe(true)
  })

  it('nhịp 3 giây đầu (hook)', () => {
    expect(hookShotSec([0.5, 1, 1.5, 2, 2.5, 6], 10)).toBe(0.5)
    expect(hookShotSec([4, 8], 10)).toBeUndefined()
  })
})

describe('nghe âm thanh clip mẫu', () => {
  it('% điểm cắt trúng nhịp (± 0,08 s)', () => {
    const beats = Array.from({ length: 20 }, (_, i) => i * 0.5)
    expect(cutsOnBeat([1.02, 2.47, 3.25, 4.0], beats)).toBe(0.75)
    expect(cutsOnBeat([1, 2], [1, 2])).toBe(0) // quá ít beat → không tính
  })

  it('nhạc thấp hơn giọng bao nhiêu dB (so độ to lúc có lời với lúc chỉ có nhạc)', () => {
    const fr = Array.from({ length: 200 }, (_, i) => ({ t: i * 0.1, m: i * 0.1 < 10 ? -14 : -26 }))
    expect(underVoiceDb(fr, [{ start: 0, end: 10 }])).toBe(12)
    expect(underVoiceDb(fr, [])).toBeNull()
    expect(underVoiceDb(fr.slice(0, 30), [{ start: 0, end: 10 }])).toBeNull() // không đủ đoạn chỉ có nhạc
  })

  it('đoạn có lời bỏ câu bịa của whisper', () => {
    const c = (a: number, b: number, text: string, flags: ('hallucination' | 'slate')[] = []): Parameters<typeof speechFromTranscript>[0][number] => ({ in: a, out: b, text, words: [], flags })
    expect(speechFromTranscript([c(0, 2, 'xin chào'), c(2, 3, 'cảm ơn đã xem', ['hallucination']), c(3, 4, ' ')])).toEqual([{ start: 0, end: 2 }])
  })
})

/** phân tích kiểu 0.8 (chưa có số đo vị trí / box) — như bản lưu trong cache cũ */
const ANALYSIS = {
  summary: 'Review nhanh kiểu TikTok, phụ đề vàng nảy theo lời.',
  texts: [
    { role: 'subtitle', present: true, position: 'middle', fontSeen: 'Bungee', fontId: 'bungee', googleFont: 'Bungee', paidFont: false, weight: 'black', italic: false, color: '#ffe14d', strokeColor: '#000000', strokeWidth: 8, boxRadius: 0, shadow: false, uppercase: true, size: 'large', letterSpacing: 'normal', animIn: 'pop', animInSpeed: 'fast', animOut: 'none', wordsMin: 2, wordsMax: 4, highlight: 'karaoke', highlightColor: '#FF3B30', holdSec: 0, note: 'Chữ vàng viền đen' },
    { role: 'title', present: true, position: 'top', fontSeen: 'SVN-Gilroy', fontId: 'be-vietnam-pro', googleFont: 'Be Vietnam Pro', paidFont: true, weight: 'black', italic: false, color: '#FFFFFF', strokeWidth: 0, boxColor: '#E11D2E', boxRadius: 14, shadow: true, uppercase: false, size: 'huge', letterSpacing: 'tight', animIn: 'slide-up', animInSpeed: 'normal', animOut: 'fade', wordsMin: 0, wordsMax: 0, highlight: 'none', holdSec: 2.5, note: 'Tít hộp đỏ' },
    { role: 'caption', present: true, position: 'bottom', fontSeen: 'Bungee Shade', fontId: 'bungee', googleFont: 'Bungee Shade', paidFont: false, weight: 'regular', italic: false, color: '#FFFFFF', strokeWidth: 0, boxRadius: 0, shadow: false, uppercase: true, size: 'small', letterSpacing: 'wide', animIn: 'fade', animInSpeed: 'fast', animOut: 'fade', wordsMin: 0, wordsMax: 0, highlight: 'none', holdSec: 1.5, note: 'Nhãn giá' },
  ],
  transitions: [
    { type: 'fade', share: 0.6, speed: 'normal' },
    { type: 'none', share: 0.4, speed: 'fast' },
  ],
  stickers: 'few',
  stickerNotes: '',
  colorLook: 'warm',
  overlays: [],
  zoom: { punchIn: true, slowZoom: false, shake: true },
  music: { present: true, mood: 'happy', genre: 'điện tử', query: 'upbeat electronic pop' },
  energy: 'fast',
  sfx: [
    { trigger: 'cut', sound: 'whoosh', otherQuery: '', offsetSec: -0.15, every: 2, why: 'chuyển cảnh nhanh' },
    { trigger: 'title-in', sound: 'pop', otherQuery: '', offsetSec: 0, every: 1, why: 'tít bật ra' },
    { trigger: 'number', sound: 'other', otherQuery: 'cash register', offsetSec: 0, every: 1, why: 'hiện giá' },
  ],
  rules: ['3 giây đầu cắt 0,5 giây / shot'],
} as unknown as SampleAnalysis

/** Claude 0.9 luôn trả đủ trường đo vị trí / box (structured output bắt buộc) */
/** đúng dạng Claude trả về (0.9: màu tuỳ chọn là chuỗi rỗng khi không có) */
const full = (a: SampleAnalysis): SampleAnalysis => ({
  ...a,
  texts: a.texts.map((t) => Object.assign({ strokeColor: '', boxColor: '', highlightColor: '', y: 0.5, x: 0.5, widthFrac: 0.8, align: 'center' as const, lines: 2, wordsPerLine: 4, example: '', timing: 'scene' as const, boxPadding: 0, boxBorderColor: '', boxBorderWidth: 0, boxShadowColor: '', boxShadowOffset: 0, boxShadowBlur: 0, textShadowColor: '', kickerText: '', kickerColor: '', kickerBoxColor: '' }, t)),
})

const clip = (o: Partial<ClipMeasure['facts']> = {}, audio: ClipMeasure['audio'] = null): ClipMeasure => ({
  facts: { name: 'mau', path: '/x/mau.mp4', width: 1080, height: 1920, durationSec: 30, cuts: [0.5, 1, 1.5, 2, 2.5, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28], dissolves: [{ t: 9, durationSec: 0.5 }, { t: 15, durationSec: 0.7 }], flashes: [], medianShotSec: 2, bpm: 120, cutsOnBeat: 0.8, lufs: -14, speechRatio: 0.6, underVoiceDb: 10, ...o },
  color: { r: 0.55, g: 0.48, b: 0.4, luma: 0.5, contrast: 0.22, chroma: 0.1, n: 8 },
  audio,
  hookShotSec: 0.5,
})
const AUDIO: NonNullable<ClipMeasure['audio']> = { bpm: 120, beatConfidence: 0.8, energy: 0.8, brightness: 0.6, dropSec: 8.2, lufs: -14, speechRatio: 0.6, heard: true, underVoiceDb: 10 }
const NOW = '2026-12-08T10:00:00.000Z'

/** PCM giả: nhạc trầm 110 Hz + tiếng «chát» (nhiễu 0,12 s) ở các mốc + tiếng vút lên (nhiễu to dần) kết thúc ở `riserEnd` */
function pcmWith(sec: number, hits: number[], riserEnd?: number): Int16Array {
  const pcm = new Int16Array(SFX_RATE * sec)
  let seed = 7
  const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
  for (let i = 0; i < pcm.length; i++) {
    const t = i / SFX_RATE
    let v = 0.2 * Math.sin(2 * Math.PI * 110 * t)
    if (hits.some((h) => t >= h && t < h + 0.12)) v += 0.5 * rnd()
    if (riserEnd != null && t >= riserEnd - 1.5 && t < riserEnd) v += 0.45 * ((t - (riserEnd - 1.5)) / 1.5) ** 2 * rnd()
    pcm[i] = Math.round(Math.max(-1, Math.min(1, v)) * 32767)
  }
  return pcm
}

describe('bắt SFX trong âm thanh mẫu', () => {
  const cuts = [2, 4, 6, 9, 11, 13]
  it('tìm đúng thời điểm âm ngắn (± 30 ms), bỏ âm trong lời nói, thấy tiếng vút lên', () => {
    const hits = [1.9, 3.9, 5.9, 10.9, 12.9]
    const scan = detectSfx(pcmWith(15, [...hits, 7.5], 9), { speech: [{ start: 7.3, end: 7.8 }] })
    for (const h of hits) expect(near(scan.events.map((e) => e.t), h, 0.03)).toBe(true)
    expect(near(scan.events.map((e) => e.t), 7.5, 0.1)).toBe(false) // nằm trong lời nói → bỏ
    expect(scan.events.every((e) => e.hf > 0.3)).toBe(true) // nhiễu = âm sáng
    expect(scan.risers.some((r) => Math.abs(r.end - 9) <= 0.3 && r.durSec >= 0.6)).toBe(true)
  })

  it('âm → luật chèn: «sớm 0,1 s trước mỗi lần cắt», «tiếng vút trước đoạn bùng nổ»', () => {
    const scan = detectSfx(pcmWith(15, [1.9, 3.9, 5.9, 10.9, 12.9], 9))
    const rules = sfxRulesFrom(scan, cuts, 15, 9)
    const cut = rules.find((r) => r.trigger === 'cut')!
    expect(cut.offsetSec).toBeCloseTo(-0.1, 1)
    expect(cut.every).toBe(1)
    expect(cut.count).toBe(5)
    expect(rules.find((r) => r.trigger === 'before-drop')?.offsetSec).toBeLessThan(-0.6)
    expect(defaultSfxFor(cut)).toMatch(/swipe|whoosh|hit/)
  })

  it('cắt mà không có âm / âm lác đác không gắn với cắt → không bịa luật', () => {
    expect(sfxRulesFrom(detectSfx(pcmWith(15, [])), cuts, 15)).toEqual([])
    expect(sfxRulesFrom(detectSfx(pcmWith(15, [3, 7.6])), cuts, 15).filter((r) => r.trigger === 'cut')).toEqual([])
  })
})

describe('ghép thành mẫu', () => {
  it('có Claude: phông, kiểu chữ, số chữ / lần, hiệu ứng, chuyển cảnh đo được, nhạc, SFX, phông cần tải', () => {
    const { style, changes } = buildSampleStyle(BASE, { name: 'Review A-105', sources: [{ kind: 'file', ref: '/x/mau.mp4', name: 'mau', durationSec: 30, own: true }], clips: [clip({}, AUDIO)], analysis: ANALYSIS, costUsd: 0.2134, now: NOW })
    const parsed = EditingStyleSchema.parse(style) // lưu được (zod không bỏ mất trường nào)
    expect(parsed.sample).toBeDefined()
    expect(parsed.name).toBe('Mẫu: Review A-105')
    expect(parsed.description).toBe(ANALYSIS.summary)
    // phụ đề
    expect(style.text.subtitles.wordsPerChunk).toEqual({ min: 2, max: 4 })
    expect(style.text.subtitles.maxLines).toBe(1)
    expect(style.text.subtitles.animation).toBe('pop')
    expect(style.text.subtitles.style.fontFamily).toMatch(/Bungee/)
    expect(style.text.subtitles.style.color).toBe('#FFE14D')
    expect(style.text.subtitles.style.stroke).toEqual({ color: '#000000', width: 8 })
    expect(style.text.subtitles.style.highlight).toEqual({ color: '#FF3B30' })
    // tít
    expect(style.text.titles.durationSec).toBe(2.5)
    expect(style.text.titles.style.background).toMatchObject({ color: '#E11D2E', radius: 14 })
    const s = parsed.sample!
    expect(s.texts.map((t) => [t.role, t.font.source])).toEqual([
      ['subtitle', 'bundled'],
      ['title', 'missing'], // phông trả phí → dùng phông gần nhất
      ['caption', 'google'],
    ])
    expect(s.texts[0]).toMatchObject({ animIn: 'pop', animInSec: 0.15, highlight: 'karaoke', wordsPerChunk: { min: 2, max: 4 } })
    // hoà tan: thời lượng = trung vị đo được (0,5 & 0,7 → 0,6)
    expect(s.transitions.find((t) => t.type === 'fade')?.durationSec).toBe(0.6)
    expect(style.transitions.durationSec).toBe(0.6)
    // 40% cắt thẳng đo được → giữ đúng tỉ lệ (không hoà tan mọi lần đổi cảnh)
    expect(style.transitions.cutShare).toBe(0.4)
    expect(changes.find((c) => c.startsWith('Chuyển cảnh:'))).toMatch(/40% cắt thẳng/)
    // nhạc
    expect(s.music).toMatchObject({ present: true, bpm: 120, mood: 'happy', query: 'upbeat electronic pop', dropSec: 8.2, cutsOnBeat: 0.8, underVoiceDb: 10, choice: 'match-free' })
    expect(style.pacing.beatSync).toBe(true)
    expect(style.audio.music.ducking).toBe(true)
    // SFX
    expect(s.sfx?.rules.map((r) => [r.trigger, r.sfx.kind, r.sfx.id, r.every, r.offsetSec])).toEqual([
      ['cut', 'builtin', 'whoosh', 2, -0.15],
      ['title-in', 'builtin', 'pop', 1, 0],
      ['number', 'openverse', '', 1, 0],
    ])
    expect(s.sfx?.rules[2].sfx).toMatchObject({ query: 'cash register', fallbackId: 'ding' })
    // cần tải: SFX không có sẵn, phông Google (không tải phông trả phí), nhạc miễn phí giống mẫu
    expect(s.assets.map((x) => x.key)).toEqual(['sfx:cash register', 'font:Bungee Shade', 'music:match-free'])
    expect(s.assets[1]).toEqual({ kind: 'font', key: 'font:Bungee Shade', name: 'Bungee Shade', source: 'Google Fonts', license: 'SIL OFL', status: 'needed' })
    expect(s.pacing.hookShotSec).toBe(0.5)
    expect(s.color.stats?.n).toBe(8)
    expect(s.loudnessLufs).toBe(-14)
    expect(s.costUsd).toBe(0.2134)
    expect(changes.join('\n')).toMatch(/Phụ đề: Bungee, 2–4 chữ/)
    expect(changes.join('\n')).toMatch(/SFX:/)
  })

  it('tỉ lệ theo clip mẫu, không kế thừa kiểu edit nền', () => {
    const base = { ...BASE, format: { preferredAspect: '16:9' as const } }
    const tall = buildSampleStyle(base, { name: 'x', sources: [], clips: [clip({}, AUDIO)], analysis: null, costUsd: 0, now: NOW })
    expect(tall.style.format.preferredAspect).toBe('9:16')
    expect(tall.changes).toContain('Tỉ lệ: dọc 9:16 như mẫu')
    const wide = buildSampleStyle({ ...BASE, format: { preferredAspect: '9:16' } }, { name: 'x', sources: [], clips: [clip({ width: 1920, height: 1080 }, AUDIO)], analysis: null, costUsd: 0, now: NOW })
    expect(wide.style.format.preferredAspect).toBe('16:9')
    // không đo được kích thước → giữ như cũ
    expect(buildSampleStyle(base, { name: 'x', sources: [], clips: [clip({ width: 0, height: 0 }, AUDIO)], analysis: null, costUsd: 0, now: NOW }).style.format.preferredAspect).toBe('16:9')
  })

  it('không có Claude: vẫn học nhịp, màu, nhạc; chỉ đổi sang hoà tan khi đo thấy đủ nhiều', () => {
    const few = buildSampleStyle(BASE, { name: 'x', sources: [], clips: [clip({}, AUDIO)], analysis: null, costUsd: 0, now: NOW })
    expect(few.style.sample?.texts).toEqual([])
    expect(few.style.sample?.transitions).toEqual([]) // 2 lần hoà tan / 18 lần cắt → coi là cắt thẳng
    expect(few.style.sample?.music?.present).toBe(true)
    const many = buildSampleStyle(BASE, { name: 'x', sources: [], clips: [clip({ cuts: [5, 10, 15, 20, 25], dissolves: [{ t: 3, durationSec: 0.8 }, { t: 12, durationSec: 0.8 }] }, AUDIO)], analysis: null, costUsd: 0, now: NOW })
    expect(many.style.transitions.betweenScenes).toBe('fade')
    expect(many.style.transitions.durationSec).toBe(0.8)
    expect(EditingStyleSchema.parse(many.style).sample?.transitions[0]).toMatchObject({ type: 'fade', durationSec: 0.8 })
  })

  it('kiểu edit cũ (chưa có `sample`) vẫn đọc được', () => {
    const old = structuredClone(BASE) as Record<string, unknown>
    delete old.sample
    const p = EditingStyleSchema.parse(old)
    expect(p.sample).toBeUndefined()
    expect(p.text.subtitles.wordsPerChunk).toBeUndefined()
  })

  it('phông: có sẵn / Google (cần tải) / trả phí', () => {
    const t = ANALYSIS.texts[0]
    expect(sampleFont(t).source).toBe('bundled')
    expect(sampleFont({ ...t, googleFont: 'Bungee Shade' })).toMatchObject({ source: 'google', googleFamily: 'Bungee Shade' })
    expect(sampleFont({ ...t, paidFont: true, googleFont: 'Bungee Shade' })).toMatchObject({ source: 'missing', googleFamily: 'Bungee Shade' })
  })
})

describe('Claude xem mẫu (Claude giả)', () => {
  afterEach(() => setClaudeFactory(null))
  const bins = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' } as FfmpegBins

  it('chỉ có câu lệnh: gửi lời dặn + danh sách phông, đọc đúng JSON, tính chi phí', async () => {
    // 2 lượt song song (phong cách + đo bố cục chữ) — cùng một JSON đầy đủ đọc được cho cả hai lược đồ
    const f = fakeClaude(() => ({ content: [{ type: 'text', text: JSON.stringify(full(ANALYSIS)) }], usage: { input_tokens: 3000, output_tokens: 1500 } }))
    setClaudeFactory(f.factory)
    const r = await claudeAnalyzeSample({ bins, apiKey: 'sk-test', clips: [], prompt: 'chữ vàng viền đen, nhạc sôi động, whoosh khi chuyển cảnh' })
    expect(r.analysis.texts[0].fontId).toBe('bungee')
    expect(r.costUsd).toBeGreaterThan(0)
    expect(f.requests).toHaveLength(2)
    const schemaOf = (i: number): string => JSON.stringify((f.requests[i].body.output_config as { format: { schema: unknown } }).format.schema)
    expect(schemaOf(0)).toContain('"fontId"')
    expect(schemaOf(0)).not.toContain('"widthFrac"')
    expect(schemaOf(1)).toContain('"widthFrac"')
    expect(schemaOf(1)).not.toContain('"fontId"')
    expect(JSON.stringify(f.requests[1].body.messages)).toContain('chữ vàng viền đen')
    const body = f.requests[0].body as Record<string, unknown>
    expect(body.thinking).toEqual({ type: 'adaptive' })
    expect(JSON.stringify(body.messages)).toContain('chữ vàng viền đen')
    expect(JSON.stringify(body.messages)).toContain('bungee (Bungee)')
    expect((body.output_config as { format: { type: string } }).format.type).toBe('json_schema')
  })

  it('Claude từ chối → báo lỗi rõ', async () => {
    setClaudeFactory(fakeClaude([{ content: [{ type: 'text', text: '' }], stop_reason: 'refusal' }]).factory)
    await expect(claudeAnalyzeSample({ bins, apiKey: 'sk-test', clips: [], prompt: 'x' })).rejects.toThrow(/từ chối/)
  })

  it('học từ câu lệnh: cần Claude; có Claude → mẫu đủ chữ + SFX, cache theo câu lệnh', async () => {
    const tmpRoot = join(tmpdir(), `nsv-sample-p-${Date.now()}`)
    await expect(analyzeSamples({ runId: 'r0', files: [], prompt: 'kiểu review' }, { bins, base: BASE, apiKey: null, tmpRoot, transcribe: null })).rejects.toThrow(/Claude/)
    const f = fakeClaude(() => ({ content: [{ type: 'text', text: JSON.stringify(full(ANALYSIS)) }] }))
    setClaudeFactory(f.factory)
    const cache = new Map<string, unknown>()
    const deps = {
      bins,
      base: BASE,
      apiKey: 'sk-test',
      tmpRoot,
      transcribe: null,
      cacheClaude: async <T,>(key: string, make: () => Promise<T>): Promise<T> => {
        if (!cache.has(key)) cache.set(key, await make())
        return cache.get(key) as T
      },
    }
    const steps: string[] = []
    const r = await analyzeSamples({ runId: 'r1', files: [], prompt: 'kiểu review nhanh', name: 'Review nhanh' }, { ...deps, progress: (p) => steps.push(p.step) })
    expect(r.usedClaude).toBe(true)
    expect(r.style.name).toBe('Mẫu: Review nhanh')
    expect(r.style.sample?.prompt).toBe('kiểu review nhanh')
    expect(r.style.sample?.sources).toEqual([{ kind: 'prompt', ref: 'kiểu review nhanh', name: 'Câu lệnh', durationSec: 0, own: true }])
    expect(r.style.sample?.sfx?.rules).toHaveLength(3)
    expect(steps).toEqual(['claude', 'build', 'done'])
    await analyzeSamples({ runId: 'r2', files: [], prompt: 'kiểu review nhanh' }, deps)
    expect(f.requests).toHaveLength(2) // 2 lượt (phong cách + bố cục) lần đầu; lần 2 lấy từ cache, không tốn phí
    expect([...cache.keys()][0]).toMatch(/^sample-[0-9a-f]{24}$/)
    await rm(tmpRoot, { recursive: true, force: true })
  })
})

describe('học trọn một clip mẫu (FFmpeg thật, không Claude)', () => {
  let bins: FfmpegBins
  const root = join(tmpdir(), `nsv-sample-${Date.now()}`)
  const file = join(root, 'mau-hoa-tan.mp4')

  beforeAll(async () => {
    bins = await resolveFfmpeg()
    await mkdir(root, { recursive: true })
    // 0–2,6s hình chạy → hoà tan 0,6s (2,0–2,6) sang mandelbrot → cắt cứng ở 5,0s sang nền xanh; tiếng 440 Hz
    await runFfmpegCapture(bins, [
      '-loglevel', 'error',
      '-f', 'lavfi', '-t', '3', '-i', 'testsrc2=s=320x180:r=30',
      '-f', 'lavfi', '-t', '3', '-i', 'mandelbrot=s=320x180:r=30',
      '-f', 'lavfi', '-t', '2', '-i', 'color=c=0x2050c0:s=320x180:r=30',
      '-f', 'lavfi', '-t', '7', '-i', 'sine=frequency=440:sample_rate=44100',
      '-filter_complex', '[0:v]format=yuv420p,settb=AVTB[a];[1:v]format=yuv420p,settb=AVTB[m];[a][m]xfade=transition=fade:duration=0.6:offset=2[x];[2:v]format=yuv420p,settb=AVTB[c];[x][c]concat=n=2:v=1:a=0[v]',
      '-map', '[v]', '-map', '3:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file,
    ])
  })
  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('FFmpeg thật: bắt đúng cắt cứng 5,0s và hoà tan 0,6s ở 2,0–2,6s', async () => {
    const r = analyzeCuts(await frameMeta(bins, file))
    expect(near(r.cuts, 5, 0.1)).toBe(true)
    expect(r.cuts.filter((c) => c < 4.5)).toEqual([]) // hoà tan không bị nhầm là cắt cứng
    expect(r.dissolves).toHaveLength(1)
    expect(near([r.dissolves[0].t], 2.3, 0.15)).toBe(true)
    expect(Math.abs(r.dissolves[0].durationSec - 0.6)).toBeLessThanOrEqual(0.15)
  })

  it('lượt học trọn: tiến độ từng bước, mẫu lưu được, cảnh báo thiếu Claude', async () => {
    const steps: string[] = []
    const r = await analyzeSamples({ runId: 'r', files: [{ path: file, own: true }] }, { bins, base: BASE, apiKey: null, tmpRoot: join(root, 'tmp'), transcribe: null, progress: (p) => steps.push(p.step) })
    expect(steps).toEqual(['probe', 'cuts', 'color', 'audio', 'build', 'done'])
    expect(r.usedClaude).toBe(false)
    expect(r.warnings.join(' ')).toMatch(/Chưa kết nối Claude/)
    const s = EditingStyleSchema.parse(r.style).sample!
    expect(s.sources[0]).toMatchObject({ kind: 'file', name: 'mau-hoa-tan', own: true })
    expect(s.sources[0].durationSec).toBeCloseTo(7, 0)
    expect(s.pacing.shotCount).toBe(2)
    expect(s.color.stats).not.toBeNull()
    expect(r.style.name).toBe('Mẫu: mau-hoa-tan')
  })

  it('có Claude (giả): gửi số đo + khung hình (≤ 24 ảnh), mẫu có chữ + hoà tan đo được', async () => {
    const f = fakeClaude(() => ({ content: [{ type: 'text', text: JSON.stringify(full(ANALYSIS)) }] }))
    setClaudeFactory(f.factory)
    try {
      const r = await analyzeSamples({ runId: 'k', files: [{ path: file, own: false }, { path: file, own: false }] }, { bins, base: BASE, apiKey: 'sk-test', tmpRoot: join(root, 'tmp'), transcribe: null })
      const content = (f.requests[0].body.messages as { content: { type: string; text?: string }[] }[])[0].content
      const images = content.filter((b) => b.type === 'image').length
      expect(images).toBeGreaterThan(4)
      expect(images).toBeLessThanOrEqual(24)
      expect(content.some((b) => b.text?.includes('Hoà tan / mờ dần đo được: 1 lần'))).toBe(true)
      expect(r.usedClaude).toBe(true)
      expect(r.style.sample?.texts).toHaveLength(3)
      expect(r.style.sample?.transitions.find((t) => t.type === 'fade')?.durationSec).toBeCloseTo(0.6, 1)
    } finally {
      setClaudeFactory(null)
    }
  })

  it('huỷ giữa chừng → dừng, báo «Đã huỷ»', async () => {
    const ctrl = new AbortController()
    const p = analyzeSamples({ runId: 'c', files: [{ path: file, own: false }] }, { bins, base: BASE, apiKey: null, tmpRoot: join(root, 'tmp'), transcribe: null, signal: ctrl.signal, progress: (x) => x.step === 'cuts' && ctrl.abort() })
    await expect(p).rejects.toThrow(/huỷ/i)
  })
})

describe('áp mẫu khi dựng', () => {
  it('phụ đề theo số chữ mỗi lần hiện học từ mẫu (chia đều, không để phần lẻ 1 chữ)', () => {
    expect(splitWords('một hai ba bốn năm sáu bảy', 2, 4)).toEqual(['một hai ba bốn', 'năm sáu bảy'])
    expect(splitWords('một hai ba bốn năm', 2, 4)).toEqual(['một hai ba', 'bốn năm'])
    expect(splitWords('một hai ba bốn năm', 3, 4)).toEqual(['một hai ba bốn năm']) // 3+2 thì phần sau < 3 chữ → gộp (4+1 chữ vẫn chấp nhận)
    expect(splitWords('xin chào', 2, 4)).toEqual(['xin chào'])
    const text = 'Máy làm sữa hạt chỉ còn chín trăm nghìn, xay mịn trong chín mươi giây.'
    expect(chunkNarration(text, 42, 2)).toHaveLength(1)
    const c = chunkNarration(text, 42, 2, { min: 2, max: 4 })
    expect(c.every((x) => x.split(' ').length <= 5)).toBe(true)
    expect(c.join(' ')).toBe(text)
  })

  it('hiệu ứng chữ + thời lượng như mẫu — chỉ chữ AI tạo, chữ bạn tự thêm giữ nguyên', () => {
    const p = createProject({ aspectRatio: '9:16' })
    const t = createTrack('text', 'subtitle')
    const ai = { generated: true, runId: 'r' }
    const sub = createTextClip('xin chào', 0, { kind: 'subtitle', duration: 1_000_000, ai })
    const shortSub = createTextClip('ơ', 1_000_000, { kind: 'subtitle', duration: 200_000, ai })
    const title = createTextClip('GIẢM SỐC', 0, { kind: 'title', duration: 2_500_000, ai })
    const mine = createTextClip('chữ của tôi', 0, { kind: 'subtitle', duration: 1_000_000 })
    t.clips.push(sub, shortSub, title, mine)
    p.tracks.push(t)
    const built = buildSampleStyle(BASE, { name: 'x', sources: [], clips: [clip({}, AUDIO)], analysis: ANALYSIS, costUsd: 0, now: NOW }).style
    expect(applySampleTextMotion(p, built.sample!)).toBe(3)
    expect(sub.animationIn).toEqual({ type: 'pop', duration: 150_000 })
    expect(sub.animationOut).toBeUndefined()
    expect(shortSub.animationIn?.duration).toBe(80_000) // ≤ 40% thời lượng chữ ngắn
    expect(title.animationIn).toEqual({ type: 'slide-up', duration: 300_000 })
    expect(title.animationOut).toEqual({ type: 'fade', duration: 300_000 })
    expect(mine.animationIn).toEqual({ type: 'fade', duration: 250_000 }) // không đụng
  })

  it('tô từ khoá (không phải karaoke): chỉ số / giá / ngày đổi màu, chữ không có số để nguyên', () => {
    const kw = { ...ANALYSIS, texts: ANALYSIS.texts.map((x) => (x.role === 'title' ? { ...x, highlight: 'keywords' as const, highlightColor: '#FFFFFF' } : x)) }
    const built = buildSampleStyle(BASE, { name: 'x', sources: [], clips: [clip({}, AUDIO)], analysis: kw, costUsd: 0, now: NOW }).style
    expect(built.text.titles.style.highlight).toBeUndefined() // không tô dần từng từ
    expect(built.text.titles.style.emphasis).toEqual({ words: [], color: '#FFFFFF' })
    const p = createProject({ aspectRatio: '9:16' })
    const t = createTrack('text', 'title')
    const ai = { generated: true, runId: 'r' }
    const a = createTextClip('Black Friday 27/11 – Magic', 0, { kind: 'title', duration: 2_500_000, ai, style: built.text.titles.style })
    const b = createTextClip('Săn deal cực sốc', 3_000_000, { kind: 'title', duration: 2_500_000, ai, style: built.text.titles.style })
    t.clips.push(a, b)
    p.tracks.push(t)
    applySampleTextMotion(p, built.sample!)
    expect(a.style.emphasis).toEqual({ words: [2], color: '#FFFFFF' })
    expect(b.style.emphasis).toBeUndefined()
  })
})

describe('chuyển cảnh theo tỉ lệ cắt thẳng đo từ mẫu', () => {
  it('cutShare 0,9 → ~10% chỗ nối có hoà tan (kể cả khi mỗi clip là một phân cảnh như montage)', async () => {
    const { BUILTIN_STYLES } = await import('@shared/styles/builtins')
    const { VisualPlanner } = await import('../src/main/ai/visuals')
    const { createImageClip } = await import('@shared/timeline/factory')
    const base = BUILTIN_STYLES[0]
    const style = { ...base, transitions: { betweenScenes: 'fade' as const, withinScene: 'fade' as const, withinProbability: 0.25, durationSec: 0.33, cutShare: 0.9 } }
    const asset = { id: 'a1', kind: 'image', path: '/x.jpg', name: 'x', meta: {}, origin: { type: 'local' }, tags: [] } as unknown as Parameters<typeof createImageClip>[0]
    const clips = Array.from({ length: 400 }, (_, k) => Object.assign(createImageClip(asset, k * 3_000_000, { duration: 3_000_000 }), { sceneId: `m${k}` }))
    new VisualPlanner({ style, scenes: [], assets: [], aspect: '9:16', width: 1080, height: 1920, genDir: '/tmp', genEnabled: false, runId: 'r', seed: 7 }).applyTransitions(clips)
    const faded = clips.filter((c) => c.transitionIn?.type === 'fade').length / (clips.length - 1)
    expect(faded).toBeGreaterThan(0.05)
    expect(faded).toBeLessThan(0.16)
    // không có cutShare (kiểu edit thường) → đổi phân cảnh nào cũng hoà tan như cũ
    const plain = clips.map((c) => { const x = { ...c }; delete x.transitionIn; return x })
    new VisualPlanner({ style: { ...style, transitions: { ...style.transitions, cutShare: undefined } }, scenes: [], assets: [], aspect: '9:16', width: 1080, height: 1920, genDir: '/tmp', genEnabled: false, runId: 'r', seed: 7 }).applyTransitions(plain)
    expect(plain.filter((c) => c.transitionIn?.type === 'fade')).toHaveLength(plain.length - 1)
  })
})
