import { describe, expect, it } from 'vitest'
import { autoVoice, Busy, linesOf, nameScore, NeedsYou, pickCards, pickVoice, type AutoVoiceRequest, type Blob, type Robot, type Win, type Word } from '../src/main/capcut/auto-voice'
import { spreadWords } from '@shared/brain/voice-ai'
import { keepRanges, phraseWords } from '../src/main/capcut/voice'

const w = (t: string, x: number, y: number, width = t.length * 7): Word => ({ t, x, y, w: width, h: 14 })
/** chữ đọc từ màn hình thật (CapCut 10.1), sai dấu như bộ đọc của Windows */
const FAV = [w('Yéu', 487, 180), w('thich', 512, 180), w('Gipng', 546, 214), w('nü', 585, 214), w('dé', 603, 214), w('t...', 622, 214), w('Ngubn', 722, 214), w('nhd', 766, 214), w('ngo...', 792, 214), w('Gipng', 546, 278), w('trong', 585, 278), w('tr...', 622, 278), w('Xu', 487, 366), w('hddng', 506, 366), w('Ngudi', 546, 400), w('cö', 590, 400), w('vån', 610, 400)]
const FOUND = [w('Ngubn', 546, 189), w('n...', 590, 189), w('Ngubn', 698, 189), w('nh...', 742, 189), w('giqng', 546, 254), w('bé', 586, 254), w('Thuyét', 698, 253)]
const VOICE = 'Nguồn nhỏ ngọt ngào'

describe('nhận ra giọng trên màn hình', () => {
  it('tên bị cắt, đọc sai dấu vẫn nhận đúng thẻ', () => {
    expect(pickVoice(FAV, VOICE)).toMatchObject({ x: 722, y: 214 })
    expect(pickVoice(FAV, 'Giọng nữ dễ thương')).toMatchObject({ x: 546, y: 214 })
    expect(pickVoice(FOUND, 'giọng bé')).toMatchObject({ x: 546, y: 254 })
  })
  it('hai thẻ giống nhau hoặc không có → không đoán', () => {
    expect(pickVoice(FOUND, VOICE)).toBeNull()
    expect(pickVoice(FAV, 'Anh Dũng')).toBeNull()
    expect(nameScore('Tiên nhỏ', VOICE)).toBeLessThan(0.6)
  })
  it('gộp chữ thành dòng, không dính hai cột thẻ', () => {
    expect(linesOf(FAV).map((l) => l.t)).toContain('Ngubn nhd ngo...')
  })
  it('chỉ nhận bìa là mảng màu kín, đủ to; mới nhất đứng đầu', () => {
    const b = (x: number, y: number, s: number, full = 1): Blob => ({ x, y, w: s, h: s, n: Math.round((s / 3) ** 2 * full) })
    expect(pickCards([b(900, 700, 120), b(400, 720, 9), b(390, 700, 120), b(390, 860, 120)]).map((x) => [x.x, x.y])).toEqual([[390, 700], [900, 700], [390, 860]])
    expect(pickCards([b(400, 720, 9)])).toEqual([])
    // (0.16) khung viền, chữ hồng trên bảng quảng cáo: to nhưng rỗng ruột
    expect(pickCards([b(300, 200, 240, 0.2), b(390, 700, 120, 0.95)]).map((x) => x.x)).toEqual([390])
  })
})

const HOME: Win = { id: 1, cls: 'Qt622QWindowIcon', x: 0, y: 0, w: 1920, h: 1032, small: false, front: true, dpi: 96 }
const EDIT: Win = { ...HOME, id: 2 }
const PLAYER: Win = { ...HOME, id: 3, cls: 'Qt622QWindowToolSaveBits', x: 861, y: 79, w: 1042, h: 874 }

