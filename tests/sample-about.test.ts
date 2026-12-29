/** (0.17) học clip mẫu: app tự nhận ra dạng video, chủ đề, tên ngắn, khung làm bìa, tiếng động nhiều hay ít */
import { describe, expect, it } from 'vitest'
import { styleLine, type CapcutStyle, type SampleAbout } from '@shared/capcut-style'
import { emptyCommand, targetOf, withPick } from '@shared/command'
import { sampleAbout, type AboutInput } from '../src/main/sample/about'

const see = (over: object = {}): AboutInput['see'] => ({ about: { form: 'voice', subject: 'knowledge', name: 'Cảnh báo bình gas', coverSec: 2.4 }, stickers: 'none', sfx: [{ trigger: 'cut' }], texts: [{ role: 'title' }], ...over }) as unknown as AboutInput['see']
const input = (over: Partial<AboutInput> = {}): AboutInput => ({ title: 'Đừng bao giờ chủ quan khi dùng bình gas, một phút lơ là có thể trả giá', sec: 30, heard: true, speechRatio: 0.7, sounds: 3, see: see(), ...over })

describe('clip mẫu thuộc dạng nào', () => {
  it('không có lời là video nhạc và chữ; có lời thì tin mắt Claude vì lời đó có khi là lời bài hát', () => {
    expect(sampleAbout(input()).form).toBe('voice')
    expect(sampleAbout(input({ speechRatio: 0.02 })).form).toBe('text')
    // (0.18) không lời mà trên hình cũng không có câu chữ nào: video chỉ có nhạc
    expect(sampleAbout(input({ speechRatio: 0.02, see: see({ texts: [] }) })).form).toBe('music')
    expect(sampleAbout(input({ speechRatio: 0.02, see: see({ about: { form: 'music', subject: 'beauty', name: 'Da mịn', coverSec: 1 } }) })).form).toBe('music')
    expect(sampleAbout(input({ speechRatio: 0.02, see: null })).form).toBe('text')
    expect(sampleAbout(input({ speechRatio: 0.6, see: see({ about: { form: 'text', subject: 'beauty', name: 'Tóc', coverSec: 1 } }) })).form).toBe('text')
    expect(sampleAbout(input({ see: see({ about: { form: 'live', subject: 'knowledge', name: 'Tư vấn bếp', coverSec: 1 } }) })).form).toBe('live')
  })
  it('chưa có Claude: đoán từ số đo và tên clip; máy chưa nghe được lời thì để trống, không đoán bừa', () => {
    expect(sampleAbout(input({ see: null }))).toMatchObject({ form: 'voice', subject: 'knowledge', name: 'Đừng bao giờ chủ quan khi dùng', coverSec: 1.2 })
    expect(sampleAbout(input({ see: null, heard: false, title: 'Cách sấy tóc phồng cả ngày' }))).toEqual({ subject: 'beauty', name: 'Cách sấy tóc phồng cả ngày', coverSec: 1.2, sfx: 'few' })
  })
  it('khung làm bìa nằm trong clip; tên bỏ dấu ngoặc, không dài quá một hàng', () => {
    expect(sampleAbout(input({ sec: 6, see: see({ about: { form: 'voice', subject: 'knowledge', name: '«Cảnh báo bình gas»', coverSec: 44 } }) }))).toMatchObject({ name: 'Cảnh báo bình gas', coverSec: 5.7 })
    expect(sampleAbout(input({ sec: 0.2, see: null })).coverSec).toBe(0)
    expect(sampleAbout(input({ see: see({ about: undefined }) })).name).toBe('Đừng bao giờ chủ quan khi dùng')
    expect(sampleAbout(input({ title: 'x'.repeat(90), see: null })).name.length).toBeLessThanOrEqual(31)
  })
  it('tiếng động: không, ít, nhiều; một hai tiếng lạc mà Claude không thấy chỗ nào cần thì coi như không có', () => {
    const at = (sounds: number, sfx: unknown[] = [{}]): string => sampleAbout(input({ sounds, see: see({ sfx }) })).sfx
    expect([at(0), at(3), at(8)]).toEqual(['none', 'few', 'many'])
    expect([at(1, []), at(4, [])]).toEqual(['none', 'few'])
    expect(sampleAbout(input({ see: see({ stickers: 'few' }) })).stickers).toBe(true)
  })
})

describe('học xong dùng luôn', () => {
  const style = (a: Partial<SampleAbout>): CapcutStyle => ({ id: 'cc_9', name: a.name ?? 'Tóc phồng', kind: a.subject ?? 'beauty', from: ['x'], link: 'https://www.tiktok.com/@a/video/1', createdAt: '2026-12-28', shotSec: 1.2, transPerMin: 0, transitions: [], music: [], ...(a.form ? { form: a.form } : {}) })
  it('chọn mẫu nhạc và chữ thì màn soạn đổi sang dạng đó; mẫu học từ bản cũ chưa biết dạng nào thì giữ dạng đang chọn', () => {
    const list = [style({ form: 'text' })]
    const d = withPick(emptyCommand(), 'cc_9', list)
    expect([d.pick, d.mode, targetOf(d.pick, list, d.mode).kind]).toEqual(['cc_9', 'text', 'beauty'])
    expect(withPick({ ...emptyCommand(), mode: 'live' }, 'cc_9', [style({})]).mode).toBe('live')
    expect(styleLine(list[0])).toMatch(/nhạc và chữ/i)
  })
})
