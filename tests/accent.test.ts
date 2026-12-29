import { describe, expect, it } from 'vitest'
import { ACCENTS, accentOf } from '@shared/accent'
import { AppSettingsSchema, DEFAULT_SETTINGS } from '@shared/schema/settings'
import { dirtyTabs, searchSettings } from '@shared/settings-index'

const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const light = (c: number[]): number => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: number[], b: number[]): number => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05)

describe('Màu nhấn (0.18)', () => {
  it.each(ACCENTS.map((a) => [a.name, a] as const))('%s: chữ trên nút chính và chữ màu nhấn trên kính tối đều đọc rõ', (_n, a) => {
    for (const c of [a.key, a.say, a.top, a.low, a.on]) expect(c).toMatch(/^#[0-9a-f]{6}$/)
    // chữ nằm giữa thân nút, nơi hai màu trên dưới đã hoà vào nhau
    const [top, low] = [rgb(a.top), rgb(a.low)]
    for (const k of [0.35, 0.5, 0.65]) expect(contrast(rgb(a.on), top.map((v, i) => v + (low[i] - v) * k)), `${a.name} ${k}`).toBeGreaterThan(4.5)
    // chỗ sáng nhất của kính là viên đang chọn: chữ cần 4.5, nét và hình cần 3
    expect(contrast(rgb(a.say), [66, 66, 71])).toBeGreaterThan(4.5)
    expect(contrast(rgb(a.key), [66, 66, 71])).toBeGreaterThan(3)
  })

  it('không trùng mã, chưa chọn hoặc gặp màu lạ thì dùng màu đầu', () => {
    expect(new Set(ACCENTS.map((a) => a.id)).size).toBe(ACCENTS.length)
    for (const x of [undefined, null, '', 'tím']) expect(accentOf(x)).toBe(ACCENTS[0])
    expect(accentOf('orange').name).toBe('Cam')
  })

  it('màu lạ không làm hỏng cả file cài đặt; chọn lại đúng màu đang dùng thì không tính là thay đổi', () => {
    expect(AppSettingsSchema.parse({ ...DEFAULT_SETTINGS, look: { accent: 'màu của bản sau' } }).look).toEqual({ accent: 'màu của bản sau' })
    expect(dirtyTabs(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, look: { accent: ACCENTS[0].id } }, {}).size).toBe(0)
    expect([...dirtyTabs(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS, look: { accent: 'cyan' } }, {})]).toEqual(['general'])
    expect(searchSettings('mau nhan')).toEqual(new Set(['look']))
    expect(searchSettings('giao dien')!.has('look')).toBe(true)
  })
})
