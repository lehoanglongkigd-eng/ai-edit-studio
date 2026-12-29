/** (0.18) mẫu có sẵn: đủ thứ để dựng, chọn mẫu nào ra đúng dạng video đó, tự đặt tên mẫu đã học */
import { describe, expect, it } from 'vitest'
import { BOX_TONES } from '@shared/box-tones'
import { CapcutStyleSchema, freeName, isLearnLink, linkIn, NAME_MAX, styleLine, tidyName, type CapcutStyle } from '@shared/capcut-style'
import { buildCommand, coverOf, draftOfJob, emptyCommand, pickOf, targetOf, vibeHints, withPick, type CommandDraft } from '@shared/command'
import { FONT_CATALOG } from '@shared/fonts'
import { TransitionTypeSchema } from '@shared/schema/project'
import { TemplateJobSchema, type TemplateJobInput } from '@shared/templates/job'
import { PRESETS, presetOf, styleById } from '@shared/templates/presets'
import { jobTitle } from '@shared/templates/progress'
import { READY } from '@shared/templates/say'

const draft = (over: Partial<CommandDraft>): CommandDraft => ({ ...emptyCommand(), folders: ['/s'], topic: '3 cách gấp áo', voice: { type: 'system', voice: '', rate: 1 }, ...over })
const mine = (over: Partial<CapcutStyle>): CapcutStyle => CapcutStyleSchema.parse({ id: 'cc_1', name: 'Mẫu', kind: 'knowledge', from: ['clip'], createdAt: '2026-12-01', shotSec: 2, transPerMin: 4, transitions: [], music: [], guide: ['Mở bằng câu hỏi.'], ...over })

