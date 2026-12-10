/**
 * 0.9 — EDIT THEO MẪU CHÉP Y CHANG + «YÊU CẦU» CHỦ ĐỀ:
 *  - học đủ chi tiết ô chữ (khối nền, viền, bóng lệch, đệm, vị trí, nhãn, cách giữ) — mẫu 0.8 vẫn đọc được;
 *  - áp ô chữ lên dự án (đúng kiểu + vị trí, trong vùng an toàn, box giữ suốt video, nhãn vẽ trên box);
 *  - SFX theo nhịp nhạc, nhạc Director canh đúng đoạn bùng nổ;
 *  - Claude viết nội dung đúng khuôn mẫu theo chủ đề (không bịa số liệu) → kịch bản Director;
 *  - nguồn AI có trần, chạm trần dùng lại cảnh đã tạo; planner nhận chủ đề.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { FootageClient, FootageRequest, GeneratedFootage, LlmClient } from '../src/main/ai/providers/types'
import { commonSafe, subtitleSafeBottom } from '@shared/safe-zones'
import { textBlockHeight } from '@shared/eye'
import type { Project, Scene, TextClip, TextStyle } from '@shared/schema/project'
import { SampleProfileSchema, type SampleProfile, type SampleText } from '@shared/schema/sample'
import { EditingStyleSchema, type EditingStyle } from '@shared/schema/style'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { assetFromProbe, createAudioClip, createProject, createTextClip, createTrack, createVideoClip } from '@shared/timeline/factory'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import { planWithLlm } from '../src/main/ai/planner'
import { VisualPlanner } from '../src/main/ai/visuals'
import type { ProbeResult } from '@shared/ipc'
import { parseScript } from '../src/main/ai/script'
import { applySampleLayout, applySampleMusic, safeY, sfxAnchors, type ApplySampleDeps } from '../src/main/sample/apply'
import { buildSampleStyle, kickerStyle, refineTextStyle, slotExtras } from '../src/main/sample/build'
import { cappedAiFootage, cleanTopicReply, topicMould, topicPrompt, topicScript, writeTopicPlan, type TopicReply } from '../src/main/sample/build-topic'
import type { SampleAnalysis, SampleTextLook } from '../src/main/sample/claude'
import type { FfmpegBins } from '../src/main/media/ffmpeg'
import { fakeClaude } from './helpers/fake-claude'

const US = 1_000_000
const BASE = EditingStyleSchema.parse(structuredClone(BUILTIN_STYLES[0])) as EditingStyle

afterEach(() => setClaudeFactory(null))

/** ô chữ box tin tức như ảnh mẫu «CHẤN ĐỘNG»: nền trắng, viền đen 8, bóng đỏ lệch 14 không mờ, chữ đỏ viền trắng */
const NEWS: SampleTextLook = {
  role: 'title',
  present: true,
  position: 'middle',
  fontSeen: 'Montserrat Black',
  fontId: 'be-vietnam-pro',
  googleFont: '',
  paidFont: false,
  weight: 'black',
  italic: false,
  color: '#e3121b',
  strokeColor: '#FFFFFF',
  strokeWidth: 3,
  boxColor: '#FFFFFF',
  boxRadius: 28,
  shadow: false,
  uppercase: true,
  size: 'huge',
  letterSpacing: 'normal',
  animIn: 'pop',
  animInSpeed: 'fast',
  animOut: 'none',
  wordsMin: 0,
  wordsMax: 0,
  highlight: 'none',
  holdSec: 0,
  note: 'Box tin tức',
  y: 0.46,
  x: 0.5,
  widthFrac: 0.84,
  align: 'center',
  lines: 3,
  wordsPerLine: 5,
  example: 'Sự thật phía sau vụ việc gây sốc',
  timing: 'video',
  boxPadding: 34,
  boxBorderColor: '#111111',
  boxBorderWidth: 8,
  boxShadowColor: '#E3121B',
  boxShadowOffset: 14,
  boxShadowBlur: 0,
  textShadowColor: '',
  kickerText: 'Chấn động',
  kickerColor: '#E3121B',
  kickerBoxColor: '#FFFFFF',
}
const SUB: SampleTextLook = {
  ...NEWS,
  role: 'subtitle',
  position: 'bottom',
  color: '#FFFFFF',
  strokeColor: '#000000',
  strokeWidth: 4,
  boxColor: undefined,
  boxPadding: 0,
  boxBorderColor: '',
  boxBorderWidth: 0,
  boxShadowColor: '',
  boxShadowOffset: 0,
  size: 'small',
  uppercase: false,
  y: 0.93, // mẫu đặt sát đáy — lọt vùng nút TikTok → phải kéo lên
  widthFrac: 0.8,
  lines: 1,
  wordsPerLine: 4,
  wordsMin: 2,
  wordsMax: 4,
  timing: 'speech',
  kickerText: '',
  kickerColor: '',
  kickerBoxColor: '',
  example: '',
}