/** CapCut giả: trang chủ → mở dự án → chọn chữ → bảng giọng → nút tạo */
interface Fake {
  other?: boolean
  cost?: boolean
  idle?: () => number
  nudge?: number
  fav?: Word[]
  /** (0.16) mấy cú bấm đầu ở trang chủ không ăn (CapCut vừa bật, có bảng tin che) */
  deaf?: number
  /** thẻ dự án ở lần nhìn thứ n, để giả trang chủ đang tải nhảy chỗ */
  card?: (look: number) => { x: number; y: number } | null
  /** cú bấm đầu mở nhầm một dự án khác cũng có bìa hồng */
  wrong?: boolean
  /** bấm «Tạo lời nói» xong thì bộ tự bấm chết */
  dies?: boolean
  /** dòng chữ chưa ăn ở mấy lần chọn đầu */
  slow?: number
  /** (0.17) dự án giọng đang mở dở từ lần bấm trượt trước */
  half?: boolean
  /** (0.17) người dùng cầm chuột trong lúc CapCut đang tải dự án, rồi nghỉ tay */
  stray?: boolean
}
function fake(o: Fake = {}) {
  const log: string[] = []
  /** cửa sổ được đưa lên trước, con trỏ được trả về chỗ cũ */
  const back: string[] = []
  let screen: 'home' | 'other' | 'ours' = o.other ? 'other' : o.half ? 'ours' : 'home'
  let stray = o.stray ?? false
  let mouse = { x: 5, y: 5 }
  let picked = false
  let clicks = 0
  let looks = 0
  let deaf = o.deaf ?? 0
  let wrong = o.wrong ?? false
  let slow = o.slow ?? 0
  /** chỗ thẻ đang hiện khi app bấm */
  let shown = { x: 390, y: 720 }
  const robot: Robot = {
    stop: () => undefined,
    ask: async <T,>(c: Record<string, unknown>): Promise<T> => {
      const r = c as { do: string; x: number; y: number; h: number; id: number; rgb: number }
      const out = ((): unknown => {
        switch (r.do) {
          case 'windows':
            if (screen === 'ours' && stray) {
              stray = false
              mouse = { x: 1500, y: 40 }
            }
            return screen === 'home' ? [HOME] : [EDIT, PLAYER]
          case 'state':
            return { ...mouse, idleMs: o.idle?.() ?? 100_000, desk: true, front: 77 }
          case 'front':
            back.push(`trước ${r.id}`)
            return null
          case 'move':
            back.push(`trỏ ${r.x},${r.y}`)
            mouse = { x: r.x, y: r.y }
            return null
          case 'close':
            log.push('đóng')
            screen = 'home'
            return null
          case 'click':
            clicks++
            mouse = { x: r.x, y: r.y }
            log.push(`bấm ${r.x},${r.y}`)
            if (r.x === 799 && r.y === 532 && o.dies) throw new Error('bộ tự bấm đã dừng')
            if (screen === 'home') {
              const on = r.x >= shown.x && r.x <= shown.x + 120 && r.y >= shown.y && r.y <= shown.y + 120
              const second = r.x >= 600 && r.x <= 720
              if (deaf > 0) deaf--
              else if (second && o.wrong) screen = 'ours'
              else if (on && wrong) {
                wrong = false
                screen = 'other'
              } else if (on) screen = 'ours'
            }
            if (Math.abs(r.x - 770) < 90 && Math.abs(r.y - 221) < 12) picked = true
            if (clicks === o.nudge) mouse = { x: 1500, y: 40 }
            return null
          case 'press':
            log.push('phím')
            return null
          case 'blobs':
            if (r.rgb === 0xff2bd6 && screen !== 'home') return [{ x: 1218, y: 510, w: 18, h: 15, n: 17 }]
            if (r.rgb === 0xff2bd6) {
              const at = o.card ? o.card(looks++) : shown
              if (at) shown = at
              return [...(at ? [{ ...at, w: 120, h: 120, n: 1600 }] : []), ...(o.wrong ? [{ x: 600, y: 720, w: 120, h: 120, n: 1600 }] : [])]
            }
            return picked ? [{ x: 643, y: 178, w: 6, h: 54, n: 18 }, { x: 763, y: 523, w: 72, h: 18, n: 113 }] : []
          case 'words':
            if (r.y < 20) return slow-- > 0 ? [] : [w('Chuyén', 326, 62), w('Vån', 489, 51), w('Chuyén', 668, 50)]
            if (r.h === 50) return o.cost ? [w('Sö', 490, 488), w('tin', 520, 488), w('dung', 545, 488), w('1', 600, 488)] : []
            if (r.h === 170) return [w('Xu', 546, 140), w('hddng', 565, 140), w('Xu', 487, 200)]
            return o.fav ?? FAV
        }
        return null
      })()
      return out as T
    },
  }
  const said: string[] = []
  const steps: string[] = []
  const a = autoVoice(robot, { sleep: async () => undefined, opened: () => screen === 'ours', log: (m) => void steps.push(m) })
  return { run: (signal?: AbortSignal, more: Partial<AutoVoiceRequest> = {}) => a.run({ voice: VOICE, folder: 'x', say: (m) => void said.push(m), signal, ...more }), close: () => a.close('x'), home: () => void (screen = 'home'), log, back, said, steps }
}
/** mấy cú bấm vào thẻ dự án (giữa thẻ 120×120) */
const cardClicks = (log: string[], x = 450, y = 780): number => log.filter((l) => l === `bấm ${x},${y}`).length

