/**
 * VBEE TỐI ĐA: danh sách giọng từ tài khoản (phân trang, giọng riêng, tên / vùng miền), đo đặc điểm giọng từ file nghe mẫu
 * (cao độ, sinh động, độ sáng) → «ngọt, trẻ» / «giống giọng file», mốc từng chữ từ whisper giữ đúng chính tả câu gốc.
 * fetch giả + tín hiệu tổng hợp — không gọi mạng, không cần file thật.
 */
import { describe, expect, it } from 'vitest'
import { isSweet, sweetScore, traitDistance, traitsLabel, type VoiceTraits } from '@shared/voice-match'
import { vbeeChild, vbeeRegion, vbeeStyle } from '@shared/tts-voices'
import { listVbeeVoices, VBEE_VOICES_URL, vbeeVoiceFrom } from '../src/main/ai/providers/vbee-voices'
import { scriptWordTimes } from '../src/main/ai/tts-align'
import { TRAIT_RATE, traitsFromPcm } from '../src/main/media/voice-traits'

/** «giọng» tổng hợp: chuỗi hài âm với cao độ theo thời gian, có khoảng lặng giữa các «câu» */
function voice(f0At: (t: number) => number, sec: number, harmonics: number, rate = TRAIT_RATE): Int16Array {
  const n = Math.round(sec * rate)
  const out = new Int16Array(n)
  let phase = 0
  for (let i = 0; i < n; i++) {
    const t = i / rate
    phase += (2 * Math.PI * f0At(t)) / rate
    const gate = t % 1.5 < 1.2 ? 1 : 0 // 1,2 giây nói, 0,3 giây lặng
    let v = 0
    for (let h = 1; h <= harmonics; h++) v += Math.sin(phase * h) / h
    out[i] = Math.round(gate * 9000 * v)
  }
  return out
}

describe('đo đặc điểm giọng', () => {
  it('cao độ đúng ±3% với giọng nữ và giọng nam (không nhầm quãng tám)', () => {
    const fem = traitsFromPcm(voice(() => 245, 6, 8))
    expect(Math.abs(fem.f0 - 245) / 245).toBeLessThan(0.03)
    const male = traitsFromPcm(voice(() => 118, 6, 12))
    expect(Math.abs(male.f0 - 118) / 118).toBeLessThan(0.03)
    expect(fem.voiced).toBeGreaterThan(0.5)
  })

  it('giọng lên xuống nhiều → «sinh động» hơn giọng đều; nhiều hài âm → sáng hơn', () => {
    const flat = traitsFromPcm(voice(() => 230, 6, 3))
    const lively = traitsFromPcm(voice((t) => 230 * 2 ** ((4 * Math.sin(2 * Math.PI * 0.7 * t)) / 12), 6, 3))
    expect(lively.spread).toBeGreaterThan(flat.spread + 2)
    const dull = traitsFromPcm(voice(() => 230, 4, 1))
    const bright = traitsFromPcm(voice(() => 230, 4, 25))
    expect(bright.brightness).toBeGreaterThan(dull.brightness)
  })

  it('im lặng → không có tiếng', () => {
    expect(traitsFromPcm(new Int16Array(TRAIT_RATE * 2))).toEqual({ f0: 0, spread: 0, brightness: 0, voiced: 0 })
  })
})

