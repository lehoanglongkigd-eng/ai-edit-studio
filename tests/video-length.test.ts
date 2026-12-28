/** (0.16) video dài đúng số giây đã đặt: đếm chữ theo tốc độ đọc thật của từng giọng, bài thiếu chữ thì viết lại */
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyCommand, sizeOf } from '@shared/command'
import { TemplateJobSchema, type PointsParams } from '@shared/templates/job'
import { scriptSec } from '@shared/templates/own-script'
import { estimateSpeechSec, readSec, speechPace, syllables } from '@shared/templates/timing'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import { narrationWords } from '../src/main/templates/narration'
import { aimWords, pointsPrompt, wordBudget, writePoints, writeScripts } from '../src/main/templates/points/script'
import { offTarget, planOf } from '../src/main/templates/runner'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getVersion: () => '0', isPackaged: false } }))

const CAPCUT = { type: 'capcut' as const, voice: 'Nguồn nhỏ ngọt ngào' }
const params = (o: object = {}): PointsParams => {
  const j = TemplateJobSchema.parse({ sourceFolders: ['/s'], count: 3, template: { id: 'knowledge', params: { topic: 'An toàn bếp gas', durationSec: 40, voice: CAPCUT, ...o } } })
  if (j.template.id === 'news') throw new Error('sai mẫu')
  return j.template.params
}
/** một câu đúng `n` chữ, mỗi bài một bộ chữ để không bị coi là chép lại nhau */
const say = (n: number, tag: string): string => Array.from({ length: n }, (_, i) => `${tag}${'abcdefghiklmnopqrstuvxy'[i % 23]}${'aeiou'[i % 5]}`).join(' ')
/** bài `each` chữ mỗi ý, bốn ý */
const reply = (tag: string, each: number) => ({
  angle: `Góc ${tag}`,
  hook: say(20, `${tag}h`),
  hookTitle: `Tít ${tag}`,
  kicker: '',
  headline: `Tít to ${tag}`,
  hookClip: null,
  hookClips: [],
  endingClips: [],
  points: [0, 1, 2, 3].map((i) => ({ label: `Ý ${i + 1}`, title: `Tít ${tag}${i}`, say: say(each, `${tag}${'pqrs'[i]}`), clips: [], scene: '', sceneEn: '' })),
  ending: say(12, `${tag}k`),
  missingInfo: [],
})
const total = (s: { hook: string; points: { say: string }[]; ending: string }): number => syllables([s.hook, ...s.points.map((p) => p.say), s.ending].join(' '))

