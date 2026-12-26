/** (0.11) kịch bản tự viết, lệnh «AI viết / Tự viết», học mẫu từ video */
import { describe, expect, it } from 'vitest'
import { CapcutStyleSchema } from '@shared/capcut-style'
import { buildCommand, commandProblems, emptyCommand, needsClaude, sizeOf, targetOf, type CommandDraft } from '@shared/command'
import { TemplateJobSchema } from '@shared/templates/job'
import { parseScript, scriptText } from '@shared/templates/own-script'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import type { EditingStyle } from '@shared/schema/style'
import { styleFromSample } from '../src/main/capcut/from-sample'

const FULL = `Mở đầu: Sấy mãi mà tóc vẫn xẹp?

Bước 1: Sấy ngược chân tóc
Cúi đầu, sấy từ gốc cho chân tóc phồng lên.

Bước 2: Khoá nếp
Chuyển sang gió mát mười giây cuối.

Kết: Lưu lại để mai thử nhé.`

describe('đọc kịch bản tự viết', () => {
  it('có nhãn: bỏ nhãn khỏi lời đọc, giữ nguyên chữ', () => {
    expect(parseScript(FULL)).toEqual({
      hook: 'Sấy mãi mà tóc vẫn xẹp?',
      hookTitle: '',
      points: [
        { label: 'Bước 1', title: 'Sấy ngược chân tóc', say: 'Cúi đầu, sấy từ gốc cho chân tóc phồng lên.' },
        { label: 'Bước 2', title: 'Khoá nếp', say: 'Chuyển sang gió mát mười giây cuối.' },
      ],
      ending: 'Lưu lại để mai thử nhé.',
    })
  })
  it('không nhãn: đoạn đầu mở đầu, câu mời cuối là lời kết, tít tự rút', () => {
    const s = parseScript('Đồ chiên lúc nào cũng khô?\nĐừng xếp chồng khoai lên nhau.\nXịt một lớp dầu mỏng trước khi chiên.\nLưu lại để lần sau làm nhé.')!
    expect(s.points.map((p) => p.say)).toEqual(['Đừng xếp chồng khoai lên nhau.', 'Xịt một lớp dầu mỏng trước khi chiên.'])
    expect(s.points.every((p) => p.auto)).toBe(true)
    expect(s.ending).toBe('Lưu lại để lần sau làm nhé.')
  })
  it('dán liền một đoạn: chia theo câu, không mất chữ nào', () => {
    const text = 'Tóc bạn hay xẹp? ' + 'Cúi đầu xuống rồi sấy từ gốc lên cho phồng. '.repeat(12).trim()
    const s = parseScript(text)!
    expect(s.hook).toBe('Tóc bạn hay xẹp?')
    expect([s.hook, ...s.points.map((p) => p.say), s.ending].filter(Boolean).join(' ')).toBe(text)
  })
  it('nhiều hơn 7 đoạn thì gộp, vẫn đủ chữ', () => {
    const blocks = Array.from({ length: 12 }, (_, i) => `Đoạn thứ ${i} nói một việc khác nhau.`)
    const s = parseScript(blocks.join('\n\n'))!
    expect(s.points.length).toBeLessThanOrEqual(7)
    const all = [s.hook, ...s.points.map((p) => p.say), s.ending].join(' ')
    for (const b of blocks) expect(all).toContain(b)
  })
  it('số thập phân, giá tiền không bị cắt giữa chừng', () => {
    const s = parseScript('Máy này mạnh cỡ nào? Gió 22.5 m/s, giá 1.290.000 đồng. Sấy khô trong năm phút.')!
    expect([s.hook, ...s.points.map((p) => p.say)].join(' ')).toContain('22.5 m/s, giá 1.290.000 đồng.')
  })
  it('chưa đủ thì null', () => {
    for (const t of ['', '   ', 'Chỉ có một câu.', 'Mở đầu: có mỗi mở đầu']) expect(parseScript(t)).toBeNull()
  })
  it('đưa kịch bản AI viết ra ô sửa rồi đọc lại: như cũ', () => {
    const s = parseScript(FULL)!
    expect(parseScript(scriptText(s))).toEqual(s)
    const titled = { hook: 'Sấy mãi vẫn xẹp?', hookTitle: 'Tóc xẹp vì sấy sai', points: [{ label: 'Bí quyết 1', title: 'Sấy ngược', say: 'Cúi đầu xuống.' }, { title: 'Gió mát', say: 'Mười giây cuối.' }], ending: 'Thử nhé.' }
    expect(parseScript(scriptText(titled))).toEqual({ ...titled, points: [titled.points[0], { label: 'Ý 2', ...titled.points[1] }] })
  })
})