describe('học ô chữ đủ chi tiết', () => {
  it('giữ khối nền, viền box, bóng lệch, đệm đo được (không còn gán cứng bóng chữ)', () => {
    const st = refineTextStyle(BASE.text.titles.style, NEWS)
    expect(st.color).toBe('#E3121B')
    expect(st.stroke).toEqual({ color: '#FFFFFF', width: 3 })
    expect(st.background).toEqual({ color: '#FFFFFF', padding: 34, radius: 28, border: { color: '#111111', width: 8 }, shadow: { color: '#E3121B', blur: 0, offsetX: 14, offsetY: 14 } })
    expect(st.shadow).toBeUndefined()
    expect(st.maxWidth).toBeCloseTo(0.84 - 68 / 1080, 2) // bề rộng box trừ đệm hai bên
    // bóng chữ theo màu đo được
    expect(refineTextStyle(BASE.text.titles.style, { ...NEWS, shadow: true, textShadowColor: '#222222' }).shadow).toMatchObject({ color: '#222222' })
  })

  it('nhãn dính trên box: in hoa, nhỏ hơn, nền riêng, bóng lệch bằng nửa', () => {
    const main = refineTextStyle(BASE.text.titles.style, NEWS)
    const k = kickerStyle(main, NEWS)!
    expect(k.uppercase).toBe(true)
    expect(k.fontSize).toBeLessThan(main.fontSize)
    expect(k.background).toMatchObject({ color: '#FFFFFF', border: { color: '#111111', width: 5 }, shadow: { offsetX: 7, offsetY: 7 } })
    expect(kickerStyle(main, { ...NEWS, kickerText: '' })).toBeNull()
  })

  it('vị trí + cách giữ + khuôn chữ; phân tích cũ (0.8, thiếu trường) → không thêm gì', () => {
    const st = refineTextStyle(BASE.text.titles.style, NEWS)
    const x = slotExtras(NEWS, st)
    expect(x.layout).toEqual({ x: 0.5, y: 0.46, maxWidth: st.maxWidth, align: 'center' })
    expect(x).toMatchObject({ timing: 'video', lines: 3, wordsPerLine: 5, example: 'Sự thật phía sau vụ việc gây sốc' })
    expect(x.kicker?.text).toBe('Chấn động')
    const old = { ...NEWS } as Partial<SampleTextLook>
    for (const k of ['y', 'x', 'widthFrac', 'lines', 'wordsPerLine', 'example', 'timing', 'kickerText'] as const) delete old[k]
    expect(slotExtras(old as SampleTextLook, st)).toEqual({})
  })

  it('ghép mẫu: ô chữ có layout / nhãn / timing, tỉ lệ có lời; mẫu 0.8 (không trường mới) vẫn đọc được', () => {
    const a = { summary: 'Tin nóng', texts: [NEWS, SUB], transitions: [{ type: 'none', share: 1, speed: 'fast' }], stickers: 'none', stickerNotes: '', colorLook: 'none', overlays: [], zoom: { punchIn: true, slowZoom: false, shake: false }, music: { present: true, mood: 'news', genre: 'tin tức', query: 'news tension' }, energy: 'fast', sfx: [], rules: [] } as unknown as SampleAnalysis
    const facts = { name: 'm', path: '/x/m.mp4', width: 1080, height: 1920, durationSec: 30, cuts: [2, 4, 6], dissolves: [], flashes: [], medianShotSec: 2, bpm: null, cutsOnBeat: null, lufs: null, speechRatio: 0.7, underVoiceDb: 9 }
    const audio = { bpm: 110, beatConfidence: 0.6, energy: 0.7, brightness: 0.5, dropSec: null, lufs: -14, speechRatio: 0.7, heard: true, underVoiceDb: 9 }
    const { style } = buildSampleStyle(BASE, { name: 'Tin', sources: [], clips: [{ facts, color: null, audio }], analysis: a, costUsd: 0.2, now: '2026-12-09T00:00:00.000Z' })
    const s = EditingStyleSchema.parse(style).sample! // zod không bỏ trường mới
    const title = s.texts.find((t) => t.role === 'title')!
    expect(title.layout?.y).toBe(0.46)
    expect(title.timing).toBe('video')
    expect(title.kicker?.style.background?.border?.width).toBe(5)
    expect(title.style.background?.shadow).toMatchObject({ offsetX: 14, blur: 0 })
    expect(s.speechRatio).toBe(0.7)
    // mẫu 0.8: bỏ hết trường mới → vẫn hợp lệ
    const old = structuredClone(s) as SampleProfile
    delete old.speechRatio
    old.texts = old.texts.map(({ layout: _l, timing: _t, lines: _n, wordsPerLine: _w, example: _e, kicker: _k, ...rest }) => rest as SampleText)
    expect(SampleProfileSchema.safeParse(old).success).toBe(true)
  })
})