describe('ngọt, trẻ / giống giọng file', () => {
  const t = (f0: number, spread = 4, brightness = 0.5): VoiceTraits => ({ f0, spread, brightness, voiced: 0.6 })
  it('giọng nữ cao vừa, sinh động, sáng → ngọt; giọng trầm / đều / the thé → không', () => {
    expect(isSweet(t(265, 5.5, 0.55))).toBe(true)
    expect(isSweet(t(195, 5.5, 0.55))).toBe(false)
    expect(isSweet(t(380, 5, 0.6))).toBe(false)
    expect(sweetScore(t(265, 5.5, 0.55))).toBeGreaterThan(sweetScore(t(265, 1.5, 0.2)))
    expect(traitsLabel(t(265, 5.5, 0.55))).toBe('cao 265 Hz · sinh động · sáng')
  })

  it('số đo thật của giọng Vbee (12/2026): giọng nữ cao, mềm lên đầu; giọng trầm vừa không gắn «ngọt»; giọng trẻ em bị loại', () => {
    const real = {
      ngocLan: { f0: 281.2, spread: 4.28, brightness: 0.13, voiced: 0.67 },
      lanTrinh: { f0: 237.8, spread: 4.99, brightness: 0.186, voiced: 0.59 },
      thaoTrinh44: { f0: 244.4, spread: 4.06, brightness: 0.187, voiced: 0.57 },
      huongGiang: { f0: 231.9, spread: 4.94, brightness: 0.162, voiced: 0.6 },
      ngocHuyen: { f0: 217.7, spread: 5.11, brightness: 0.143, voiced: 0.55 },
      maiPhuong: { f0: 210.1, spread: 4.14, brightness: 0.144, voiced: 0.59 },
    }
    const order = Object.entries(real).sort((a, b) => sweetScore(b[1]) - sweetScore(a[1])).map(([k]) => k)
    expect(order[0]).toBe('ngocLan')
    expect(order.slice(-2)).toEqual(['ngocHuyen', 'maiPhuong'])
    expect([real.ngocLan, real.lanTrinh, real.thaoTrinh44].every(isSweet)).toBe(true)
    expect([real.huongGiang, real.ngocHuyen, real.maiPhuong].some(isSweet)).toBe(false)
    expect(traitsLabel(real.ngocLan)).toBe('cao 281 Hz · vừa · mềm')
    expect(traitsLabel(real.lanTrinh)).toBe('cao vừa 238 Hz · vừa · sáng')
    expect(vbeeChild('hn_female_nganha_child_22k-vc')).toBe(true)
    expect(vbeeChild('hn_female_hermer_stor_48k-fhg')).toBe(false)
  })

  it('khoảng cách: giống y hệt = 0, khác cao độ 1 quãng tám rất xa', () => {
    expect(traitDistance(t(250), t(250))).toBe(0)
    expect(traitDistance(t(250), t(255))).toBeLessThan(traitDistance(t(250), t(210)))
    expect(traitDistance(t(250), t(125))).toBeGreaterThan(5)
  })
})