describe('lệnh: AI viết hoặc tự viết', () => {
  const d: CommandDraft = { ...emptyCommand(), folders: ['D:/s'], voice: { type: 'capcut' } }
  const kt = targetOf('knowledge', [])
  const news = targetOf('news', [])
  const job = (x: CommandDraft, to = kt) => TemplateJobSchema.parse(buildCommand(x, to, { capcut: true })).template.params
  it('AI viết: chủ đề và cách viết đi riêng', () => {
    const x = { ...d, topic: '3 lỗi khiến đồ chiên bị khô', text: 'nói gần gũi, video 30s, làm 2 video' }
    expect(job(x)).toMatchObject({ topic: '3 lỗi khiến đồ chiên bị khô', notes: x.text, durationSec: 30, points: [], illustrate: 'off', missing: 'card' })
    expect(sizeOf(x, 'knowledge')).toEqual({ sec: 30, count: 2 })
    expect(commandProblems(x, kt)).toEqual([])
    expect(needsClaude(x)).toBe(true)
    expect(job({ ...x, images: 'each' })).toMatchObject({ illustrate: 'each' })
  })
  it('tự viết: giữ nguyên lời, không cần Claude', () => {
    const x: CommandDraft = { ...d, script: 'own', own: FULL, topic: 'chủ đề cũ', text: '' }
    expect(job(x)).toMatchObject({ hook: 'Sấy mãi mà tóc vẫn xẹp?', points: [{ title: 'Sấy ngược chân tóc' }, { title: 'Khoá nếp' }], ending: 'Lưu lại để mai thử nhé.' })
    expect(needsClaude(x)).toBe(false)
    expect(commandProblems({ ...x, own: '' }, kt)).toEqual(['Dán hoặc viết kịch bản.'])
    expect(commandProblems({ ...x, own: 'Có mỗi một câu.' }, kt)[0]).toContain('ít nhất một đoạn')
    expect(commandProblems({ ...x, own: 'dài quá. '.repeat(400) }, kt)[0]).toContain('dài quá')
  })
  it('Thời sự: câu mở đầu nguyên văn, cách viết thành ghi chú; tự viết thì đọc hết bài', () => {
    expect(job({ ...d, topic: 'Mưa lớn gây ngập', text: 'giọng nghiêm túc' }, news)).toMatchObject({ hook: { text: 'Mưa lớn gây ngập' }, notes: 'giọng nghiêm túc', body: { ai: true } })
    expect(job({ ...d, script: 'own', own: FULL }, news)).toMatchObject({ hook: { text: 'Sấy mãi mà tóc vẫn xẹp?' }, body: { form: 'voice', ai: false, narration: 'Cúi đầu, sấy từ gốc cho chân tóc phồng lên. Chuyển sang gió mát mười giây cuối. Lưu lại để mai thử nhé.' } })
  })
})