const asked: string[] = []
/** Claude giả: `fit` trả lời câu «viết lại cho vừa», `write` trả lời câu viết kịch bản; ném lỗi = Claude hỏng */
function claude(write: () => unknown, fit: (prompt: string) => unknown): void {
  asked.length = 0
  setClaudeFactory((() => ({
    messages: {
      parse: async (q: { messages: { content: string }[] }) => {
        const prompt = q.messages[0].content
        const again = prompt.includes('Lời chưa vừa độ dài')
        asked.push(again ? `VỪA ${prompt}` : prompt)
        return { model: 'claude-test', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn', parsed_output: again ? fit(prompt) : write() }
      },
    },
  })) as never)
}
afterEach(() => setClaudeFactory(null))
const brain = () => ({ apiKey: 'x', model: 'claude-test', meter: new UsageMeter() })
const longer = (tag: string, each: number) => ({ says: [0, 1, 2, 3].map((i) => say(each, `${tag}${'wxyz'[i]}`)), ending: say(14, `${tag}m`) })

describe('tốc độ đọc của từng giọng', () => {
  it('CapCut và Vbee theo số đo thật, Vbee nhanh chậm theo tốc độ đã chọn; giọng chưa đo thì ước lượng như cũ', () => {
    const t = say(92, 'a')
    expect([speechPace(CAPCUT), speechPace({ type: 'vbee' }), speechPace({ type: 'vbee', speed: 1.15 }), speechPace({ type: 'system' }), speechPace()]).toEqual([4.6, 4.6, 5.29, 4, 4])
    expect(readSec(t, CAPCUT)).toBe(20)
    expect(readSec(t, { type: 'vbee', speed: 0.5 })).toBe(40)
    expect(readSec(t, { type: 'system' })).toBe(estimateSpeechSec(t))
    expect(readSec(t)).toBe(estimateSpeechSec(t))
  })
  it('bài thật 118 chữ, giọng CapCut đọc ra 26 giây: đoán đúng, không còn đoán dư 6 giây', () => {
    const real = { hook: say(20, 'h'), points: [{ say: say(98, 'p') }], ending: '' }
    expect(scriptSec(real, CAPCUT)).toBeGreaterThanOrEqual(25)
    expect(scriptSec(real, CAPCUT)).toBeLessThanOrEqual(27)
    const own = { ...emptyCommand(), script: 'own' as const, own: `Mở đầu: ${real.hook}.\n\nÝ 1: Tít\n${real.points[0].say}.` }
    expect(sizeOf({ ...own, voice: CAPCUT }, 'knowledge').sec).toBeLessThan(sizeOf({ ...own, voice: null }, 'knowledge').sec)
  })
  it('đặt 40 giây với giọng CapCut thì cần khoảng 180 chữ, có câu chốt cuối thì trừ ra', () => {
    expect(aimWords(params())).toBe(180)
    expect(aimWords(params({ voice: undefined }))).toBe(157)
    expect(aimWords(params({ cta: { on: true, text: 'Theo dõi ngay' } }))).toBeLessThan(170)
    expect(narrationWords(30)).toBe(120)
    expect(narrationWords(30, 4.6)).toBe(138)
  })
  it('chia số chữ cho từng phần, cộng lại vẫn đúng tổng; đề bài nói rõ từng con số', () => {
    for (const n of [70, 100, 180, 270, 410]) {
      const b = wordBudget(n)
      expect(Math.abs(b.hook + b.points * b.each + b.ending - n)).toBeLessThanOrEqual(3)
      expect(b.points).toBeGreaterThanOrEqual(3)
      expect(b.points).toBeLessThanOrEqual(5)
    }
    const q = pointsPrompt('knowledge', params(), [], '')
    expect(q).toContain('người dùng đặt 40 giây, tức là cả bài khoảng 180 chữ')
    expect(q).toContain('4 ý mỗi ý ~35 chữ')
    expect(pointsPrompt('knowledge', params(), [], '', undefined, { at: [0, 1], done: [], again: false })).toContain('MỖI kịch bản khoảng 180 chữ')
    // người dùng tự ghi lời thì không ép số chữ
    expect(pointsPrompt('knowledge', params({ hook: 'Mở', points: [{ title: 'x', say: 'lời' }] }), [], '')).not.toContain('ĐỘ DÀI')
  })
})

describe('Claude viết thiếu chữ thì viết lại cho vừa', () => {
  it('chỉ viết lại bài lệch; câu mở đầu, tít, góc kể và bài vừa rồi giữ nguyên', async () => {
    const [a, b, c] = [reply('a', 20), reply('b', 37), reply('c', 22)]
    claude(() => ({ scripts: [a, b, c] }), () => ({ scripts: [longer('a', 36), longer('c', 35)] }))
    const r = await writeScripts('knowledge', params(), 3, [], '', { claude: brain() })
    expect(asked).toHaveLength(2)
    expect(asked[1]).toMatch(/^VỪA .*2 kịch bản/)
    expect(asked[1]).toContain('KỊCH BẢN 1: đang 112 chữ, cần khoảng 180 chữ, tức là viết DÀI THÊM khoảng 68 chữ')
    expect(asked[1]).not.toContain(b.hook)
    expect(r.scripts.map((s) => s.hook)).toEqual([a.hook, b.hook, c.hook])
    expect(r.scripts.map((s) => s.angle)).toEqual(['Góc a', 'Góc b', 'Góc c'])
    expect(r.scripts[0].points.map((p) => p.title)).toEqual(a.points.map((p) => p.title))
    expect(r.scripts[1].points.map((p) => p.say)).toEqual(b.points.map((p) => p.say))
    for (const s of r.scripts) expect(Math.abs(scriptSec(s, CAPCUT) - 40)).toBeLessThanOrEqual(3)
  })
  it('đủ chữ rồi thì không hỏi thêm; bài dài quá thì rút bớt', async () => {
    claude(() => ({ scripts: [reply('a', 36), reply('b', 37), reply('c', 38)] }), () => ({ scripts: [] }))
    await writeScripts('knowledge', params(), 3, [], '', { claude: brain() })
    expect(asked).toHaveLength(1)
    claude(() => reply('a', 60), () => ({ scripts: [longer('a', 37)] }))
    const one = await writePoints('knowledge', params(), [], '', { claude: brain() })
    expect(asked[1]).toContain('RÚT BỚT')
    expect(total(one)).toBeLessThan(200)
  })
  it('viết lại không khá hơn, thiếu ý hoặc Claude lỗi → giữ bài cũ, không hỏng cả lượt', async () => {
    const a = reply('a', 20)
    for (const bad of [() => ({ scripts: [longer('a', 12)] }), () => ({ scripts: [{ says: ['một ý'], ending: '' }] }), () => ({ scripts: [] }), () => { throw new Error('mạng chập chờn') }]) {
      claude(() => a, bad)
      const s = await writePoints('knowledge', params(), [], '', { claude: brain() })
      expect(s.points.map((p) => p.say)).toEqual(a.points.map((p) => p.say))
      expect(asked).toHaveLength(2)
    }
  })
  it('lời viết thêm vẫn bị soi số bịa', async () => {
    const more = longer('a', 36)
    claude(() => reply('a', 20), () => ({ scripts: [{ ...more, says: [`${more.says[0]} giảm 47% nguy cơ`, ...more.says.slice(1)] }] }))
    const s = await writePoints('knowledge', params(), [], '', { claude: brain() })
    expect(s.warnings.join()).toContain('47')
  })
  it('lời người dùng tự ghi thì để nguyên, không đếm', async () => {
    claude(() => reply('a', 20), () => ({ scripts: [longer('a', 36)] }))
    const s = await writePoints('knowledge', params({ hook: 'Nhà bạn dùng gas mấy năm rồi?', points: [{ title: 'Xem hạn', say: 'Hạn kiểm định in trên vỏ bình.' }] }), [], '', { claude: brain() })
    expect(s.points.map((p) => p.say)).toEqual(['Hạn kiểm định in trên vỏ bình.'])
    expect(asked).toHaveLength(1)
  })
})

describe('báo khi vẫn lệch', () => {
  it('lệch quá 15% thì ghi rõ dài mấy giây, đặt mấy giây', () => {
    expect(offTarget(26, 40)).toBe('Dài 26 giây, ngắn hơn 40 giây bạn đặt.')
    expect(offTarget(52.4, 40)).toBe('Dài 52 giây, dài hơn 40 giây bạn đặt.')
    expect([offTarget(35, 40), offTarget(45.5, 40), offTarget(26)]).toEqual([null, null, null])
  })
  it('bản xem trước nói số giây theo giọng sẽ đọc', () => {
    const s = { hook: say(20, 'h'), hookTitle: 'Tít', points: [{ title: 'x', say: say(98, 'p'), clipIds: [] }], ending: '', by: 'claude' as const, warnings: [] }
    expect(planOf({ clips: [], topic: '' }, [s], 'off', 0, [], 'card', CAPCUT).sec).toBe(scriptSec(s, CAPCUT))
    expect(planOf({ clips: [], topic: '' }, [s], 'off', 0, []).sec).toBeGreaterThan(scriptSec(s, CAPCUT))
  })
})