// ───────── áp ô chữ lên dự án ─────────

function sampleWith(texts: SampleText[], over: Partial<SampleProfile> = {}): SampleProfile {
  return {
    v: 1,
    createdAt: '2026-12-09T00:00:00.000Z',
    summary: 'Tin nóng kiểu thời sự',
    sources: [{ kind: 'file', ref: '/x/m.mp4', name: 'm', durationSec: 30, own: false }],
    texts,
    music: { present: true, bpm: 120, energy: 0.7, brightness: 0.5, mood: 'news', query: '', dropSec: 6, cutsOnBeat: 0.6, underVoiceDb: 9, choice: 'match-free' },
    sfx: { rules: [], perMinute: 0 },
    pacing: { medianShotSec: 2, shotCount: 12, hookShotSec: 1 },
    transitions: [],
    zoom: { punchIn: false, slowZoom: false, shake: false },
    color: { stats: null, look: 'none' },
    loudnessLufs: null,
    assets: [],
    costUsd: 0,
    ...over,
  }
}
function slot(t: SampleTextLook): SampleText {
  const style = refineTextStyle(t.role === 'subtitle' ? BASE.text.subtitles.style : BASE.text.titles.style, t)
  return { role: t.role, font: { seen: '', family: style.fontFamily, source: 'bundled' }, style, position: t.position, animIn: t.animIn, animInSec: 0.15, animOut: 'none', animOutSec: 0, highlight: 'none', note: '', ...slotExtras(t, style) }
}
/** dự án 12 s (9:16): 2 tít AI (0–3 s và 5–8 s), 1 phụ đề AI, 1 chữ bạn tự thêm */
function proj(): { p: Project; hook: TextClip; second: TextClip; sub: TextClip; mine: TextClip } {
  const p = createProject({ aspectRatio: '9:16' })
  const vid = assetFromProbe('/x/v.mp4', 'video', { duration: 30 * US, hasAudio: false, hasVideo: true })
  p.assets.push(vid)
  const main = createTrack('video', 'main')
  for (let i = 0; i < 4; i++) main.clips.push(createVideoClip(vid, i * 3 * US, { duration: 3 * US, sourceIn: i * 3 * US }))
  const ai = { generated: true, runId: 'r' }
  const hook = createTextClip('Giá vàng lập đỉnh mới chưa từng có', 0, { kind: 'title', duration: 3 * US, ai })
  const second = createTextClip('Người dân đổ xô đi mua', 5 * US, { kind: 'title', duration: 3 * US, ai })
  const sub = createTextClip('vàng tăng mạnh sáng nay', 1 * US, { kind: 'subtitle', duration: 2 * US, ai })
  const mine = createTextClip('Chữ của tôi', 9 * US, { kind: 'title', duration: 2 * US })
  const titles = createTrack('text', 'title')
  titles.clips.push(hook, second, mine)
  const subs = createTrack('text', 'subtitle')
  subs.clips.push(sub)
  p.tracks.push(main, titles, subs)
  return { p, hook, second, sub, mine }
}