describe('mẫu có sẵn', () => {
  it('mã, tên không trùng nhau; mẫu nào cũng đọc lại được y nguyên', () => {
    expect(new Set([...PRESETS.map((x) => x.id), ...READY.map((x) => x.id)]).size).toBe(PRESETS.length + READY.length)
    expect(new Set([...PRESETS.map((x) => x.name), ...READY.map((x) => x.name)]).size).toBe(PRESETS.length + READY.length)
    for (const p of PRESETS) {
      expect(CapcutStyleSchema.parse(p.style), p.name).toEqual(p.style)
      expect(p.style.form, p.name).toBe(p.form)
    }
  })
  it('mỗi mẫu có cách kể riêng, phông có trong app, chuyển cảnh có thật, có hình vẽ', () => {
    const fonts = new Set(FONT_CATALOG.map((f) => f.id))
    for (const { name, style, art, tint, note, say } of PRESETS) {
      expect(style.guide?.length, name).toBeGreaterThanOrEqual(3)
      for (const m of style.moves ?? []) expect(TransitionTypeSchema.safeParse(m).success, `${name}: ${m}`).toBe(true)
      for (const l of [style.hook, style.title, style.sub]) if (l?.css) expect(fonts.has(l.css.id), `${name}: ${l.css.id}`).toBe(true)
      expect(art, name).toMatch(/^M[\d\s.,a-zA-Z-]+$/)
      expect(tint.every((c) => /^#[0-9a-f]{6}$/.test(c)), name).toBe(true)
      expect(name.length, name).toBeLessThanOrEqual(22)
      expect(note.endsWith('.') && say.length > 3, name).toBe(true)
    }
    const guides = PRESETS.map((x) => x.style.guide!.join())
    expect(new Set(guides).size).toBe(guides.length)
  })
  it('chọn mẫu nào thì ra đúng dạng video của mẫu đó, đổi dạng thì về mẫu gốc gần nhất', () => {
    const film = withPick(draft({}), 'nsv_can-canh', [])
    expect(film.mode).toBe('music')
    expect(targetOf(film.pick, [], film.mode)).toMatchObject({ kind: 'knowledge', label: 'Phim sản phẩm' })
    // đang ở mẫu chỉ nhạc mà gạt về có giọng đọc: không có mẫu đó nữa, về mẫu gốc của nó; gạt lại là thấy đúng mẫu cũ
    expect(pickOf('nsv_can-canh', [], 'voice')).toBe('knowledge')
    expect(pickOf('nsv_bat-nhip', [], 'voice')).toBe('beauty')
    expect(pickOf('nsv_can-canh', [], 'music')).toBe('nsv_can-canh')
    expect(pickOf('nsv_canh-bao', [], 'music')).toBe('beauty')
    expect(pickOf('nsv_canh-bao', [], 'text')).toBe('nsv_canh-bao')
    // từ mẫu chỉ nhạc bấm sang Thời sự thì phải thành video có giọng đọc
    expect(withPick(film, 'news', [])).toMatchObject({ pick: 'news', mode: 'voice' })
    expect(withPick(draft({}), 'nsv_meo-nhanh', []).mode).toBe('text')
    // mã lạ, mẫu đã xoá: về Kiến thức
    expect(pickOf('nsv_khong-co', [], 'voice')).toBe('knowledge')
  })
  it('hộp tít, nhạc, chữ theo đúng mẫu; tên mẫu hiện trong lời báo', () => {
    const d = withPick(draft({}), 'nsv_canh-bao', [])
    const to = targetOf(d.pick, [], d.mode)
    expect(coverOf(d, to)).toMatchObject({ look: 'box', paint: BOX_TONES.night })
    expect(vibeHints(d, to).moodNow).toBe('kịch tính')
    const story = withPick(draft({}), 'nsv_ke-chuyen', [])
    expect(coverOf(story, targetOf(story.pick, [], story.mode))).toMatchObject({ look: 'sample', sample: { css: { id: 'lora' } } })
    expect(coverOf(withPick(draft({}), 'nsv_bat-nhip', []), targetOf('nsv_bat-nhip', [], 'music')).look).toBe('none')
  })
  it('gửi đi dựng rồi «Sửa lệnh» thì vẫn là mẫu đó', () => {
    for (const p of PRESETS) {
      const d = withPick(draft({}), p.id, [])
      const job = TemplateJobSchema.parse(buildCommand(d, targetOf(d.pick, [], d.mode), { capcut: true }) as TemplateJobInput)
      expect(job.capcut?.style, p.name).toBe(p.id)
      expect(draftOfJob(job, []), p.name).toMatchObject({ pick: p.id, mode: p.form })
      expect(jobTitle(job), p.name).toBe('3 cách gấp áo')
    }
  })
  it('mẫu người dùng tự dạy luôn thắng mẫu có sẵn cùng mã', () => {
    const own = mine({ id: PRESETS[0].id, name: 'Của tôi' })
    expect(styleById(PRESETS[0].id, [own])?.name).toBe('Của tôi')
    expect(styleById(PRESETS[0].id, [])?.name).toBe(PRESETS[0].name)
    expect(presetOf('knowledge')).toBeUndefined()
  })
  it('câu tả mẫu: bỏ được phần nói dạng video vì ngăn đã nói rồi', () => {
    expect(styleLine(PRESETS[0].style)).toMatch(/^Có giọng đọc\./)
    expect(styleLine(PRESETS[0].style, false)).toMatch(/^Cắt|^Nhịp/)
  })
})

describe('tự đặt tên mẫu', () => {
  const long = 'Đừng bao giờ chủ quan khi dùng bình gas, một phút lơ là có t'
  it('mẫu cũ mang nguyên tên video thì gọi theo loại video', () => {
    const name = (guide: string[], from = [`${long}hể trả giá`]): string => tidyName(mine({ name: long, from, guide }))
    expect(name(['Video tin tức pháp luật / an toàn dạng dọc của Thư Viện Pháp Luật: mở bằng tít'])).toBe('Tin tức pháp luật')
    expect(name(['Clip quảng cáo máy sấy tóc, cắt nhanh theo nhạc'])).toBe('Quảng cáo máy sấy tóc')
    // không đọc ra loại video thì rút gọn tên, vẫn trong hạn
    const short = name(['Mở: hỏi thẳng người xem'])
    expect(short.length).toBeLessThanOrEqual(NAME_MAX)
    expect(short).toMatch(/^Đừng bao giờ/)
  })
  it('tên gọn sẵn, tên người dùng tự đặt, mẫu học từ dự án CapCut thì để yên', () => {
    expect(tidyName(mine({ name: 'Cảnh báo bình gas' }))).toBe('Cảnh báo bình gas')
    expect(tidyName(mine({ name: long, from: [long], named: true }))).toBe(long)
    expect(tidyName(mine({ name: 'Dự án có cái tên rất dài do người dùng đặt', from: ['Dự án có cái tên rất dài do người dùng đặt'], guide: undefined }))).toBe('Dự án có cái tên rất dài do người dùng đặt')
  })
  it('trùng tên thì thêm số', () => {
    expect(freeName('Cảnh báo kịch tính', ['Mẹo bếp vui'])).toBe('Cảnh báo kịch tính')
    expect(freeName('Cảnh báo kịch tính', ['cảnh báo KỊCH TÍNH', 'Cảnh báo kịch tính 2'])).toBe('Cảnh báo kịch tính 3')
  })
})

describe('link học được', () => {
  it('nhận TikTok, YouTube, mẫu CapCut, kể cả khi chép kèm lời giới thiệu', () => {
    for (const s of ['https://www.tiktok.com/@a/video/123', 'https://vt.tiktok.com/ZS123/', 'https://youtu.be/abc', 'https://www.youtube.com/shorts/abc', 'https://www.capcut.com/template-detail/ten-mau/7637186381625937159', 'https://www.capcut.com/vi-vn/template-detail/7637186381625937159', 'https://www.capcut.com/t/Zs8abc/']) expect(isLearnLink(s), s).toBe(true)
    for (const s of ['https://www.facebook.com/x', 'https://capcut.com.la.ru/t/abc', 'https://www.capcut.com/explore/beauty', 'ftp://x', 'cà phê']) expect(isLearnLink(s), s).toBe(false)
    expect(linkIn('Xem mẫu này nhé https://www.capcut.com/t/Zs8abc/ hay lắm')).toBe('https://www.capcut.com/t/Zs8abc/')
    expect(linkIn('  youtu.be/abc ')).toBe('youtu.be/abc')
  })
})