describe('tự bấm tạo giọng', () => {
  it('đi hết các bước, bấm «Tạo lời nói» đúng một lần, xong thì đóng dự án', async () => {
    const f = fake()
    expect(await f.run()).toEqual({ credits: false })
    expect(f.log.filter((x) => x === 'bấm 799,532')).toHaveLength(1)
    expect(f.log[f.log.length - 1]).toBe('bấm 799,532')
    await f.close()
    expect(f.log[f.log.length - 1]).toBe('đóng')
  })
  it('giọng tốn điểm thì báo lại', async () => expect(await fake({ cost: true }).run()).toEqual({ credits: true }))
  it('người dùng động vào chuột → dừng tay, chưa bấm tạo', async () => {
    const f = fake({ nudge: 4 })
    await expect(f.run()).rejects.toBeInstanceOf(Busy)
    expect(f.log).not.toContain('bấm 799,532')
  })
  it('CapCut đang mở dự án khác: chỉ đóng khi người dùng đã rời máy', async () => {
    let n = 0
    const f = fake({ other: true, idle: () => (n++ < 3 ? 4000 : 70_000) })
    await f.run()
    expect(f.said[0]).toContain('đang mở dự án khác')
    expect(f.log[0]).toBe('đóng')
    const busy = fake({ other: true, idle: () => 4000 })
    await expect(busy.run()).rejects.toBeInstanceOf(Busy)
    expect(busy.log).toEqual([])
  })
  it('không chắc giọng nào → không bấm bừa', async () => {
    const f = fake({ fav: FOUND })
    await expect(f.run()).rejects.toThrow('không chắc')
    expect(f.log).not.toContain('bấm 799,532')
  })
  // (0.16) lỗi thật ngày 28/12: CapCut vừa bật, trang chủ còn đang tải, cú bấm trượt và app bỏ cuộc
  it('cú bấm mở dự án bị trượt thì bấm lại, vẫn chỉ bấm «Tạo lời nói» một lần', async () => {
    const f = fake({ deaf: 2 })
    expect(await f.run()).toEqual({ credits: false })
    expect(cardClicks(f.log)).toBe(3)
    expect(f.log.filter((x) => x === 'bấm 799,532')).toHaveLength(1)
    expect(f.steps.slice(0, 3).map((x) => x.split(': ')[1])).toEqual(['chưa mở', 'chưa mở', 'mở được'])
  })
  it('bấm mãi không mở thì thôi, nói rõ vì sao', async () => {
    const f = fake({ deaf: 99 })
    await expect(f.run()).rejects.toThrow('không mở được dự án giọng')
    expect(cardClicks(f.log)).toBe(4)
    expect(f.log).not.toContain('bấm 799,532')
  })
  it('trang chủ còn nhảy chỗ: chờ thẻ đứng yên rồi mới bấm, bấm đúng chỗ mới', async () => {
    const f = fake({ card: (n) => (n < 3 ? null : n < 8 ? { x: 390, y: 400 + n * 40 } : { x: 390, y: 810 }) })
    await f.run()
    expect(f.log.filter((x) => x.startsWith('bấm'))[0]).toBe('bấm 450,870')
    expect(cardClicks(f.log, 450, 870)).toBe(1)
  })
  it('mở nhầm dự án khác cũng có bìa hồng: đóng lại, mở thẻ kế tiếp', async () => {
    const f = fake({ wrong: true })
    expect(await f.run()).toEqual({ credits: false })
    expect(f.log.slice(0, 4)).toEqual(['bấm 450,780', 'đóng', 'bấm 660,780', expect.stringContaining('bấm')])
    expect(f.log.filter((x) => x === 'bấm 799,532')).toHaveLength(1)
  })
  it('dự án vừa mở còn chậm: chọn lại dòng chữ tới khi bảng giọng hiện ra', async () => {
    const f = fake({ slow: 14 })
    expect(await f.run()).toEqual({ credits: false })
    expect(f.log.filter((x) => x === 'bấm 1227,518').length).toBeGreaterThan(1)
  })
  it('bấm «Tạo lời nói» xong mà bộ tự bấm chết: coi như đã bấm, không bấm lần hai', async () => {
    const f = fake({ dies: true })
    expect(await f.run()).toEqual({ credits: false })
    expect(f.steps.join()).toContain('bộ tự bấm báo')
  })
  // (0.17) đỡ phiền người dùng
  it('xong thì trả lại cửa sổ đang xem và chỗ con trỏ; đang cầm chuột thì không giật', async () => {
    const f = fake()
    await f.run()
    expect(f.back.slice(-2)).toEqual(['trước 77', 'trỏ 5,5'])
    const held = fake({ nudge: 4 })
    await expect(held.run()).rejects.toBeInstanceOf(Busy)
    expect(held.back.filter((x) => x === 'trước 77' || x.startsWith('trỏ'))).toEqual([])
  })
  it('lần trước trượt giữa chừng: đóng dự án giọng, vào lại từ trang chủ; vẫn chỉ bấm tạo một lần', async () => {
    const f = fake({ half: true })
    expect(await f.run(undefined, { fresh: true })).toEqual({ credits: false })
    expect(f.log.slice(0, 3)).toEqual(['phím', 'đóng', 'bấm 450,780'])
    expect(f.log.filter((x) => x === 'bấm 799,532')).toHaveLength(1)
    // dự án đang mở sẵn mà không phải làm lại thì dùng luôn
    const go = fake({ half: true })
    await go.run()
    expect(go.log).not.toContain('đóng')
  })
  it('CapCut đang tải mà người dùng cầm chuột: chờ nghỉ tay rồi bấm tiếp, không bỏ dở', async () => {
    for (const f of [fake({ stray: true }), fake({ nudge: 3 })]) {
      expect(await f.run()).toEqual({ credits: false })
      expect(f.log.filter((x) => x === 'bấm 799,532')).toHaveLength(1)
    }
  })
  it('CapCut đang mở dự án khác: bấm nút là đóng luôn, tự về trang chủ thì chạy ngay, không phải chờ 1 phút', async () => {
    const seen: boolean[] = []
    const f = fake({ other: true, idle: () => 4000 })
    await f.run(undefined, { blocked: (on) => void seen.push(on), go: () => true })
    expect([seen, f.log[0]]).toEqual([[true, false], 'đóng'])
    const home = fake({ other: true, idle: () => 4000 })
    await home.run(undefined, { go: () => (home.home(), false) })
    expect(home.log).not.toContain('đóng')
    expect(home.log.at(-1)).toBe('bấm 799,532')
  })
  it('không chắc giọng nào thì phải nhờ người, lỗi khác thì tự làm lại được', async () => {
    await expect(fake({ fav: FOUND }).run()).rejects.toBeInstanceOf(NeedsYou)
    await expect(fake({ deaf: 99 }).run()).rejects.not.toBeInstanceOf(NeedsYou)
  })
  it('huỷ job thì dừng', async () => {
    const c = new AbortController()
    c.abort()
    await expect(fake().run(c.signal)).rejects.toThrow('Đã huỷ')
  })
})