describe('chép y chang ô chữ lên dự án', () => {
  it('đúng kiểu + vị trí, box giữ suốt video, chữ cùng ô dời sang nửa kia, chữ bạn tự thêm giữ nguyên', () => {
    const { p, hook, second, sub, mine } = proj()
    const mineStyle = structuredClone(mine.style)
    const r = applySampleLayout(p, sampleWith([slot(NEWS), slot(SUB)]), '9:16', { kickerText: 'GIÁ VÀNG' })
    expect(r.styled).toBe(3)
    expect(r.pinned).toBe(true)
    expect(hook.style.background?.border).toEqual({ color: '#111111', width: 8 })
    expect(hook.transform.y).toBeCloseTo(0.46, 2)
    expect(hook.start).toBe(0)
    expect(hook.duration).toBe(12 * US) // giữ tới hết video
    expect(second.transform.y).toBeGreaterThan(0.6) // box ở giữa → chữ sau dời xuống nửa dưới
    expect(mine.style).toEqual(mineStyle)
    // phụ đề: mẫu sát đáy 0,93 → kéo lên trên mép an toàn thấp nhất
    const h = textBlockHeight(sub.text, sub.style.fontSize, sub.style.lineHeight, sub.style.maxWidth, '9:16')
    expect(sub.transform.y + h / 2).toBeLessThanOrEqual(subtitleSafeBottom('9:16') + 1e-6)
  })

  it('nhãn trên box: track riêng vẽ SAU mọi track chữ, chữ đầu dùng nhãn theo chủ đề, nằm trong vùng an toàn', () => {
    const { p, hook } = proj()
    const r = applySampleLayout(p, sampleWith([slot(NEWS)]), '9:16', { kickerText: 'GIÁ VÀNG' })
    expect(r.kickers).toBe(2) // hook + tít thứ hai
    const idx = p.tracks.findIndex((t) => t.name === 'Nhãn theo mẫu')
    expect(idx).toBe(p.tracks.length - 1)
    const ks = p.tracks[idx].clips as TextClip[]
    expect(ks[0].text).toBe('GIÁ VÀNG')
    expect(ks[1].text).toBe('Chấn động')
    expect(ks[0].duration).toBe(hook.duration) // nhãn giữ cùng box
    expect(ks[0].transform.y).toBeLessThan(hook.transform.y)
    expect(ks[0].transform.y).toBeGreaterThanOrEqual(commonSafe('9:16').y)
  })

  it('mẫu có 2 ô tít (hook to ở trên + ô giá nhỏ): tít hook vào ô hook, tít thân vào ô hợp số chữ, kết vào ô cuối', () => {
    const HOOK: SampleTextLook = { ...NEWS, timing: 'hook', y: 0.2, widthFrac: 0.75, lines: 2, wordsPerLine: 2, example: 'BLACK FRIDAY Đại tiệc sale', kickerText: '', boxBorderWidth: 0, boxShadowOffset: 0 }
    const PRICE: SampleTextLook = { ...HOOK, timing: 'scene', y: 0.75, x: 0.6, widthFrac: 0.32, lines: 1, wordsPerLine: 1, example: '900K' }
    const NAME: SampleTextLook = { ...HOOK, role: 'caption', timing: 'scene', y: 0.62, widthFrac: 0.52, lines: 1, wordsPerLine: 4, example: 'MÁY LÀM SỮA HẠT' }
    const END: SampleTextLook = { ...HOOK, role: 'caption', timing: 'end', y: 0.7, x: 0.4, widthFrac: 0.65, lines: 2, wordsPerLine: 2, example: '27 THÁNG 11' }
    const p = createProject({ aspectRatio: '9:16' })
    const ai = { generated: true, runId: 'r' }
    const sc = [0, 1, 2, 3].map((i) => ({ id: `s${i}`, title: `Đoạn ${i}`, start: i * 3 * US, end: (i + 1) * 3 * US }))
    p.scenes = sc as unknown as Project['scenes']
    const mk = (t: string, i: number): TextClip => createTextClip(t, i * 3 * US, { kind: 'title', duration: 3 * US, ai, sceneId: `s${i}` })
    const clips = [mk('Mẹo nấu cơm', 0), mk('Vo gạo nhẹ tay hai lần', 1), mk('180K', 2), mk('Lưu mẹo ngay', 3)]
    const tr = createTrack('text', 'title')
    tr.clips.push(...clips)
    p.tracks.push(tr)
    const [sName, sHook, sPrice, sEnd] = [slot(NAME), slot(HOOK), slot(PRICE), slot(END)]
    applySampleLayout(p, sampleWith([sName, sHook, sPrice, sEnd]), '9:16', { parts: ['hook', 'body', 'body', 'cta'] })
    expect(clips[0].transform.y).toBeCloseTo(0.2, 1) // ô hook (trước đây: dồn vào ô giá cuối danh sách)
    expect(clips[0].style.maxWidth).toBe(sHook.style.maxWidth)
    expect(clips[1].style.maxWidth).toBe(sName.style.maxWidth) // 5 chữ → ô tên sản phẩm (1×4), không vào ô giá 1 chữ
    expect(clips[2].style.maxWidth).toBe(sPrice.style.maxWidth) // 1 chữ → ô giá
    expect(sPrice.style.maxWidth).toBeLessThan(sName.style.maxWidth)
    expect(clips[3].transform.x).toBeCloseTo(0.4, 2) // đoạn kết → ô cuối video
  })

  it('chữ dài hơn ô → thu cỡ chữ cho vừa; chữ đè dải phụ đề cùng lúc → dời đi', () => {
    // như mẫu Teaser: ô chữ bước (0,81) nằm ngay dưới dải phụ đề (0,77) — dời xuống thì ra ngoài vùng an toàn → phải dời lên
    const LOW: SampleTextLook = { ...NEWS, timing: 'scene', y: 0.81, widthFrac: 0.4, lines: 1, wordsPerLine: 2, kickerText: '', boxBorderWidth: 0, boxShadowOffset: 0 }
    const SUB2: SampleTextLook = { ...SUB, y: 0.77 }
    const p = createProject({ aspectRatio: '9:16' })
    const ai = { generated: true, runId: 'r' }
    const long = createTextClip('Bước hai canh nước đúng vạch gạo mới bớt nước', 4 * US, { kind: 'title', duration: 3 * US, ai })
    const sub = createTextClip('canh nước đúng vạch', 4 * US, { kind: 'subtitle', duration: 2 * US, ai })
    const t1 = createTrack('text', 'title')
    t1.clips.push(long)
    const t2 = createTrack('text', 'subtitle')
    t2.clips.push(sub)
    p.tracks.push(t1, t2)
    const base = slot(LOW).style.fontSize
    applySampleLayout(p, sampleWith([slot(LOW), slot(SUB2)]), '9:16')
    expect(long.style.fontSize).toBeLessThan(base)
    expect(long.style.fontSize).toBeGreaterThanOrEqual(Math.round(base * 0.55))
    const h = (c: TextClip): number => textBlockHeight(c.style.uppercase ? c.text.toUpperCase() : c.text, c.style.fontSize, c.style.lineHeight, c.style.maxWidth, '9:16') + (c.style.background ? (2 * c.style.background.padding) / 1920 : 0)
    const [a0, a1] = [long.transform.y - h(long) / 2, long.transform.y + h(long) / 2]
    const [b0, b1] = [sub.transform.y - h(sub) / 2, sub.transform.y + h(sub) / 2]
    expect(a1 <= b0 || b1 <= a0).toBe(true) // không đè phụ đề
    expect(long.transform.y).toBeLessThan(sub.transform.y) // dời lên, vẫn trong vùng an toàn
    expect(long.transform.y - h(long) / 2).toBeGreaterThanOrEqual(commonSafe('9:16').y - 1e-6)
  })

  it('mẫu 0.8 (không có số đo vị trí) → không đổi gì', () => {
    const { p, hook } = proj()
    const before = structuredClone(hook)
    const old = slot(NEWS)
    delete old.layout
    expect(applySampleLayout(p, sampleWith([old]), '9:16')).toEqual({ styled: 0, kickers: 0, pinned: false })
    expect(hook).toEqual(before)
  })

  it('safeY: kéo vào vùng an toàn; phụ đề không quá mép dưới an toàn', () => {
    const s = commonSafe('9:16')
    expect(safeY(0.02, 0.1, '9:16')).toBeCloseTo(s.y + 0.05, 3)
    expect(safeY(0.99, 0.1, '9:16')).toBeCloseTo(s.y + s.h - 0.05, 3)
    expect(safeY(0.99, 0.06, '9:16', true) + 0.03).toBeLessThanOrEqual(subtitleSafeBottom('9:16'))
  })
})

