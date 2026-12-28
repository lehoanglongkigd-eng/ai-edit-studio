/** (0.14) dựng nhiều video một lượt: mỗi video một kịch bản, một giọng đọc, một tít, nhạc và cảnh riêng */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildCommand, commandProblems, emptyCommand, sizeOf, takesFrom, targetOf, varietyHint, varietyOf, type CommandDraft } from '@shared/command'
import { chooseMusicWindow, pickTrack, type LibTrack, type MusicFeatures } from '@shared/music-mood'
import type { Project, TextClip } from '@shared/schema/project'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { scriptsIn, shareImages, TemplateJobSchema, type JobState, type TemplateJobInput } from '@shared/templates/job'
import { ownParts, parseScript, parseScripts, scriptsText } from '@shared/templates/own-script'
import { setTake, TOPIC_CHOICES, topicBrief, topicList, topicOf } from '@shared/templates/takes'
import { alikeness, noteByVideo, repeats, soundsSame, writeApart, type Spoken } from '@shared/templates/variety'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import { capcutTts, chunkStarts, voicesIn } from '../src/main/capcut/voice'
import { resolveFfmpeg, runFfmpegCapture, type FfmpegBins } from '../src/main/media/ffmpeg'
import type { ClipInfo } from '../src/main/templates/grid'
import { narrationPrompt, writeNewsTakes } from '../src/main/templates/narration'
import { writeScripts } from '../src/main/templates/points/script'
import { JobQueue, planOf } from '../src/main/templates/runner'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getVersion: () => '0', isPackaged: false } }))