describe('học mẫu từ video', () => {
  const base = BUILTIN_STYLES[0]
  const text = (role: 'title' | 'subtitle', timing: 'hook' | 'scene' | 'speech', y: number) => ({
    role,
    timing,
    font: { seen: 'Anton', family: 'Anton', source: 'bundled' as const },
    style: { ...base.text.titles.style, fontFamily: 'Anton, Impact', fontSize: 118, fontWeight: 700, color: '#FFE600', uppercase: true, stroke: { color: '#000000', width: 11.8 } },
    position: 'top' as const,
    animIn: 'pop' as const,
    animInSec: 0.2,
    animOut: 'none' as const,
    animOutSec: 0,
    highlight: 'none' as const,
    note: '',
    layout: { x: 0.5, y, maxWidth: 0.8, align: 'center' as const },
  })
  const style = {
    ...base,
    rules: ['Mở đầu bằng câu hỏi', 'Cắt theo nhịp'],
    sample: {
      v: 1,
      createdAt: '',
      summary: 'Nhanh, vui',
      sources: [],
      texts: [text('title', 'hook', 0.2), text('subtitle', 'speech', 0.8)],
      music: { present: true, bpm: 120, energy: 0.8, brightness: 0.5, mood: '', query: '', cutsOnBeat: 0.5, underVoiceDb: 12, choice: 'match-free' },
      pacing: { medianShotSec: 1.25, shotCount: 25 },
      transitions: [{ type: 'none', durationSec: 0, share: 0.75 }, { type: 'fade', durationSec: 0.3, share: 0.25 }],
      zoom: { punchIn: false, slowZoom: false, shake: false },
      color: { stats: null, look: 'none' },
      loudnessLufs: -14,
      assets: [],
      costUsd: 0.3,
    },
  } as unknown as EditingStyle
  const lib = { transitions: [{ id: '6724845717472416269', name: 'Kết hợp', durationUs: 466_666, uses: 3, material: {} }], textIn: [{ id: '7229621702668325378', name: 'Bật lên', durationUs: 500_000, uses: 2, material: {} }] }
  const deps = { library: lib, font: (css: string) => (css.startsWith('Anton') ? 'C:/f/Anton.ttf' : null) }
  const counts = { cuts: 24, dissolves: 2, flashes: 0, sec: 30 }
  it('đổi sang thang CapCut: nhịp, chuyển cảnh trong kho, cỡ chữ, vị trí, độ to nhạc, cách kể', () => {
    const s = styleFromSample({ style, counts, usedClaude: true }, deps)
    expect(s).toMatchObject({ shotSec: 1.25, transPerMin: 12, transitions: [{ id: '6724845717472416269' }], musicVolume: 0.25, music: [], guide: ['Nhanh, vui', 'Mở đầu bằng câu hỏi', 'Cắt theo nhịp'] })
    expect(s.hook).toEqual({ font: 'C:/f/Anton.ttf', size: 20, color: '#FFE600', stroke: { color: '#000000', width: 0.1 }, upper: true, y: 0.6, anim: { id: '7229621702668325378', name: 'Bật lên' } })
    expect(s.title).toEqual(s.hook)
    expect(s.sub?.y).toBe(-0.6)
    expect(CapcutStyleSchema.safeParse({ id: 'cc_x', name: 'x', kind: 'knowledge', from: ['x'], createdAt: '', ...s }).success).toBe(true)
  })
  it('(0.13) giữ cái chất của mẫu: không khí nhạc, tít nằm trong hộp, nhịp riêng của 3 giây đầu', () => {
    const sample = style.sample!
    const s = styleFromSample({ style, counts, usedClaude: true }, deps)
    expect([s.mood, s.boxed, s.hookShotSec]).toEqual([undefined, false, undefined])
    const boxed = { ...sample, texts: [{ ...sample.texts[0], kicker: 'CẢNH BÁO' }, sample.texts[1]], music: { ...sample.music!, mood: 'dramatic', underVoiceDb: 26 }, pacing: { ...sample.pacing, hookShotSec: 0.8 } } as typeof sample
    expect(styleFromSample({ style: { ...style, sample: boxed }, counts, usedClaude: true }, deps)).toMatchObject({ mood: 'dramatic', boxed: true, hookShotSec: 0.8, musicVolume: 0.05 })
    // chưa có Claude thì mood chỉ là đoán từ số đo, không nhận
    expect(styleFromSample({ style: { ...style, sample: boxed }, counts, usedClaude: false }, deps).mood).toBeUndefined()
  })
  it('chưa có Claude: không nhận quy tắc của mẫu nền làm cách kể; chuyển động mạnh bị đo thành hoà tan không tính là chuyển cảnh', () => {
    const plain = { ...style, sample: { ...style.sample!, texts: [], transitions: [{ type: 'fade' as const, durationSec: 0.3, share: 1 }] } }
    const s = styleFromSample({ style: plain, counts: { ...counts, dissolves: 14 }, usedClaude: false }, { library: { transitions: [], textIn: [] }, font: () => null })
    expect(s.guide).toBeUndefined()
    expect(s).toMatchObject({ shotSec: 1.25, transPerMin: 0, transitions: [] })
    expect(s.hook).toBeUndefined()
  })
})