describe('danh sách giọng Vbee từ tài khoản', () => {
  it('tên / vùng miền / kiểu giọng từ mã', () => {
    expect(vbeeRegion('hue_female_huonggiang_full_48k-fhg')).toBe('trung')
    expect(vbeeStyle('hn_female_hermer_stor_48k-fhg')).toBe('kể chuyện, mềm')
    const v = vbeeVoiceFrom({ code: 'hn_female_hermer_stor_48k-fhg', name: 'HN - Ngọc Lan', gender: 'female', demo: 'https://x/y.mp3', credit_factor: 1 }, 'VBEE')!
    expect(v).toMatchObject({ value: 'hn_female_hermer_stor_48k-fhg', region: 'bac', gender: 'female', demo: 'https://x/y.mp3', realtime: false, ownership: 'VBEE' })
    expect(v.label).toBe('Ngọc Lan — nữ miền bắc · kể chuyện, mềm')
    expect(vbeeVoiceFrom({ code: 'my_clone_01', name: 'SG - Giọng của tôi', gender: 'female' }, 'PERSONAL')?.region).toBe('nam')
    expect(vbeeVoiceFrom({ name: 'không mã' }, 'VBEE')).toBeNull()
  })

  it('phân trang cursor, gửi token + App-Id, gộp giọng riêng + giọng Vbee, bỏ trùng / ngoại ngữ; giọng riêng lỗi thì bỏ qua', async () => {
    const urls: string[] = []
    const heads: Record<string, string>[] = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      urls.push(url)
      heads.push(init.headers as Record<string, string>)
      const q = new URL(url).searchParams
      if (q.get('voiceOwnership') === 'PERSONAL') return new Response(JSON.stringify({ status: 0, message: 'no personal voices' }), { status: 400 })
      const page2 = q.get('cursor') === 'c2'
      const voices = page2
        ? [{ code: 'hn_female_hermer_stor_48k-fhg', name: 'HN - Ngọc Lan', gender: 'female', language_code: 'vi-VN', demo: 'https://d/2.mp3', credit_factor: 1 }, { code: 'en_female_x', name: 'Emma', gender: 'female', language_code: 'en-US' }]
        : [{ code: 'hn_female_ngochuyen_full_48k-fhg', name: 'HN - Ngọc Huyền', gender: 'female', language_code: 'vi-VN', demo: 'https://d/1.mp3', credit_factor: 1 }]
      return new Response(JSON.stringify({ status: 1, result: { voices, pagination: { has_next_page: !page2, next_cursor: page2 ? null : 'c2' } } }), { status: 200 })
    }) as unknown as typeof fetch
    const list = await listVbeeVoices({ token: 'tok', appId: 'app' }, { fetchImpl })
    expect(list.map((v) => v.value)).toEqual(['hn_female_ngochuyen_full_48k-fhg', 'hn_female_hermer_stor_48k-fhg'])
    expect(list[0].realtime).toBe(true)
    expect(urls.every((u) => u.startsWith(`${VBEE_VOICES_URL}?`))).toBe(true)
    expect(new URL(urls[1]).searchParams.get('languageCode')).toBe('vi-VN')
    expect(new URL(urls[2]).searchParams.get('cursor')).toBe('c2')
    expect(heads[1]).toMatchObject({ Authorization: 'Bearer tok', 'App-Id': 'app' })
  })

  it('hai giọng trùng tên (Thảo Trinh) → thêm tần số mẫu vào tên để phân biệt', async () => {
    const fetchImpl = (async (url: string) => {
      if (new URL(url).searchParams.get('voiceOwnership') === 'PERSONAL') return new Response(JSON.stringify({ status: 1, result: { voices: [] } }), { status: 200 })
      const voices = [
        { code: 'sg_female_thaotrinh_full_48k-fhg', name: 'SG - Thảo Trinh', gender: 'female' },
        { code: 'sg_female_thaotrinh_full_44k-phg', name: 'SG - Thảo Trinh', gender: 'female' },
        { code: 'sg_female_lantrinh_vdts_48k-fhg', name: 'SG - Lan Trinh', gender: 'female' },
      ]
      return new Response(JSON.stringify({ status: 1, result: { voices } }), { status: 200 })
    }) as unknown as typeof fetch
    const names = (await listVbeeVoices({ token: 't', appId: 'a' }, { fetchImpl })).map((v) => v.label.split(' — ')[0])
    expect(names).toEqual(['Thảo Trinh (48k)', 'Thảo Trinh (44k)', 'Lan Trinh'])
  })

  it('token sai → báo rõ', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Invalid token' } }), { status: 401 })) as unknown as typeof fetch
    await expect(listVbeeVoices({ token: 'x', appId: 'y' }, { fetchImpl })).rejects.toThrow(/từ chối token \/ App ID/)
  })
})

describe('mốc từng chữ từ whisper', () => {
  const w = (text: string, start: number, end: number) => ({ text, start, end })
  it('giữ chữ câu gốc (dấu, hoa thường), lấy mốc whisper; chữ whisper nghe khác (số) được nội suy', () => {
    const asr = [w('Xả', 0.1, 0.3), w('kho', 0.32, 0.55), w('một', 0.6, 0.75), w('trăm', 0.76, 0.9), w('chín', 0.92, 1.05), w('chín', 1.06, 1.2), w('nghìn', 1.22, 1.4), w('thôi!', 1.45, 1.8)]
    const r = scriptWordTimes('XẢ KHO 199K thôi!', asr)!
    expect(r.map((x) => x.text)).toEqual(['XẢ', 'KHO', '199K', 'thôi!'])
    expect(r[0]).toMatchObject({ start: 0.1, end: 0.3 })
    expect(r[1]).toMatchObject({ start: 0.32, end: 0.55 })
    expect(r[2].start).toBeGreaterThanOrEqual(0.55)
    expect(r[2].end).toBeLessThanOrEqual(1.45)
    expect(r[3]).toMatchObject({ start: 1.45, end: 1.8 })
  })

  it('whisper nghe quá khác → null (để trình gọi chia đều như cũ)', () => {
    expect(scriptWordTimes('Một hai ba bốn năm', [w('hello', 0, 0.5), w('world', 0.5, 1)])).toBeNull()
    expect(scriptWordTimes('', [w('a', 0, 1)])).toBeNull()
  })
})