const dir = mkdtempSync(join(tmpdir(), 'nsv-many-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** sáu bài khác hẳn nhau về cùng một chuyện */
const TALES = [
  { angle: 'Kể một tối nấu ăn suýt gặp nạn', hook: 'Tối qua nhà tôi suýt có chuyện vì một mùi lạ trong bếp.', title: 'Mùi lạ trong bếp', says: ['Vặn van xong mới thấy dây dẫn đã nứt một đường nhỏ.', 'Tôi mở hết cửa, không bật công tắc nào rồi gọi thợ tới.'], end: 'Ngửi thấy mùi là ra khỏi bếp trước đã nhé.' },
  { angle: 'Dấu hiệu nhận biết', hook: 'Bình gas nhà bạn có đang kêu xì xì không?', title: 'Bốn dấu hiệu rò gas', says: ['Bôi nước xà phòng lên cổ van, sủi bọt là đang hở.', 'Ngọn lửa đỏ và chập chờn cũng là lời nhắc phải kiểm tra.'], end: 'Lưu lại để tối nay thử ngay.' },
  { angle: 'So sánh hai loại bếp', hook: 'Bếp gas hay bếp điện từ, nấu hằng ngày nên chọn loại nào?', title: 'Gas hay điện từ', says: ['Bếp điện từ không có lửa nên đỡ lo cháy lan.', 'Đổi lại phải dùng nồi đáy từ và mất điện là nghỉ nấu.'], end: 'Cân nhắc theo thói quen của nhà mình.' },
  { angle: 'Hiểu lầm hay gặp', hook: 'Nhiều người vẫn tin khoá van là an toàn tuyệt đối.', title: 'Khoá van chưa đủ', says: ['Gioăng cao su lão hoá thì khí vẫn thoát ra từ từ.', 'Mỗi lần đổi bình hãy xin thợ thay luôn gioăng mới.'], end: 'Kể cho người lớn tuổi trong nhà nghe nữa.' },
  { angle: 'Lời khuyên khi mua', hook: 'Sắp đổi bếp thì đọc kỹ ba dòng này trước khi trả tiền.', title: 'Trước khi mua bếp', says: ['Xem dây điện trong nhà có chịu nổi công suất không.', 'Hỏi rõ nơi bảo hành và thời gian thợ tới tận nơi.'], end: 'Cần thì nhắn cho tôi, tôi gửi danh sách câu hỏi.' },
  { angle: 'Hỏi và đáp', hook: 'Bà ngoại tôi hỏi: nấu bằng điện có tốn hơn không?', title: 'Bà ngoại hỏi về bếp điện', says: ['Nhiệt vào thẳng đáy nồi nên nước sôi nhanh hơn.', 'Nấu nhanh thì thời gian cắm điện ngắn lại.'], end: 'Bà nghe xong gật đầu, còn bạn thì sao?' },
]
type Tale = (typeof TALES)[number]
const asReply = (t: Tale, clips: string[] = []) => ({
  angle: t.angle,
  hook: t.hook,
  hookTitle: t.title,
  kicker: 'CẦN BIẾT',
  headline: t.title,
  hookClip: clips[0] ?? null,
  hookClips: [],
  endingClips: [],
  points: t.says.map((say, i) => ({ label: `Ý ${i + 1}`, title: say.split(' ').slice(0, 4).join(' '), say, clips: clips.slice(i, i + 1), scene: 'bếp', sceneEn: 'kitchen' })),
  ending: t.end,
  missingInfo: [],
})
const spoken = (t: Tale): Spoken => ({ hook: t.hook, title: t.title, text: [t.hook, ...t.says, t.end].join(' ') })

/** Claude giả: `answer` nhận câu hỏi, trả JSON; null = lỗi */
const asked: string[] = []
function claude(answer: (prompt: string) => unknown): void {
  asked.length = 0
  setClaudeFactory((() => ({
    messages: {
      parse: async (q: { messages: { content: unknown }[] }) => {
        const c = q.messages[0].content
        const prompt = typeof c === 'string' ? c : JSON.stringify(c)
        // bài mẫu ở đây ngắn hơn số giây đặt; bước viết thêm cho đủ dài có bài kiểm tra riêng ở video-length.test.ts
        if (prompt.includes('Lời chưa vừa độ dài')) throw new Error('giữ bài cũ')
        asked.push(prompt)
        const parsed_output = answer(prompt)
        if (!parsed_output) throw new Error('Claude giả không trả lời câu này')
        return { model: 'claude-test', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn', parsed_output }
      },
    },
  })) as never)
}
afterEach(() => setClaudeFactory(null))
const brain = () => ({ apiKey: 'x', model: 'claude-test', meter: new UsageMeter() })
const howMany = (prompt: string): number => Number(/VIẾT(?: THÊM)? (\d+) (?:KỊCH BẢN|VIDEO)/.exec(prompt)?.[1] ?? 0)

const clip = (id: string): ClipInfo => ({ id, name: `${id}.mp4`, kind: 'video', durationSec: 8, order: 0, subject: id, highlights: [], motion: null })
const pts = (params: object, count = 5) => {
  const j = TemplateJobSchema.parse({ sourceFolders: ['/s'], count, template: { id: 'knowledge', params: { topic: 'An toàn bếp gas', ...params } } })
  if (j.template.id === 'news') throw new Error('sai mẫu')
  return j.template.params
}

describe('đo hai bài giống nhau', () => {
  it('chép lại thì bắt được, viết riêng về cùng chuyện thì không', () => {
    expect(repeats(TALES.map(spoken))).toEqual([])
    const [a, b] = TALES.map(spoken)
    expect(alikeness(a.text, a.text)).toBe(1)
    expect(soundsSame(a, { ...a, hook: 'Câu mở đầu khác', title: 'Tít khác' })).toBe(true)
    expect(soundsSame(a, { ...b, hook: 'Tối qua nhà tôi suýt có chuyện vì cái bếp.' })).toBe(true)
    expect(soundsSame(a, { ...b, title: 'mùi lạ trong bếp' })).toBe(true)
    expect(repeats([a, b, a, a])).toEqual([2, 3])
  })
  it('bài lặp được viết lại một lần, vào đúng chỗ của nó; vẫn lặp thì báo, không gọi mãi', async () => {
    const [a, b, c] = TALES.map(spoken)
    const said: [number[], boolean][] = []
    const queue = [[a, b], [c]]
    // video 2 chép lại video 1 → chỉ video 2 viết lại, video 3 giữ chỗ
    expect(await writeApart([a], 3, 5, async (at, _done, again) => (said.push([at, again]), queue.shift() ?? []), (x) => x)).toEqual({ list: [a, c, b], same: [] })
    expect(said).toEqual([[[1, 2], false], [[1], true]])
    let calls = 0
    expect(await writeApart([a], 3, 5, async (at) => (calls++, at.map(() => a)), (x) => x)).toEqual({ list: [a, a, a], same: [1, 2] })
    expect(calls).toBe(2)
    // xin bao nhiêu cũng không đưa → dừng, không treo
    expect(await writeApart([], 4, 5, async () => [], (x: Spoken) => x)).toEqual({ list: [], same: [] })
    // bài giữa bị hỏng → viết bù đúng bài đó
    const [asked, holes] = [[] as number[][], [[a, undefined, b], [c]]]
    expect(await writeApart([], 3, 5, async (at) => (asked.push(at), holes.shift() ?? []), (x: Spoken) => x)).toEqual({ list: [a, c, b], same: [] })
    expect(asked).toEqual([[0, 1, 2], [1]])
  })
  it('lưu ý chung nói một lần, riêng thì ghi rõ video nào', () => expect(noteByVideo([['A', 'B'], ['A'], ['A', 'B']])).toEqual(['A', 'Video 1, 3: B']))
})

describe('kịch bản cho cả lượt', () => {
  it('Claude viết: một lượt hỏi ra đủ bài khác nhau, dặn đủ yêu cầu; hỏi lại thì dùng bài đã nhớ', async () => {
    claude((p) => ({ scripts: TALES.slice(0, howMany(p)).map((t) => asReply(t, ['c1'])) }))
    const kept = new Map<string, unknown>()
    const cache = { get: async <T,>(k: string) => (kept.get(k) as T) ?? null, set: async (k: string, v: unknown) => void kept.set(k, v) }
    const p = pts({ notes: 'phân tích ưu và nhược điểm' })
    const r = await writeScripts('knowledge', p, 5, [clip('a')], '', { claude: brain(), cache })
    expect(r.scripts.map((s) => s.hook)).toEqual(TALES.slice(0, 5).map((t) => t.hook))
    expect(r.scripts.map((s) => s.angle)).toEqual(TALES.slice(0, 5).map((t) => t.angle))
    expect(r.scripts[0].hookClip).toBe('a')
    expect(r.warnings).toEqual([])
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('VIẾT 5 KỊCH BẢN')
    expect(asked[0]).toContain('phân tích ưu và nhược điểm')
    await writeScripts('knowledge', p, 5, [clip('a')], '', { claude: brain(), cache })
    expect(asked).toHaveLength(1)
  })
  it('một video thì vẫn hỏi như cũ, không nhắc tới «các video»', async () => {
    claude(() => asReply(TALES[0]))
    const r = await writeScripts('knowledge', pts({}, 1), 1, [], '', { claude: brain() })
    expect(r.scripts).toHaveLength(1)
    expect(asked[0]).not.toContain('KỊCH BẢN cho')
  })
  it('tự ghi một bài: video 1 đúng từng chữ, các video sau viết khác và biết bài đầu đã nói gì', async () => {
    const own = { hook: 'Nhà bạn dùng gas mấy năm rồi?', hookTitle: 'Bình gas nhà bạn', points: [{ title: 'Xem hạn', say: 'Hạn kiểm định in ngay trên vỏ bình, tìm hai số cuối.' }], ending: 'Xem ngay hôm nay nhé.' }
    claude((p) => (howMany(p) ? { scripts: TALES.slice(0, howMany(p)).map((t) => asReply(t)) } : asReply(TALES[5])))
    const r = await writeScripts('knowledge', pts({ ...own, vary: true }, 3), 3, [], '', { claude: brain() })
    expect(r.scripts.map((s) => s.hook)).toEqual([own.hook, TALES[0].hook, TALES[1].hook])
    expect(r.scripts[0].points[0].say).toBe(own.points[0].say)
    const more = asked.find((p) => howMany(p) === 2)!
    expect(more).toContain('KỊCH BẢN CÁC VIDEO ĐÃ CÓ')
    expect(more).toContain(own.points[0].say)
    expect(more).not.toContain('giữ nguyên')
    // không cho đổi lời → cả lượt một bài
    asked.length = 0
    expect((await writeScripts('knowledge', pts(own, 3), 3, [], '', { claude: brain() })).scripts).toHaveLength(1)
    expect(asked).toHaveLength(1)
  })
  it('tự viết sẵn từng bài: đúng thứ tự, đúng chữ, không cần Claude; chưa có Claude mà muốn khác lời thì báo', async () => {
    const scripts = TALES.slice(0, 3).map((t) => ({ hook: t.hook, points: t.says.map((say) => ({ title: 'x', say })), ending: t.end }))
    const r = await writeScripts('knowledge', pts({ hook: scripts[0].hook, points: scripts[0].points, scripts }, 3), 3, [], '', { claude: null })
    expect(r.scripts.map((s) => [s.hook, ...s.points.map((x) => x.say), s.ending])).toEqual(TALES.slice(0, 3).map((t) => [t.hook, ...t.says, t.end]))
    const alone = await writeScripts('knowledge', pts({ ...scripts[0], vary: true }, 3), 3, [], '', { claude: null })
    expect(alone.scripts).toHaveLength(1)
    expect(alone.warnings.join()).toContain('Chưa kết nối Claude')
  })
  it('Thời sự: các video sau có câu mở đầu, tít và lời riêng; số lạ được báo đúng video', async () => {
    claude((p) => ({ videos: TALES.slice(1, 1 + howMany(p)).map((t, i) => ({ angle: t.angle, hook: t.hook, kicker: 'CẢNH BÁO', headline: t.title, narration: `${t.says.join(' ')}${i ? ' Đã có 47 vụ.' : ''}` })) }))
    const r = await writeNewsTakes({ first: { hook: TALES[0].hook, narration: TALES[0].says.join(' ') }, notes: 'nghiêm túc', clips: [clip('a')], targetSec: 20, count: 3 }, { claude: brain() })
    expect(r.takes.map((x) => [x.hook, x.headline, x.kicker])).toEqual([1, 2].map((i) => [TALES[i].hook, TALES[i].title, 'CẢNH BÁO']))
    expect(r.warnings.join()).toMatch(/^Video 3: .*47/)
    expect(asked[0]).toContain(TALES[0].says[0])
  })
  it('ảnh AI chia đều cho các video, vẫn giữ trần 6 ảnh mỗi lượt', () => {
    const three = { points: [{ clipIds: ['a'] }, { clipIds: [] }, { clipIds: ['b'] }] }
    expect(shareImages('off', [three, three])).toEqual([[], []])
    expect(shareImages('missing', [three, three])).toEqual([[1], [1]])
    const each = shareImages('each', [three, three, three])
    expect(each.flat()).toHaveLength(6)
    expect(each.map((x) => x.length)).toEqual([2, 2, 2])
    expect(each.every((x) => x.includes(1))).toBe(true)
  })
  it('đếm số lời khác nhau của một lượt', () => {
    const n = (params: object, count = 5, id = 'knowledge') => scriptsIn(TemplateJobSchema.parse({ sourceFolders: ['/s'], count, template: { id, params } }))
    const point = { hook: 'Mở đầu', points: [{ title: 'x', say: 'lời đọc' }] }
    expect([n({ topic: 'gas' }), n({ topic: 'gas' }, 1), n({ topic: 'gas', ...point }), n({ topic: 'gas', ...point, vary: true }), n({ topic: 'gas', vary: false })]).toEqual([5, 1, 1, 5, 1])
    const news = { hook: { text: 'Cháy lớn' }, body: { form: 'voice', ai: true }, durationSec: 30 }
    expect([n(news, 3, 'news'), n({ ...news, vary: true }, 3, 'news'), n({ ...news, body: { form: 'music' }, vary: true }, 3, 'news')]).toEqual([1, 3, 1])
  })
})

describe('chủ đề riêng từng video', () => {
  const want = ['Nguyên nhân', 'Tính năng: bếp có 3 cảm biến', '', 'Lý do', 'Nguyên nhân']
  it('chọn sẵn, tự ghi, hoặc cả hai; giảm rồi tăng số video thì ô cũ còn nguyên', () => {
    expect([topicOf(undefined), topicOf({ pick: 'Nguyên nhân', text: '' }), topicOf({ pick: '', text: '  vì sao   nổ ' }), topicOf({ pick: 'Nguyên nhân', text: 'nổ khi nấu lẩu' })]).toEqual(['', 'Nguyên nhân', 'vì sao nổ', 'Nguyên nhân: nổ khi nấu lẩu'])
    // tự ghi lại cả chữ đã chọn thì không lặp hai lần
    expect(topicOf({ pick: 'Nguyên nhân', text: 'nguyên nhân bình nổ' })).toBe('nguyên nhân bình nổ')
    const takes = setTake(setTake([], 2, { pick: 'Lý do' }), 0, { text: 'vì sao nổ' })
    expect(takes).toEqual([{ pick: '', text: 'vì sao nổ' }, { pick: '', text: '' }, { pick: 'Lý do', text: '' }])
    expect([topicList(takes, 3), topicList(takes, 2), topicList(takes, 3, 1), topicList(takes, 2, 1)]).toEqual([['vì sao nổ', '', 'Lý do'], ['vì sao nổ', ''], ['', '', 'Lý do'], []])
    for (const list of Object.values(TOPIC_CHOICES)) {
      expect(list).toEqual(expect.arrayContaining(['Nguyên nhân', 'Tính năng', 'Lý do']))
      expect(new Set(list).size).toBe(list.length)
    }
  })
  it('lời dặn: đúng thứ tự, ô trống thì Claude tự chọn, biết phần của video khác', () => {
    expect([topicBrief(undefined, [0, 1]), topicBrief(['', ''], [0, 1])]).toEqual([[], []])
    const all = topicBrief(want, [0, 1, 2, 3, 4]).join('\n')
    expect(all).toMatch(/1\. Nguyên nhân\n2\. Tính năng: bếp có 3 cảm biến\n3\. \(để trống.*\n4\. Lý do\n5\. Nguyên nhân/)
    expect(all).toContain('Hai video trùng chủ đề')
    const part = topicBrief(['Nguyên nhân', '', 'Lý do'], [1]).join('\n')
    expect(part).toContain('đã lo phần: Nguyên nhân; Lý do')
    expect(part).not.toContain('1. ')
    // viết lại riêng video 5, trùng chủ đề với video 1: không được bảo tránh đúng chủ đề phải viết
    const again = topicBrief(want, [4]).join('\n')
    expect(again).toContain('1. Nguyên nhân')
    expect(again).toMatch(/đã lo phần: Tính năng[^;]*; Lý do\. /)
  })
  it('Claude viết đúng chủ đề từng video; bài phải viết lại vẫn giữ chủ đề của nó, số trong chủ đề không bị coi là số lạ', async () => {
    const [t0, t1, t2, t3, t4] = TALES
    const replies = [[t0, t0, t1, { ...t2, says: ['Bếp có 3 cảm biến nhiệt nên tự ngắt.', ...t2.says] }, t3], [t4]]
    claude(() => ({ scripts: replies.shift()!.map((t) => asReply(t)) }))
    const r = await writeScripts('knowledge', pts({ topics: want }), 5, [], '', { claude: brain() })
    expect(r.scripts.map((s) => [s.about ?? '', s.hook])).toEqual([[want[0], t0.hook], [want[1], t4.hook], ['', t1.hook], [want[3], t2.hook], [want[4], t3.hook]])
    expect(r.warnings).toEqual([])
    expect(asked).toHaveLength(2)
    expect(asked[0]).toContain('1. Nguyên nhân\n2. Tính năng')
    expect(howMany(asked[1])).toBe(1)
    expect(asked[1]).toContain('1. Tính năng: bếp có 3 cảm biến')
    expect(asked[1]).toContain('Video 1 (Nguyên nhân · ')
    expect(planOf({ clips: [], topic: '' }, r.scripts, 'off', 0, []).scripts!.map((s) => s.topic)).toEqual(['Nguyên nhân', want[1], undefined, 'Lý do', 'Nguyên nhân'])
  })
  it('bài dài viết làm hai lượt thì chủ đề vẫn theo đúng video', async () => {
    let from = 0
    claude((p) => ({ scripts: TALES.slice(from, (from += howMany(p))).map((t) => asReply(t)) }))
    const topics = ['A một', 'B hai', 'C ba', 'D bốn', 'E năm']
    const r = await writeScripts('knowledge', pts({ topics, durationSec: 90 }), 5, [], '', { claude: brain() })
    expect(r.scripts.map((s) => s.about)).toEqual(topics)
    expect(asked[0]).toContain('đã lo phần: D bốn; E năm')
    expect(asked[1]).toContain('1. D bốn\n2. E năm')
  })
  it('tự viết một bài: video 1 giữ nguyên, từ video 2 theo chủ đề; một bài hỏng không làm hỏng cả lượt', async () => {
    const own = { hook: 'Nhà bạn dùng gas mấy năm rồi?', points: [{ title: 'Xem hạn', say: 'Hạn kiểm định in ngay trên vỏ bình.' }] }
    const replies = [[{ ...asReply(TALES[1]), points: [] }, asReply(TALES[2])], [asReply(TALES[3])]]
    claude((p) => (howMany(p) ? { scripts: replies.shift()! } : asReply(TALES[5])))
    // ghi chủ đề từng video tức là muốn mỗi video một bài, khỏi phải bật thêm `vary`
    const r = await writeScripts('knowledge', pts({ ...own, topics: ['', 'So sánh', 'Lý do'] }, 3), 3, [], '', { claude: brain() })
    expect(r.scripts.map((s) => [s.about ?? '', s.hook])).toEqual([['', own.hook], ['So sánh', TALES[3].hook], ['Lý do', TALES[2].hook]])
    expect(asked.at(-1)).toContain('1. So sánh')
  })
  it('đọc chung một bài thì bỏ qua chủ đề; một video có chủ đề thì viết đúng chủ đề', async () => {
    claude(() => asReply(TALES[0]))
    const same = await writeScripts('knowledge', pts({ topics: want, vary: false }), 5, [], '', { claude: brain() })
    expect([same.scripts.length, same.scripts[0].about]).toEqual([1, undefined])
    expect(asked[0]).not.toContain('CHỦ ĐỀ RIÊNG')
    const one = await writeScripts('knowledge', pts({ topics: ['Lý do'] }, 1), 1, [], '', { claude: brain() })
    expect(one.scripts[0].about).toBe('Lý do')
    expect(asked[1]).toMatch(/CHỦ ĐỀ RIÊNG CỦA VIDEO NÀY.*: Lý do/)
  })
  it('Thời sự: lời thân video 1 và các video sau đều theo chủ đề', async () => {
    expect(narrationPrompt({ hook: 'Bình gas mini phát nổ', clips: [], targetSec: 20, about: 'Hậu quả' })).toContain('CHỦ ĐỀ RIÊNG CỦA VIDEO NÀY do người dùng chọn: Hậu quả.')
    const says = (t: Tale, narration = t.says.join(' ')) => ({ angle: t.angle, hook: t.hook, kicker: 'CẢNH BÁO', headline: t.title, narration })
    // bài đầu hỏng → viết bù đúng video 2, không đẩy bài của video 3 lên
    const replies = [[says(TALES[1], ' '), says(TALES[2])], [says(TALES[3])]]
    claude(() => ({ videos: replies.shift()! }))
    const r = await writeNewsTakes({ first: { hook: TALES[0].hook, narration: TALES[0].says.join(' ') }, clips: [], targetSec: 20, count: 3, topics: ['Hậu quả', 'Nguyên nhân', 'Cách xử lý'] }, { claude: brain() })
    expect(r.takes.map((x) => [x.about, x.hook])).toEqual([['Nguyên nhân', TALES[3].hook], ['Cách xử lý', TALES[2].hook]])
    expect(asked[0]).toContain('1. Nguyên nhân\n2. Cách xử lý')
    expect(asked[0]).toContain('đã lo phần: Hậu quả')
    expect(asked[1]).toContain('1. Nguyên nhân')
  })
})

describe('dán nhiều bài một lần', () => {
  const block = (t: Tale): string => `Mở đầu: ${t.hook}\n\n${t.says.map((s, i) => `Ý ${i + 1}: ${t.title}\n${s}`).join('\n\n')}\n\nKết: ${t.end}`
  it('mỗi dòng «Video 1», «Kịch bản 2: …», «=== Clip 3 ===» mở một bài; tên bài không bị đọc', () => {
    const list = parseScripts(`Video 1\n${block(TALES[0])}\n\nKịch bản 2: Dấu hiệu rò gas\n${block(TALES[1])}\n\n=== Clip 3 ===\n${block(TALES[2])}`)
    expect(list.map((s) => s.hook)).toEqual(TALES.slice(0, 3).map((t) => t.hook))
    expect(JSON.stringify(list)).not.toContain('Dấu hiệu rò gas')
    expect(list[1].points.map((p) => p.say)).toEqual(TALES[1].says)
  })
  it('bài không ghi «Mở đầu:» thì chữ sau dấu hai chấm là câu đầu, không mất', () => {
    const list = parseScripts('Clip 1: Tóc bạn hay xẹp?\nSấy ngược từ chân tóc lên.\nChốt bằng gió mát.\n\nClip 2: Đồ chiên hay khô?\nĐừng xếp chồng khoai.\nXịt một lớp dầu mỏng.')
    expect(list.map((s) => s.hook)).toEqual(['Tóc bạn hay xẹp?', 'Đồ chiên hay khô?'])
  })
  it('một bài thì đọc như cũ; bài tập «Bài 1: …» và câu nhắc «Clip 1» trong một bài không bị tách nhầm', () => {
    expect(parseScripts(block(TALES[0]))).toEqual([parseScript(block(TALES[0]))])
    expect(parseScripts(`Video 1\n${block(TALES[0])}`)).toEqual([parseScript(block(TALES[0]))])
    expect(parseScripts('Video 2 người đang nấu ăn rất vui.\n\nBếp sáng hẳn lên.\n\nLưu lại nhé.')).toHaveLength(1)
    const gym = parseScripts('Ngồi nhiều đau lưng?\n\nBài 1: Gập bụng\nLàm mười lần, thở đều.\n\nBài 2: Plank\nGiữ ba mươi giây, lưng thẳng.')
    expect(gym).toHaveLength(1)
    expect(gym[0].hook).toBe('Ngồi nhiều đau lưng?')
    expect(parseScripts('Xem hết hai clip này nhé.\n\nClip 1: cảnh bếp.\nBật bếp lên.\n\nClip 2: cảnh nồi.\nĐặt nồi vào.')).toHaveLength(1)
    expect(parseScripts('')).toEqual([])
  })
  it('có tên tệp ở dòng đầu thì bỏ qua; bài nào còn thiếu thì nói đúng bài đó, không đọc dính vào bài khác', () => {
    expect(parseScripts(`KỊCH BẢN THÁNG 12\n\nVideo 1\n${block(TALES[0])}\n\nVideo 2\n${block(TALES[1])}`).map((s) => s.hook)).toEqual([TALES[0].hook, TALES[1].hook])
    const lame = `Video 1\n${block(TALES[0])}\n\nVideo 2\nCó mỗi một câu.`
    expect(ownParts(lame).map((x) => !!x.script)).toEqual([true, false])
    expect(commandProblems({ ...d, script: 'own', own: lame }, kt)).toEqual(['Bài của video 2 cần câu mở đầu và ít nhất một đoạn nội dung.'])
  })
  it('kế hoạch nhiều video đưa ra ô sửa rồi đọc lại đúng từng bài', () => {
    const list = TALES.slice(0, 3).map((t) => ({ ...parseScript(block(t))!, angle: t.angle }))
    expect(parseScripts(scriptsText(list))).toEqual(list.map(({ angle: _, ...s }) => s))
  })

  const d: CommandDraft = { ...emptyCommand(), folders: ['D:/s'], voice: { type: 'capcut', voice: 'Nguồn nhỏ ngọt ngào' } }
  const [kt, news] = [targetOf('knowledge', []), targetOf('news', [])]
  const own = `Video 1\n${block(TALES[0])}\n\nVideo 2\n${block(TALES[1])}`
  const params = (x: CommandDraft, to = kt) => {
    const j = TemplateJobSchema.parse(buildCommand(x, to, { capcut: true }))
    return { count: j.count, lời: scriptsIn(j), p: j.template.params }
  }
  it('lệnh: dán hai bài → hai video, mỗi video một bài (cả Thời sự)', () => {
    const x: CommandDraft = { ...d, script: 'own', own, count: 5 }
    expect(sizeOf(x, 'knowledge').count).toBe(2)
    expect(varietyOf(x, 'knowledge')).toBe('each')
    expect(params(x)).toMatchObject({ count: 2, lời: 2, p: { scripts: [{ hook: TALES[0].hook }, { hook: TALES[1].hook }] } })
    expect(params(x, news)).toMatchObject({ count: 2, lời: 2, p: { scripts: [{ hook: TALES[0].hook, narration: [...TALES[0].says, TALES[0].end].join(' ') }, { hook: TALES[1].hook }] } })
    expect(commandProblems(x, kt)).toEqual([])
    expect(commandProblems({ ...x, own: `${own} ${'dài quá. '.repeat(400)}` }, kt)[0]).toContain('video 2 dài quá')
    expect(commandProblems({ ...x, own: Array.from({ length: 11 }, (_, i) => `Video ${i + 1}\n${block(TALES[0])}`).join('\n\n') }, kt)[0]).toContain('tối đa 10')
  })
  it('lệnh: một bài mà nhiều video → từ video 2 viết khác, trừ khi chọn đọc chung; nói trước chỗ tốn thêm', () => {
    const x: CommandDraft = { ...d, script: 'own', own: block(TALES[0]), count: 3 }
    expect(params(x)).toMatchObject({ lời: 3, p: { vary: true, hook: TALES[0].hook } })
    expect(params({ ...x, same: true }).lời).toBe(1)
    expect(params({ ...x, same: true }, news).lời).toBe(1)
    expect(params(x, news)).toMatchObject({ lời: 3, p: { vary: true } })
    expect(varietyHint(x, 'knowledge')).toContain('✦')
    expect(varietyHint(x, 'knowledge', false)).toContain('Chưa kết nối Claude')
    expect(varietyHint({ ...x, same: true }, 'knowledge')).not.toContain('✦')
    expect(varietyHint({ ...x, count: 1 }, 'knowledge')).toBe('')
  })
  it('lệnh: AI viết nhiều video → mỗi video một kịch bản, Thời sự cũng vậy', () => {
    const x: CommandDraft = { ...d, topic: 'Nhiều vụ nổ bình gas', count: 5 }
    expect(params(x).lời).toBe(5)
    expect(params(x, news)).toMatchObject({ lời: 5, p: { vary: true, hook: { text: 'Nhiều vụ nổ bình gas' } } })
    expect(params({ ...x, count: 1 }, news)).toMatchObject({ lời: 1 })
  })
  it('lệnh: chủ đề từng video đi theo đúng video, chỉ gửi khi Claude viết bài đó', () => {
    const takes = [{ pick: 'Nguyên nhân', text: '' }, { pick: '', text: 'van khoá tự động' }, { pick: 'Lý do', text: 'nên đổi bình' }]
    const x: CommandDraft = { ...d, topic: 'Bình gas mini', count: 3, takes }
    const [three, two] = [['Nguyên nhân', 'van khoá tự động', 'Lý do: nên đổi bình'], ['Nguyên nhân', 'van khoá tự động']]
    expect([takesFrom(x, 'knowledge'), takesFrom(x, 'news'), takesFrom({ ...x, count: 1 }, 'knowledge')]).toEqual([0, 0, null])
    for (const to of [kt, news]) {
      expect(params(x, to)).toMatchObject({ lời: 3, p: { topics: three } })
      expect(params({ ...x, count: 2 }, to).p.topics).toEqual(two)
      expect(params({ ...x, count: 1 }, to).p.topics).toBeUndefined()
      expect(params({ ...x, takes: [] }, to).p.topics).toBeUndefined()
      // tự viết một bài: video 1 đọc đúng bài đó nên chủ đề bắt đầu từ video 2
      const mine: CommandDraft = { ...x, script: 'own', own: block(TALES[0]) }
      expect(takesFrom(mine, to.kind)).toBe(1)
      expect(params(mine, to)).toMatchObject({ lời: 3, p: { vary: true, topics: ['', ...three.slice(1)] } })
      expect(takesFrom(mine, to.kind, false)).toBeNull()
      expect(params({ ...mine, same: true }, to).p.topics).toBeUndefined()
      expect(params({ ...mine, own }, to).p.topics).toBeUndefined()
    }
  })
  it('lệnh: chưa ghi chủ đề chung thì nhắc, trừ khi video nào cũng đã ghi rõ', () => {
    const x: CommandDraft = { ...d, count: 2, takes: [{ pick: 'Nguyên nhân', text: '' }, { pick: 'Lý do', text: 'nên đổi bình gas' }] }
    expect(commandProblems(x, kt)).toEqual(['Ghi chủ đề chung để AI biết các video nói về gì.'])
    const full = { ...x, takes: [{ pick: 'Nguyên nhân', text: 'bình gas mini nổ' }, x.takes[1]] }
    expect(commandProblems(full, kt)).toEqual([])
    expect(params(full).p).toMatchObject({ topic: 'Nguyên nhân: bình gas mini nổ; Lý do: nên đổi bình gas' })
    expect(commandProblems(full, news)).toEqual(['Ghi câu mở đầu.'])
  })
})

describe('nhạc không lặp', () => {
  const beats = Array.from({ length: 240 }, (_, i) => i * 0.5)
  const feat: MusicFeatures = { v: 1, durationSec: 120, bpm: 120, beats, barSec: 2, downbeats: beats.filter((_, i) => i % 4 === 0), loudness: Array.from({ length: 120 }, (_, i) => 0.5 + 0.4 * Math.sin(i / 9)), energy: 0.7, brightness: 0.4, dynamics: 0.4, peak: { start: 60, end: 76 }, endSec: 120, naturalEnd: false, beatConfidence: 0.9 }
  it('phải dùng lại bài thì lấy đoạn khác, tới khi hết đoạn', () => {
    const skip: { in: number; out: number }[] = []
    const over = (a: { in: number; out: number }, b: { in: number; out: number }): number => Math.max(0, Math.min(a.out, b.out) - Math.max(a.in, b.in))
    for (let i = 0; i < 3; i++) {
      const w = chooseMusicWindow(feat, 30, { anchorSec: 26, ...(skip.length ? { skip } : {}) })
      for (const s of w.segments) for (const x of skip) expect(over(s, x)).toBeLessThan(6)
      skip.push(...w.segments)
    }
    expect(chooseMusicWindow(feat, 30, { anchorSec: 26, skip: [] })).toEqual(chooseMusicWindow(feat, 30, { anchorSec: 26 }))
  })
  it('bài không đo được nhịp cũng sang đoạn khác, mở dần cho êm', () => {
    const flat: MusicFeatures = { ...feat, naturalEnd: true, beatConfidence: 0 }
    const first = chooseMusicWindow(flat, 42, { anchorSec: 38 })
    const again = chooseMusicWindow(flat, 35, { anchorSec: 31, skip: first.segments })
    const [a, b] = [first.segments[0], again.segments[0]]
    expect(Math.min(a.out, b.out) - Math.max(a.in, b.in)).toBeLessThan(2)
    expect(b.in).toBeGreaterThanOrEqual(0)
    expect(b.out).toBeLessThanOrEqual(flat.endSec + 0.01)
    expect(b.out - b.in).toBeCloseTo(35, 3)
    expect(again.fadeOutSec).toBeGreaterThan(1)
    if (b.in > 0) expect(again.fadeInSec).toBeGreaterThan(0.2)
  })
  it('hết bài mới thì quay lại bài dùng lâu nhất', () => {
    const t = (n: string): LibTrack => ({ path: n, title: n, durationSec: 120, bpm: 120, mood: 'dramatic', scores: {} as LibTrack['scores'], manual: true, source: 'capcut', naturalEnd: false, energy: 0.7 })
    const [a, b, c] = ['a', 'b', 'c'].map(t)
    expect(pickTrack([a, b, c], 'dramatic', 30, { exclude: new Set(['b', 'c', 'a']), seed: 1, near: true })?.path).toBe('b')
  })
})

describe('giọng CapCut cho nhiều video', () => {
  const lines = ['Bếp điện từ không có lửa.', 'Bếp điện từ nấu rất nhanh.', 'Bếp điện từ dễ lau chùi.', 'Lưu lại để xem sau nhé.']
  const content = (files: { i: number; name: string; start: number }[]) => ({
    materials: { audios: files.map((f) => ({ id: `a${f.i}`, type: 'text_to_audio', name: f.name, path: `##_draftpath_placeholder_0E-1_##/textReading/${f.i}.wav` })) },
    tracks: [{ segments: files.map((f) => ({ material_id: `a${f.i}`, target_timerange: { start: f.start * 1e6, duration: 1e6 } })) }],
  })
  const at = chunkStarts(lines)
  const file = (i: number) => ({ i, name: `${lines[i].slice(0, 10)}...`, start: at[i] })
  it('nhiều câu mở bằng cùng mấy chữ mà sót một câu: không lấy nhầm giọng câu khác', () => {
    expect(voicesIn(content([file(1), file(2), file(3)]), 'D:/n', lines, () => true)).toEqual([null, 'D:/n/textReading/1.wav', 'D:/n/textReading/2.wav', 'D:/n/textReading/3.wav'])
  })
  it('CapCut bỏ sót vài câu: tạo lại đúng những câu đó một lần, câu có rồi không tạo lại', async () => {
    const made: string[][] = []
    const folders: string[] = []
    const closed: string[] = []
    const write = (folder: string, chunks: string[], skip: number[]): void => {
      const s = chunkStarts(chunks)
      const files = chunks.flatMap((c, i) => (skip.includes(i) ? [] : [{ i, name: `${c.slice(0, 10)}...`, start: s[i] }]))
      for (const f of files) writeFileSync(join(folder, 'textReading', `${f.i}.wav`), 'x')
      writeFileSync(join(folder, 'draft_content.json'), JSON.stringify(content(files)))
    }
    const said: string[] = []
    const tts = capcutTts({
      bins: {} as FfmpegBins,
      indexFile: join(dir, 'giong.json'),
      pollMs: 5,
      stallMs: 40,
      auto: { voice: 'Nguồn nhỏ', run: async ({ folder }) => (write(folder, made[folders.indexOf(folder)], folders.indexOf(folder) ? [] : [1, 3]), { credits: false }), close: async (f) => void closed.push(f), again: () => false },
      create: async (p) => {
        const folder = join(dir, `giong-${folders.length}`)
        mkdirSync(join(folder, 'textReading'), { recursive: true })
        folders.push(folder)
        made.push(p.tracks[0].clips.map((c) => (c as TextClip).text))
        return { name: p.name, folder, opened: false }
      },
    })
    await tts.prepare!([lines.slice(0, 2).join(' '), lines.slice(2).join(' ')], { name: 'Năm video', say: (m) => void said.push(m) })
    expect(made).toEqual([lines, [lines[1], lines[3]]])
    expect(closed).toEqual(folders)
    expect(said.join()).toContain('bỏ sót 2/4 câu')
  })

  // máy CapCut giả: mỗi dự án một thư mục, `press` = giọng thật sự được bấm và các câu bị sót
  const studio = (name: string) => {
    const folders: string[] = []
    const texts: string[][] = []
    const asked: (string | undefined)[] = []
    let press = (voice: string, _n: number): { tone: string; skip: number[] } => ({ tone: voice, skip: [] })
    const client = (auto: string, want?: string) =>
      capcutTts({
        bins: {} as FfmpegBins,
        indexFile: join(dir, `${name}.json`),
        pollMs: 5,
        stallMs: 40,
        ...(want ? { want } : {}),
        auto: {
          voice: auto,
          run: async ({ folder, voice }) => {
            asked.push(voice)
            const n = folders.indexOf(folder)
            const { tone, skip } = press(voice ?? auto, n)
            const s = chunkStarts(texts[n])
            const files = texts[n].flatMap((c, i) => (skip.includes(i) ? [] : [{ i, name: `${c.slice(0, 10)}...`, start: s[i] }]))
            for (const f of files) writeFileSync(join(folder, 'textReading', `${f.i}.wav`), 'x')
            const c = content(files)
            writeFileSync(join(folder, 'draft_content.json'), JSON.stringify({ ...c, materials: { audios: c.materials.audios.map((a) => ({ ...a, tone_type: tone })) } }))
            return { credits: true }
          },
          close: async () => undefined,
          again: () => false,
        },
        create: async (p) => {
          const folder = join(dir, `${name}-${folders.length}`)
          mkdirSync(join(folder, 'textReading'), { recursive: true })
          folders.push(folder)
          texts.push(p.tracks[0].clips.map((c) => (c as TextClip).text))
          return { name: p.name, folder, opened: false }
        },
      })
    return { folders, asked, client, onPress: (f: typeof press) => void (press = f) }
  }
  const say = [lines.join(' ')]

  it('câu tạo bù đọc bằng đúng giọng của các câu đã có, dù app bấm nhầm giọng lúc đầu', async () => {
    const s = studio('bu')
    s.onPress((voice, n) => (n ? { tone: voice, skip: [] } : { tone: 'Giọng nam trầm', skip: [2] }))
    const c = s.client('Nguồn nhỏ ngọt ngào')
    await c.prepare!(say, { name: 'x' })
    expect(s.asked).toEqual(['Nguồn nhỏ ngọt ngào', 'Giọng nam trầm'])
    expect(c.notes!.filter((n) => n.includes('bấm nhầm'))).toHaveLength(1)
    expect(c.notes!.filter((n) => n.includes('tốn điểm'))).toHaveLength(1)
    // dựng lại: không lấy giọng nhầm nữa
    s.onPress((voice) => ({ tone: voice, skip: [] }))
    await s.client('Nguồn nhỏ ngọt ngào').prepare!(say, { name: 'x' })
    expect(s.asked.at(-1)).toBe('Nguồn nhỏ ngọt ngào')
    expect(s.folders).toHaveLength(3)
  })
  it('đổi giọng rồi dựng lại cùng lời: đọc giọng mới; giọng đã đọc rồi thì dùng lại, không tạo thêm', async () => {
    const s = studio('doi')
    const run = async (auto: string, want?: string): Promise<number> => (await s.client(auto, want).prepare!(say, { name: 'x' }), s.folders.length)
    expect(await run('Nguồn nhỏ ngọt ngào')).toBe(1)
    // chỉ đích danh đúng giọng đã đọc (gõ thiếu dấu cũng nhận ra) → không tốn điểm lần nữa
    expect(await run('Nguồn nhỏ ngọt ngào', 'Nguồn nhỏ ngọt ngào')).toBe(1)
    expect(await run('nguon nho ngot ngao', 'nguon nho ngot ngao')).toBe(1)
    expect(await run('Giọng nữ dễ thương', 'Giọng nữ dễ thương')).toBe(2)
    expect(s.asked).toEqual(['Nguồn nhỏ ngọt ngào', 'Giọng nữ dễ thương'])
    expect(await run('Giọng nữ dễ thương', 'Giọng nữ dễ thương')).toBe(2)
    expect(await run('Nguồn nhỏ ngọt ngào', 'Nguồn nhỏ ngọt ngào')).toBe(2)
    expect(await run('Nguồn nhỏ ngọt ngào')).toBe(2)
  })
})

// ───────── cả lượt dựng: hàng đợi thật, FFmpeg thật; Claude, giọng, nhạc giả ─────────

describe('dựng 5 video một lượt', () => {
  let bins: FfmpegBins
  const src = join(dir, 'nguon')
  const names = ['bep-gas', 'binh-gas', 'bep-dien', 'noi-inox', 'van-khoa', 'nuoc-soi', 'lau-bep']
  const beats = Array.from({ length: 200 }, (_, i) => i * 0.5)
  const feat: MusicFeatures = { v: 1, durationSec: 100, bpm: 120, beats, barSec: 2, downbeats: beats.filter((_, i) => i % 4 === 0), loudness: Array.from({ length: 100 }, (_, i) => 0.5 + 0.4 * Math.sin(i / 7)), energy: 0.7, brightness: 0.4, dynamics: 0.4, peak: { start: 40, end: 56 }, endSec: 100, naturalEnd: false, beatConfidence: 0.9 }
  const song = (n: string): LibTrack => ({ path: join(dir, `${n}.mp3`), title: `${n} cinematic trailer`, durationSec: 100, bpm: 120, mood: 'dramatic', scores: {} as LibTrack['scores'], source: 'capcut', naturalEnd: false, energy: 0.7 })
  const songs = ['Một', 'Hai', 'Ba'].map(song)
  let read: string[] = []
  let prepared: string[][] = []
  let broken = ''
  let queue: JobQueue
  const drafts: { name: string; project: Project }[] = []

  beforeAll(async () => {
    bins = await resolveFfmpeg()
    mkdirSync(src, { recursive: true })
    for (const n of names) writeFileSync(join(src, `${n}.mp4`), n)
    for (const s of songs) writeFileSync(s.path, 'x')
    const meta = { path: '', kind: 'video' as const, meta: { duration: 9e6, width: 1080, height: 1920, fps: 30, hasAudio: false } }
    queue = new JobQueue({
      dataDir: join(dir, 'jobs'),
      voiceDir: join(dir, 'voice'),
      bins,
      probe: async (path) => ({ ...meta, path }) as never,
      motion: async () => null,
      claude: async () => null,
      brain: async () => ({ apiKey: 'x', model: 'claude-test' }),
      tts: async () => ({
        cfg: { type: 'capcut', voice: '' },
        client: {
          id: 'gia',
          voice: 'giả',
          fresh: true,
          prepare: async (texts: string[]) => void prepared.push(texts),
          synthesize: async (text: string, base: string) => {
            if (broken && text.includes(broken)) throw new Error('giọng hỏng')
            read.push(text)
            const words = text.split(/\s+/)
            const sec = words.length * 0.25
            await runFfmpegCapture(bins, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `sine=f=300:d=${sec}`, '-c:a', 'aac', `${base}.m4a`])
            return { path: `${base}.m4a`, words: words.map((w, i) => ({ text: w, start: i * 0.25, end: i * 0.25 + 0.24 })) }
          },
        },
      }) as never,
      music: { library: async () => songs, features: async () => feat },
      sfx: async (id) => join(dir, `${id}.wav`),
      style: async (id) => BUILTIN_STYLES.find((s) => s.id === id) ?? BUILTIN_STYLES[0],
      brand: async () => null,
      projectsDir: async () => join(dir, 'du-an'),
      outDir: async () => join(dir, 'ra'),
      capcut: async (project) => (drafts.push({ name: project.name, project }), { name: project.name, folder: dir, notes: [] }),
      onEvent: () => undefined,
    })
    await queue.init()
  }, 60_000)

  const build = async (template: TemplateJobInput['template'], count = 5): Promise<JobState> => {
    read = []
    prepared = []
    drafts.length = 0
    const id = queue.submit({ name: 'Bình gas', sourceFolders: [src], count, seed: 3, export: { on: false, quality: 'draft', hardware: false }, capcut: { on: true }, template }).id
    for (;;) {
      const s = await queue.waitFor(id, 30)
      if (s.status !== 'queued' && s.status !== 'running') return s
    }
  }
  const voicesOf = (p: Project): string[] => p.assets.filter((a) => a.path?.includes(join(dir, 'voice'))).map((a) => a.path!)
  const songOf = (p: Project) => {
    const a = p.assets.find((x) => songs.some((s) => s.path === x.path))!
    const c = p.tracks.flatMap((t) => t.clips).find((x) => 'assetId' in x && x.assetId === a.id) as { sourceIn?: number; trimIn?: number }
    return { path: a.path, from: c }
  }
  const words = (p: Project): string => p.tracks.flatMap((t) => t.clips).flatMap((c) => (c.type === 'text' ? [(c as TextClip).text] : [])).join(' ')
  const opening = (p: Project): string => {
    const first = p.tracks.flatMap((t) => (t.type === 'video' ? t.clips : [])).sort((a, b) => a.start - b.start)[0] as { assetId?: string }
    return p.assets.find((a) => a.id === first.assetId)?.name ?? ''
  }
  const only = <T,>(xs: T[]): number => new Set(xs.map((x) => JSON.stringify(x))).size

  it('Claude viết: 5 kịch bản, 5 giọng đọc, 5 tít, 5 cảnh mở đầu; nhạc chỉ lặp khi hết bài và lấy đoạn khác', async () => {
    claude((p) => (howMany(p) ? { scripts: TALES.slice(0, howMany(p)).map((t, i) => asReply(t, [`c${i + 1}`])) } : null))
    const s = await build({ id: 'knowledge', params: { topic: 'Nhiều vụ nổ bình gas, chuyển sang bếp điện từ' } })
    expect(s.status, s.error ?? s.message).toBe('done')
    expect(s.plan?.scripts?.map((x) => x.angle)).toEqual(TALES.slice(0, 5).map((t) => t.angle))
    // mỗi video hai câu đọc riêng, đưa sang CapCut đúng một lần
    expect(only(read)).toBe(10)
    expect(prepared).toHaveLength(1)
    expect(prepared[0]).toHaveLength(10)
    TALES.slice(0, 5).forEach((t, i) => {
      const v = voicesOf(drafts[i].project)
      expect(v).toHaveLength(2)
      expect(prepared[0][i * 2]).toBe(t.hook)
      expect(words(drafts[i].project)).toContain(t.says[0].split(' ')[0])
      expect(drafts[i].name).toBe(`${t.title} — video ${i + 1}`)
    })
    expect(only(drafts.flatMap((d) => voicesOf(d.project)))).toBe(10)
    expect(s.variants.map((v) => v.title)).toEqual(TALES.slice(0, 5).map((t) => t.title))
    expect(only(drafts.map((d) => opening(d.project)))).toBe(5)
    const played = drafts.map((d) => songOf(d.project))
    expect(only(played.slice(0, 3).map((x) => x.path))).toBe(3)
    expect(only(played.map((x) => [x.path, x.from.sourceIn ?? x.from.trimIn]))).toBe(5)
    expect(s.notes?.join()).toContain('Kho nhạc chỉ có 3 bài')
  }, 60_000)

  it('(0.17) chỉ nhạc và chữ: không gọi giọng đọc, mỗi video một bài chữ, dài gần số giây đã đặt', async () => {
    const line = (text: string, i: number) => ({ text, label: '', clips: [`c${i + 1}`], nearClips: [], scene: '', sceneEn: '' })
    const wrote = (t: Tale, i: number) => ({ angle: t.angle, hook: t.title, kicker: 'THỬ LIỀN', hookClip: `c${i + 1}`, lines: [...t.says.map((x) => x.split(' ').slice(0, 6).join(' ')), `Xem kỹ chỗ này nhé ${t.title}`].map(line), ending: `Nhớ lưu lại bài ${t.title.toLowerCase()}`, hookClips: [], endingClips: [], missingInfo: [] })
    claude((p) => (/VIẾT (\d) BÀI/.test(p) ? { scripts: TALES.slice(0, Number(/VIẾT (\d) BÀI/.exec(p)![1])).map(wrote) } : null))
    const s = await build({ id: 'beauty', params: { topic: 'Bếp sạch mỗi tối', form: 'text', durationSec: 18 } }, 3)
    expect(s.status, s.error ?? s.message).toBe('done')
    expect([read.length, prepared.length]).toEqual([0, 0])
    expect(s.timings?.voice).toBeUndefined()
    expect(only(drafts.map((d) => words(d.project)))).toBe(3)
    drafts.forEach((d, i) => {
      expect(voicesOf(d.project)).toEqual([])
      expect(words(d.project)).toContain(TALES[i].title)
      expect(d.project.tracks.find((t) => t.role === 'music')?.clips.length).toBeGreaterThan(0)
      expect(s.variants[i].durationSec).toBeGreaterThan(14)
      expect(s.variants[i].durationSec).toBeLessThan(23)
    })
    expect(only(drafts.map((d) => opening(d.project)))).toBe(3)
  }, 60_000)

  it('một video hỏng giọng thì chỉ video đó lỗi', async () => {
    claude((p) => (howMany(p) ? { scripts: TALES.slice(0, howMany(p)).map((t) => asReply(t)) } : null))
    broken = TALES[1].hook
    const s = await build({ id: 'knowledge', params: { topic: 'Bếp gas an toàn' } }, 3)
    broken = ''
    expect(s.status).toBe('done')
    expect(s.variants.map((v) => v.status)).toEqual(['done', 'error', 'done'])
    expect(s.variants[1].error).toContain('video 2')
  }, 60_000)

  it('Thời sự: video 1 đọc đúng câu đã ghi, các video sau có câu mở đầu, lời và tít riêng', async () => {
    claude((p) => (/VIẾT THÊM/.test(p) ? { videos: TALES.slice(1, 1 + howMany(p)).map((t) => ({ angle: t.angle, hook: t.hook, kicker: 'CẦN BIẾT', headline: t.title, narration: t.says.join(' ') })) } : null))
    const s = await build({ id: 'news', params: { hook: { text: TALES[0].hook }, body: { form: 'voice', narration: TALES[0].says.join(' ') }, vary: true } }, 3)
    expect(s.status, s.error ?? s.message).toBe('done')
    expect(prepared[0].filter((_, i) => i % 2 === 0)).toEqual(TALES.slice(0, 3).map((t) => t.hook))
    expect(only(drafts.flatMap((d) => voicesOf(d.project)))).toBe(6)
    expect(words(drafts[1].project).toLowerCase()).toContain(TALES[1].title.toLowerCase())
    expect(words(drafts[2].project).toLowerCase()).toContain(TALES[2].title.toLowerCase())
  }, 60_000)

  it('chọn đọc chung một bài thì vẫn như cũ: một giọng, khác cảnh', async () => {
    const t = TALES[3]
    claude((p) => (howMany(p) ? null : /KỊCH BẢN|kịch bản video ngắn/.test(p) ? asReply(t) : null))
    const s = await build({ id: 'knowledge', params: { topic: 'gas', hook: t.hook, points: t.says.map((say) => ({ title: 'Gioăng', say })), ending: t.end } }, 2)
    expect(s.status, s.error ?? s.message).toBe('done')
    expect(prepared[0]).toHaveLength(2)
    expect(voicesOf(drafts[0].project)).toEqual(voicesOf(drafts[1].project))
    expect(drafts.map((d) => d.name)).toEqual(['Bình gas — bản 1', 'Bình gas — bản 2'])
    expect(existsSync(s.variants[0].projectFile!)).toBe(true)
    expect(JSON.parse(readFileSync(join(s.outDir!, 'report.json'), 'utf8')).scripts).toBeUndefined()
  }, 60_000)
})