describe('SFX theo nhịp + nhạc canh đoạn bùng nổ', () => {
  it('mốc «theo nhịp nhạc»: lưới phách theo BPM mẫu, canh đoạn bùng nổ', () => {
    const { p } = proj()
    const s = sampleWith([], { music: { ...sampleWith([]).music!, bpm: 120 } })
    const a = sfxAnchors(p, 'beat', s)
    expect(a.slice(0, 3)).toEqual([500_000, 1_000_000, 1_500_000])
    expect(a.every((x) => x < 12 * US)).toBe(true)
    expect(sfxAnchors(p, 'beat', s, 1_250_000).slice(0, 2)).toEqual([250_000, 750_000])
    expect(sfxAnchors(p, 'beat', sampleWith([], { music: undefined }))).toEqual([])
  })

  it('Director đặt nhạc mẫu từ giây 0 → đặt lại để đoạn bùng nổ rơi đúng giây như mẫu', async () => {
    const { p } = proj()
    const song = assetFromProbe('/x/bai.mp3', 'audio', { duration: 100 * US, hasAudio: true, hasVideo: false })
    p.assets.push(song)
    const music = createTrack('audio', 'music')
    music.clips.push(createAudioClip(song, 0, { duration: 12 * US, ai: { generated: true, runId: 'r' } }))
    p.tracks.push(music)
    const style = { ...BASE, sample: sampleWith([]) } as EditingStyle
    const deps: ApplySampleDeps = { bins: {} as FfmpegBins }
    const pick = { path: '/x/bai.mp3', title: 'Bài', note: 'nhạc gốc', dropSec: 30, bpm: 120 }
    expect(await applySampleMusic(p, style, pick, deps)).toBe(true)
    const c = p.tracks.find((t) => t.role === 'music')!.clips[0]
    expect(c.type === 'audio' && c.sourceIn).toBe(24 * US) // bùng nổ giây 30 của bài → giây 6 của video
    expect(await applySampleMusic(p, style, pick, deps)).toBe(false) // đã đúng → giữ
  })
})