describe('rút quãng nghỉ', () => {
  it('dấu phẩy dài còn 0,12 s, quãng ngắn giữ nguyên', () => {
    const b = { durationSec: 3, speech: [0.3, 2.5] as [number, number], gaps: [[1, 1.4], [1.8, 1.94]] as [number, number][] }
    const k = keepRanges(b, false)
    expect(k).toHaveLength(2)
    expect(k[0][0]).toBe(0.3)
    expect(k[0][1]).toBeCloseTo(1.06)
    expect(k[1][0]).toBeCloseTo(1.34)
    expect(k[1][1]).toBeCloseTo(2.54)
  })
})

describe('mốc chữ theo chỗ nghỉ ở dấu phẩy', () => {
  // số đo thật từ giọng CapCut
  const VAN = 'Nếu vẫn dùng gas, hãy kiểm tra van, dây dẫn định kỳ và khoá van sau khi nấu.'
  const BEP = 'Bếp từ không dùng gas, không có ngọn lửa trần, nên giảm hẳn nguy cơ cháy nổ do rò rỉ khí.'
  it('phụ đề sau dấu phẩy bật đúng lúc giọng nói tiếp', () => {
    const w = phraseWords(VAN, [0.08, 4.58], [[1.14, 1.38], [2.26, 2.5]])
    expect(w.map((x) => x.t).join(' ')).toBe(VAN)
    expect(w.find((x) => x.t === 'hãy')!.s).toBe(1.38)
    expect(w.find((x) => x.t === 'dây')!.s).toBe(2.5)
    expect(w.every((x, i) => x.e > x.s && (!i || x.s >= w[i - 1].e))).toBe(true)
    // chia đều thì chữ bật trước giọng gần 0,4 giây
    expect(spreadWords(VAN, 0.08, 4.58).find((x) => x.t === 'dây')!.s).toBeLessThan(2.2)
  })
  it('chỗ khép miệng trong chữ không bị nhầm là dấu phẩy', () => {
    const w = phraseWords(BEP, [0.12, 5.12], [[0.26, 0.34], [1.34, 1.62], [2.62, 2.86], [4.68, 4.78]])
    expect(w.filter((x) => x.t === 'không')[1].s).toBe(1.62)
    expect(w.find((x) => x.t === 'nên')!.s).toBe(2.86)
    expect(w.at(-1)!.e).toBeLessThanOrEqual(5.12)
  })
  it('không nghe thấy chỗ nghỉ thì chia đều như cũ', () => {
    const [now, old] = [phraseWords(VAN, [0, 4], []), spreadWords(VAN, 0, 4)]
    now.forEach((x, i) => expect(x.s).toBeCloseTo(old[i].s, 2))
    expect(phraseWords('Chọn đúng nồi.', [0, 1], [[0.3, 0.4]])).toEqual(spreadWords('Chọn đúng nồi.', 0, 1))
    expect(phraseWords('', [0, 1])).toEqual([])
  })
})