// ───────── Claude viết nội dung theo chủ đề ─────────

const TOPIC_SAMPLE = sampleWith([slot(NEWS), slot(SUB)], { speechRatio: 0.7 })
const REPLY: TopicReply = {
  title: 'Giá vàng hôm nay',
  kicker: 'giá vàng',
  scenes: [
    { part: 'body', voice: 'Giá vàng sáng nay tăng [ … ] triệu mỗi lượng.', text: 'VÀNG TĂNG SỐC [ … ] TRIỆU', visual: 'Cận cảnh thỏi vàng trên bàn cân', sec: 4 },
    { part: 'body', voice: 'Người dân xếp hàng dài trước tiệm vàng.', text: '', visual: 'Hàng người trước tiệm vàng', sec: 5 },
    { part: 'cta', voice: 'Theo dõi để cập nhật giá mỗi ngày.', text: 'THEO DÕI NGAY', visual: 'Bảng giá vàng điện tử', sec: 99 },
  ],
  missingFacts: ['Mức tăng giá vàng hôm nay (triệu đồng / lượng)'],
}

describe('nội dung theo khuôn mẫu + chủ đề', () => {
  it('khuôn: tổng giây theo mẫu / người dùng, hook theo nhịp đầu, ô chữ đủ số dòng + nhãn', () => {
    const m = topicMould(TOPIC_SAMPLE, {})
    expect(m.totalSec).toBe(30)
    expect(m.hookSec).toBe(3)
    expect(m.scenes).toBeGreaterThanOrEqual(3)
    expect(m.slots.find((s) => s.role === 'title')).toMatchObject({ timing: 'video', lines: 3, wordsPerLine: 5, uppercase: true, kicker: 'Chấn động' })
    expect(topicMould(TOPIC_SAMPLE, { durationSec: 15 }).totalSec).toBe(15)
  })

  it('câu lệnh: chủ đề là khoá, khuôn ô chữ, box suốt video, không bịa số liệu, có / không thư mục', () => {
    const m = topicMould(TOPIC_SAMPLE, {})
    const p = topicPrompt(TOPIC_SAMPLE, { topic: 'Giá vàng hôm nay', voice: true }, m, ['vang-1.mp4'])
    expect(p).toContain('«Giá vàng hôm nay»')
    expect(p).toContain('3 dòng × ~5 chữ = TỐI ĐA 15 chữ, IN HOA')
    expect(p).toContain('ĐẾM CHỮ')
    expect(p).toContain('GIỮ NGUYÊN suốt video')
    expect(p).toContain('«[…]»')
    expect(p).toContain('vang-1.mp4')
    expect(topicPrompt(TOPIC_SAMPLE, { topic: 'x', voice: false }, m, [])).toMatch(/tạo bằng AI[\s\S]*KHÔNG có lời đọc|KHÔNG có lời đọc[\s\S]*tạo bằng AI/)
  })

  it('dọn câu trả lời: đoạn đầu là hook, giây hợp lý, nhãn in hoa; không lời → bỏ lời đọc', () => {
    const m = topicMould(TOPIC_SAMPLE, {})
    const plan = cleanTopicReply(REPLY, m, { topic: 'Giá vàng', voice: true })
    expect(plan.scenes[0].part).toBe('hook')
    expect(plan.scenes[2].sec).toBe(20)
    expect(plan.kicker).toBe('GIÁ VÀNG')
    expect(cleanTopicReply(REPLY, m, { topic: 'Giá vàng', voice: false }).scenes.every((s) => !s.voice)).toBe(true)
    // mẫu không có nhãn → bỏ nhãn
    expect(cleanTopicReply(REPLY, topicMould(sampleWith([slot(SUB)]), {}), { topic: 'x', voice: true }).kicker).toBe('')
  })

  it('kịch bản Director: mỗi đoạn một phân cảnh, chữ trên màn hình, gợi ý hình, lời đọc; không lời → giữ đúng số giây', () => {
    const m = topicMould(TOPIC_SAMPLE, {})
    const withVoice = parseScript(topicScript(cleanTopicReply(REPLY, m, { topic: 'Giá vàng', voice: true })))
    expect(withVoice).toHaveLength(3)
    expect(withVoice[0].narration).toContain('Giá vàng sáng nay')
    expect(withVoice[0].directives.find((d) => d.type === 'text')?.value).toBe('VÀNG TĂNG SỐC [ … ] TRIỆU')
    expect(withVoice[1].directives.some((d) => d.type === 'note' && d.value.includes('Hàng người'))).toBe(true)
    const silent = parseScript(topicScript(cleanTopicReply(REPLY, m, { topic: 'Giá vàng', voice: false })))
    expect(silent.map((s) => s.fixedSec)).toEqual([4, 5, 20])
    expect(silent.every((s) => !s.narration)).toBe(true)
  })

  it('Claude (giả): gửi chủ đề + khuôn, đọc đúng JSON, tính chi phí; chưa nhập chủ đề → lỗi', async () => {
    const f = fakeClaude(() => ({ content: [{ type: 'text', text: JSON.stringify(REPLY) }], usage: { input_tokens: 2000, output_tokens: 800 } }))
    setClaudeFactory(f.factory)
    const meter = new UsageMeter()
    const plan = await writeTopicPlan(TOPIC_SAMPLE, { topic: 'Giá vàng hôm nay', details: 'SJC 152,5 triệu', voice: true }, [], { apiKey: 'sk-test', model: 'claude-opus-5-5', meter })
    expect(plan.title).toBe('Giá vàng hôm nay')
    expect(plan.missingFacts).toHaveLength(1)
    expect(meter.totals.usd).toBeGreaterThan(0)
    const sent = JSON.stringify(f.requests[0].body.messages)
    expect(sent).toContain('Giá vàng hôm nay')
    expect(sent).toContain('SJC 152,5 triệu')
    await expect(writeTopicPlan(TOPIC_SAMPLE, { topic: '  ', voice: true }, [], { apiKey: 'k', model: 'm' })).rejects.toThrow(/chủ đề/)
  })
})

// ───────── nguồn AI có trần + planner theo chủ đề ─────────

function fakeSource(id: string, source: FootageClient['source']): FootageClient & { calls: number } {
  const c = {
    id,
    source,
    calls: 0,
    supports: () => true,
    generate: async (req: FootageRequest): Promise<GeneratedFootage | null> => {
      c.calls++
      return { path: `/ai/${id}-${c.calls}.mp4`, provider: id, prompt: req.prompt } as GeneratedFootage
    },
  }
  return c
}
const req = (prompt: string): FootageRequest => ({ prompt, keywords: [], kind: 'video', width: 1080, height: 1920, aspect: '9:16', durationSec: 5, outDir: '/tmp', variant: 0, stylePrompt: '' })

describe('nguồn AI có trần', () => {
  it('chỉ nguồn AI (bỏ stock), tạo tối đa N cảnh rồi dùng lại cảnh đã tạo (cùng mô tả trước)', async () => {
    const sd = fakeSource('seedance:x', 'ai-video')
    const stock = fakeSource('pexels', 'stock' as FootageClient['source'])
    const chain = cappedAiFootage([stock, sd], 2)
    expect(chain.map((c) => c.id)).toEqual(['seedance:x', 'ai-reuse'])
    const run = async (prompt: string): Promise<GeneratedFootage | null> => {
      for (const c of chain) {
        const g = await c.generate(req(prompt))
        if (g) return g
      }
      return null
    }
    const a = await run('thỏi vàng')
    const b = await run('tiệm vàng')
    const c = await run('tiệm vàng') // chạm trần → dùng lại cảnh cùng mô tả
    const d = await run('bảng giá') // chạm trần → dùng lại lần lượt
    expect(sd.calls).toBe(2)
    expect(stock.calls).toBe(0)
    expect(c?.path).toBe(b?.path)
    expect([a?.path, b?.path]).toContain(d?.path)
    expect(cappedAiFootage([stock], 3)).toEqual([])
  })

  it('trần 1 cảnh AI: lượt tạo dành cho bước không có media; bước có media gần đúng dùng media đó, không mượn cảnh AI của bước khác', async () => {
    const wash = assetFromProbe('/x/C5008.MP4', 'video', { duration: 20 * US, hasAudio: false, hasVideo: true, width: 1080, height: 1920 })
    wash.description = 'đôi tay vo gạo trong thau nước, nước đục'
    wash.tags = ['vo gạo', 'gạo', 'rửa gạo']
    const scene = (id: string, i: number, visual: string, keywords: string[]): Scene => ({ id, index: i, narration: visual, visual, keywords, directives: [], start: i * 4 * US, duration: 4 * US, timingSource: 'estimated' })
    const scenes = [scene('wash', 0, 'Cận cảnh đôi tay vo gạo trong lòng nồi Magic', ['vo gạo', 'gạo']), scene('cook', 1, 'Nắp nồi cơm bật mở, hơi nóng bốc lên trên cơm chín', ['nồi cơm', 'cơm chín'])]
    const style = { ...BASE, pacing: { ...BASE.pacing, avgShotSec: 4, minShotSec: 1, maxShotSec: 6 } }
    const pl = new VisualPlanner({ style, scenes, assets: [wash], aspect: '9:16', width: 1080, height: 1920, genDir: '/tmp', genEnabled: true, runId: 'r', seed: 1, needsFootage: new Map([[0, true], [1, true]]) })
    const shots = [...pl.planInterval(0, 0, 4 * US), ...pl.planInterval(1, 4 * US, 8 * US)]
    expect(shots.every((x) => x.footageKey)).toBe(true) // Claude nói cả 2 bước thiếu cảnh
    expect(shots[0].fallback?.asset.id).toBe(wash.id)
    expect(shots.find((x) => x.sceneIdx === 1)?.fallback).toBeUndefined()
    const sd = fakeSource('seedance:x', 'ai-video')
    const footage = cappedAiFootage([sd], 1)
    const probe = async (path: string): Promise<ProbeResult> => ({ path, kind: 'video', meta: { duration: 5 * US, hasAudio: false, hasVideo: true, width: 1080, height: 1920 } })
    await pl.runJobs({ llm: null, asr: null, tts: null, footage }, probe, (p) => p, { warn: () => undefined, progress: () => undefined })
    expect(sd.calls).toBe(1)
    const clips = pl.clipsFor(shots)
    const assetOf = (c: (typeof clips)[number]): string => ('assetId' in c ? c.assetId : '')
    const byScene = (id: string): string[] => clips.filter((c) => c.sceneId === id).map(assetOf)
    const aiAsset = clips.find((c) => c.sceneId === 'cook')
    expect(byScene('wash')).toEqual([wash.id]) // không mượn cảnh nồi cơm AI cho bước vo gạo
    expect(byScene('cook').length).toBe(1)
    expect(assetOf(aiAsset!)).not.toBe(wash.id) // lượt AI dành cho bước không có media
  })

  it('nguồn lỗi không tính vào trần', async () => {
    let n = 0
    const flaky: FootageClient = { id: 'seedance:y', source: 'ai-video', supports: () => true, generate: async (r) => (++n === 1 ? Promise.reject(new Error('quá tải')) : ({ path: `/ai/${n}.mp4`, provider: 'seedance', prompt: r.prompt } as GeneratedFootage)) }
    const [w] = cappedAiFootage([flaky], 1)
    await expect(w.generate(req('a'))).rejects.toThrow('quá tải')
    expect((await w.generate(req('a')))?.path).toBe('/ai/2.mp4')
    expect(await w.generate(req('b'))).toBeNull()
  })

  it('planner nhận chủ đề làm khoá chọn hình', async () => {
    let sent = ''
    let system = ''
    const llm: LlmClient = {
      id: 'fake',
      json: async <T,>(o: { system: string; prompt: string }): Promise<T> => {
        sent = o.prompt
        system = o.system
        return { scenes: [], musicMood: '' } as T
      },
    }
    await planWithLlm(llm, parseScript('Câu một.'), [], BASE, '9:16', undefined, { topic: 'Giá vàng hôm nay' })
    expect(JSON.parse(sent).topic).toBe('Giá vàng hôm nay')
    expect(system).toContain('"topic"')
  })
})

/** kiểu chữ dùng trong test phải hợp lệ */
it('kiểu chữ học được hợp lệ theo schema dự án', () => {
  const st: TextStyle = refineTextStyle(BASE.text.titles.style, NEWS)
  expect(EditingStyleSchema.shape.text.shape.titles.shape.style.safeParse(st).success).toBe(true)
})
