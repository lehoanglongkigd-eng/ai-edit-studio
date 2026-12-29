/** (0.16) màn chính mới: đang ở bước nào, còn mấy phút, cần bạn làm gì; «Dùng lại lệnh»; «Viết lại bài này»; bấm Dựng thiếu ô nào thì chỉ đúng ô đó */
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BOX_TONES } from '@shared/box-tones'
import type { CapcutStyle } from '@shared/capcut-style'
import { buildCommand, commandGaps, commandMinutes, coverOf, draftOfJob, draftTitle, emptyCommand, scriptKey, targetOf, vibeHints, voiceCost, wantsVoice, withVoice, type CommandDraft } from '@shared/command'
import { TemplateJobSchema, type JobState, type JobVariant, type TemplateJobInput } from '@shared/templates/job'
import { aboutMinutes, doneLine, jobHead, jobTitle, leftSec, needCopy, needFar, reviewNotes, SCAN_FROM, SCAN_TO, sizeOfJob, sizeSec, stepAt, stepNames, videoAt, videoLine, videoPart, videoShort, videoTitle } from '@shared/templates/progress'
import { freshSec, gather, jobShot, keepFiles, sourceFiles, spread, threeOf, type SourceFile } from '@shared/templates/shots'
import { takeOf, topicOf } from '@shared/templates/takes'
import { setClaudeFactory, UsageMeter } from '../src/main/brain/claude/client'
import type { ClipInfo } from '../src/main/templates/grid'
import { writeScripts } from '../src/main/templates/points/script'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getVersion: () => '0', isPackaged: false } }))
afterEach(() => setClaudeFactory(null))

const NOW = new Date(2026, 11, 28, 14, 30).getTime()
const input = (params: object = {}, more: object = {}): TemplateJobInput => ({ sourceFolders: ['/s'], count: 3, capcut: { on: true }, export: { on: false }, template: { id: 'knowledge', params: { topic: 'Bình gas mini nổ vì đâu', voice: { type: 'capcut', voice: 'Nguồn nhỏ' }, ...params } }, ...more }) as TemplateJobInput
const state = (over: Partial<JobState> = {}, at: JobVariant['status'][] = ['queued', 'queued', 'queued'], job = input()): JobState => ({
  id: 'job_1',
  job: TemplateJobSchema.parse(job),
  status: 'running',
  progress: 0,
  stage: 'source',
  message: '',
  variants: at.map((status, i) => ({ index: i + 1, status, warnings: [] })),
  createdAt: NOW - 200_000,
  startedAt: NOW - 200_000,
  ...over,
})

describe('đang ở bước nào', () => {
  it('năm bước theo đúng thứ tự, lúc chờ giọng luôn là bước tạo giọng', () => {
    expect(stepNames(state().job)).toEqual(['Xem source', 'Viết lời', 'Tạo giọng', 'Ghép cảnh', 'Sang CapCut'])
    expect(stepNames(TemplateJobSchema.parse(input({}, { capcut: { on: false }, export: { on: true } })))[4]).toBe('Xuất video')
    // lượt dựng từ bản 0.16 trở về trước nằm trên đĩa chưa ghi dạng video: coi là đọc lời, đừng hỏng cả màn hình
    const old = state()
    delete (old.job.template.params as { form?: string }).form
    expect([stepNames(old.job), stepAt({ ...old, progress: 0.37 }), jobHead(old, NOW).title]).toEqual([stepNames(state().job), 1, 'Đang dựng 3 video'])
    expect([0.1, 0.32, 0.385, 0.45].map((progress) => stepAt(state({ progress })))).toEqual([0, 1, 2, 3])
    expect(stepAt(state({ progress: 0.1, need: { kind: 'voice', project: 'x' } }))).toBe(2)
    expect(stepAt(state({ progress: 0.95, stage: 'capcut' }, ['done', 'done', 'running']))).toBe(4)
    expect(stepAt(state({ progress: 1, status: 'done' }, ['done', 'done', 'done']))).toBe(5)
  })
  it('từng video: xong, đang ghép, đang chờ, lỗi, dừng giữa chừng', () => {
    const s = state({ progress: 0.4 + 0.58 / 3 + 0.05 }, ['done', 'running', 'queued'])
    s.variants[0].durationSec = 41.2
    expect([0, 1, 2].map((i) => videoAt(s, i))).toEqual(['done', 'run', 'wait'])
    expect([0, 1, 2].map((i) => videoLine(s, i))).toEqual(['Xong, dài 41 giây', expect.stringMatching(/^Đang ghép cảnh, \d+%$/), 'Đang chờ'])
    expect(videoPart(s, 0)).toBe(1)
    expect(videoPart(s, 1)).toBeCloseTo(0.05 / (0.58 / 3))
    expect(videoLine({ ...s, need: { kind: 'voice', project: 'x' } }, 2)).toBe('Chờ giọng đọc')
    expect(videoLine(state({ status: 'cancelled' }, ['done', 'cancelled']), 1)).toBe('Chưa dựng')
    expect(videoLine(state({ status: 'done' }, ['done', 'error']), 1)).toBe('Chưa dựng được')
    // khung hẹp trên điện thoại nói ngắn hơn, cùng một chuyện
    expect([0, 1, 2].map((i) => videoShort(s, i))).toEqual(['41 giây', '26%', 'Đang chờ'])
    expect(videoShort({ ...s, need: { kind: 'voice', project: 'x' } }, 2)).toBe('Chờ giọng')
  })
  it('còn mấy phút: chưa ghép video nào thì theo số đo cũ, ghép rồi thì theo tốc độ của chính lượt này', () => {
    const all = leftSec(state({ progress: 0.05, startedAt: NOW }), NOW)
    expect(all).toBeCloseTo(sizeSec(sizeOfJob(state().job, true)), 0)
    // hai video mất 100 giây thì video cuối còn chừng 50 giây
    const s = state({ progress: 0.4 + (0.58 / 3) * 2, startedAt: NOW - 160_000, timings: { source: 20, script: 40 } }, ['done', 'done', 'running'])
    expect(leftSec(s, NOW)).toBeCloseTo(50, 0)
    // (0.18) source mới: một phần tư số clip mất 30 giây thì phần còn lại chừng 90 giây, không phải vài giây như source đã xem
    const at = (part: number, sec: number): number => leftSec(state({ progress: SCAN_FROM + part * (SCAN_TO - SCAN_FROM), startedAt: NOW - sec * 1000 }), NOW) - all
    expect(at(0.25, 30)).toBeCloseTo(90 - 4, 0)
    expect(at(1, 120)).toBeCloseTo(-4, 0)
    expect([20, 70, 200].map(aboutMinutes)).toEqual(['chưa tới 1 phút', 'khoảng 1 phút', 'khoảng 3 phút'])
  })
})

describe('nói với người dùng', () => {
  it('đầu màn: đang dựng, cần bạn, xong, lỗi, huỷ', () => {
    expect(jobHead(state({ progress: 0.1 }), NOW)).toEqual({ title: 'Đang dựng 3 video', note: expect.stringMatching(/^Còn khoảng \d+ phút\. Tới bước tạo giọng, app mượn chuột của bạn khoảng 20 giây\.$/) })
    expect(jobHead(state({ progress: 0.7 }, ['done', 'running', 'queued']), NOW).note).toMatch(/^Xong 1 video, còn .+\. Bạn cứ dùng máy bình thường\.$/)
    expect(jobHead(state({ need: { kind: 'voice', project: 'Giọng' } }), NOW).title).toBe('Đang dừng ở bước tạo giọng')
    const done = state({ status: 'done', progress: 1, finishedAt: NOW, startedAt: NOW - 240_000 }, ['done', 'done', 'done'])
    done.variants.forEach((v) => (v.capcut = { name: 'x', folder: 'x', notes: [] }))
    expect(jobHead(done, NOW)).toEqual({ title: '3 video đã nằm trong CapCut', note: 'Xong lúc 14:30, mất 4 phút. Mở CapCut để xem lại rồi xuất.' })
    expect(doneLine(done)).toBe('Xong lúc 14:30, mất 4 phút.')
    expect(jobHead(state({ status: 'error', error: 'Không thấy thư mục D:\\x' }), NOW)).toEqual({ title: 'Chưa dựng được video', note: 'Không thấy thư mục D:\\x' })
    expect(jobHead(state({ status: 'cancelled' }), NOW).title).toBe('Đã huỷ lượt dựng này')
  })
  it('chờ giọng: nói vì sao app chưa bấm được bằng câu trọn vẹn, kèm từng bước; đang bấm thì không có bước nào', () => {
    const need = { kind: 'voice' as const, project: 'Giọng đọc - Bếp', voice: 'Nguồn nhỏ', total: 6 }
    const a = needCopy({ ...need, why: 'CapCut không mở được dự án giọng', retry: true })
    expect(a.body).toBe('App chưa tự bấm được: CapCut không mở được dự án giọng. Có đủ giọng là app dựng tiếp ngay.')
    expect(a.steps).toHaveLength(3)
    expect(a.steps[2]).toContain('«Nguồn nhỏ»')
    expect(needCopy({ ...need, why: 'app đã bấm «Tạo lời nói» nhưng CapCut chưa trả giọng về' }).body).toMatch(/^App đã bấm «Tạo lời nói» nhưng CapCut chưa trả giọng về\. /)
    expect(needCopy({ ...need, have: 4 }).body).toMatch(/^CapCut mới tạo 4 trên 6 câu\. /)
    expect(needCopy(need).body).toBe('Có đủ giọng là app dựng tiếp ngay.')
    expect(needCopy({ ...need, kind: 'hands' }).steps).toEqual([])
    // (0.17) CapCut đang mở dự án khác: có nút cho app đóng giúp, không bắt tự bấm từng bước
    expect([needCopy({ ...need, retry: true }).go, needCopy(need).go]).toEqual(['Cho app bấm lại', undefined])
    expect(needCopy({ ...need, kind: 'open', retry: true })).toMatchObject({ title: 'CapCut đang mở một dự án khác', steps: [], go: 'Đóng dự án đó, làm tiếp' })
    expect(jobHead(state({ need: { kind: 'open', project: 'Giọng' } }), NOW).title).toBe('Đang dừng ở bước tạo giọng')
  })
  it('xem trên điện thoại: chỉ nói việc làm được từ xa, không bảo «máy bạn», không ghi lệnh từ đâu', () => {
    const need = { kind: 'voice' as const, project: 'Giọng đọc - Bếp', voice: 'Nguồn nhỏ', total: 6 }
    expect(needFar({ ...need, why: 'CapCut không mở được dự án giọng', retry: true })).toEqual({ title: 'App đang chờ tạo giọng', body: 'App chưa tự bấm được: CapCut không mở được dự án giọng. Ở xa máy thì bấm nút này để app thử lại.', go: 'Cho app bấm lại' })
    expect(needFar({ ...need, have: 4 })).toEqual({ title: 'App đang chờ tạo giọng', body: 'CapCut mới tạo 4 trên 6 câu. Việc này cần người ngồi ở máy tính: trong CapCut, mở dự án «Giọng đọc - Bếp» rồi tạo giọng «Nguồn nhỏ».' })
    expect(needFar({ ...need, kind: 'open', retry: true })).toMatchObject({ go: 'Đóng dự án đó, làm tiếp', body: expect.stringContaining('trên máy tính') })
    expect(needFar({ ...need, kind: 'hands' })).toBeNull()
    expect(jobHead(state({ progress: 0.1 }), NOW, true).note).toMatch(/^Còn khoảng \d+ phút\. Tắt điện thoại cũng được, máy tính vẫn làm\.$/)
    const done = state({ status: 'done', finishedAt: NOW, startedAt: NOW - 240_000 }, ['done'], { ...input(), origin: 'phone' })
    done.variants[0].capcut = { name: 'x', folder: 'x', notes: [] }
    expect(jobHead(done, NOW, true).note).toBe('Xong lúc 14:30, mất 4 phút. Trên máy tính, mở CapCut để xem lại rồi xuất.')
  })
  it('tên lượt dựng lấy theo chủ đề', () => {
    expect(jobTitle(TemplateJobSchema.parse(buildCommand({ ...emptyCommand(), folders: ['/s'], topic: 'Bình gas mini nổ vì đâu' }, targetOf('knowledge', []), { capcut: true })))).toBe('Bình gas mini nổ vì đâu')
    expect(jobTitle(TemplateJobSchema.parse(input({}, { name: 'Đợt quay tháng 12' })))).toBe('Đợt quay tháng 12')
    // mẫu của tôi: lượt mới mang tên chủ đề; lượt cũ lỡ mang tên mẫu thì vẫn hiện đúng chủ đề
    const long = { ...style, name: 'Đừng bao giờ chủ quan khi dùng bình gas, một phút lơ là có thể trả giá' }
    const made = buildCommand({ ...emptyCommand(), folders: ['/s'], pick: long.id, topic: 'Bếp từ khác bếp ga ra sao' }, targetOf(long.id, [long]), { capcut: true })
    expect(made.name).toBe('Bếp từ khác bếp ga ra sao')
    const old = TemplateJobSchema.parse({ ...made, name: long.name.slice(0, 49) })
    expect([jobTitle(old, [long]), jobTitle(old)]).toEqual(['Bếp từ khác bếp ga ra sao', long.name.slice(0, 49)])
  })
  it('chỗ nên xem lại: của từng video trước, bỏ câu trùng và dấu mũi tên', () => {
    const s = state({ status: 'done', notes: ['Thiếu cảnh → lấy cảnh gần nhất'] }, ['done', 'done'])
    s.variants[1].warnings = ['Dài hơn bạn đặt 7 giây']
    expect(reviewNotes(s)).toEqual(['Video 2: Dài hơn bạn đặt 7 giây', 'Thiếu cảnh, lấy cảnh gần nhất'])
  })
  it('tít trong khung: tít đã dựng, rồi tới kịch bản, rồi tới câu hay chủ đề riêng của từng video; không video nào mượn chủ đề chung', () => {
    const script = (headline: string) => ({ hook: 'Mở', hookTitle: 'Tít kịch bản', headline, points: [], ending: '' })
    const s = state({ plan: { topic: '', clips: [], script: script('Một'), scripts: [script('Một'), script('Hai')], sec: 30, costUsd: 0, warnings: [] } })
    s.variants[0].title = 'Tít đã dựng'
    expect([0, 1, 2].map((i) => videoTitle(s, i))).toEqual(['Tít đã dựng', 'Hai', 'Một'])
    const early = (params: object, count = 3, id = 'knowledge') => {
      const job = { sourceFolders: ['/s'], count, template: { id, params: { topic: 'Bình gas mini nổ vì đâu', ...params } } } as TemplateJobInput
      return [0, 1, 2].slice(0, count).map((i) => videoTitle(state({}, undefined, job), i))
    }
    expect(early({}, 1)).toEqual(['Bình gas mini nổ vì đâu'])
    expect(early({})).toEqual(['', '', ''])
    expect(early({ topics: ['Nguyên nhân: van cũ', '', 'chuyện nhà tôi'] })).toEqual(['Nguyên nhân', '', 'chuyện nhà tôi'])
    const points = [{ title: 'Khoá van', say: 'Khoá van lại ngay.' }]
    expect(early({ hook: 'Có mùi gas thì làm gì?', points, vary: true, topics: ['', 'Tính năng', ''] })).toEqual(['Có mùi gas thì làm gì?', 'Tính năng', ''])
    expect(early({ hook: 'Có mùi gas thì làm gì?', points })).toEqual(Array(3).fill('Có mùi gas thì làm gì?'))
    expect(early({ scripts: ['Một', 'Hai', 'Ba'].map((hook) => ({ hook, points })) })).toEqual(['Một', 'Hai', 'Ba'])
    const news = { hook: { text: 'Mưa lớn ngập nhiều tuyến đường' }, body: { form: 'voice', ai: true }, vary: true, topics: ['Diễn biến', 'Hậu quả', ''] }
    expect(early(news, 3, 'news')).toEqual(['Mưa lớn ngập nhiều tuyến đường', 'Hậu quả', ''])
  })
})

describe('hình trong khung', () => {
  it('(0.18) clip đã bỏ thì không còn trong khung, dù đường dẫn ghi khác kiểu gạch, chữ hoa hay dấu tiếng Việt', () => {
    const files = ['D:\\Quay\\Bếp ga\\A.MOV', 'D:\\Quay\\Bếp ga\\b.mp4', 'D:\\Quay\\Bếp ga 2\\A.MOV'].map((path) => ({ path }))
    const left = (drop?: string[]): string[] => keepFiles(files, drop).map((f) => f.path.split('\\').slice(-2).join('/'))
    expect(left()).toHaveLength(3)
    expect(left([])).toHaveLength(3)
    expect(left(['d:/quay/bếp ga/a.mov'])).toEqual(['Bếp ga/b.mp4', 'Bếp ga 2/A.MOV'])
    expect(left(['D:\\Quay\\Bếp ga\\b.mp4'.normalize('NFD')])).toEqual(['Bếp ga/A.MOV', 'Bếp ga 2/A.MOV'])
    expect(left(['D:\\Quay\\không có.mp4'])).toHaveLength(3)
  })

  const file = (path: string, sec: number, kind: SourceFile['kind'] = 'video'): SourceFile => ({ path, kind, sec })
  it('chưa có kịch bản: rải đều source, ít clip hơn khung thì lấy những giây khác nhau, có clip thì không lấy ảnh', () => {
    const files = ['a', 'b', 'c', 'd', 'e', 'f'].map((p) => file(p, 10))
    expect([0, 1, 2].map((i) => spread(files, i, 3))).toEqual([{ path: 'b', sec: 1 }, { path: 'd', sec: 1 }, { path: 'f', sec: 1 }])
    expect([0, 1, 2].map((i) => spread([file('a', 8), file('anh', 0, 'image')], i, 3))).toEqual([{ path: 'a', sec: 2 }, { path: 'a', sec: 4 }, { path: 'a', sec: 6 }])
    expect(spread([file('anh', 0, 'image')], 0, 1)).toEqual({ path: 'anh' })
    expect(spread([], 0, 1)).toBeNull()
    expect(threeOf(files)).toHaveLength(3)
    expect(threeOf(files.slice(0, 1))).toHaveLength(1)
  })
  it('đường dẫn ghép theo đúng kiểu của máy, bỏ file nhạc', () => {
    expect(sourceFiles({ folder: 'D:\\quay', files: [{ name: 'a.mp4', kind: 'video', durationSec: 5 }, { name: 'n.mp3', kind: 'audio', durationSec: 9 }, { name: 'con\\b.jpg', kind: 'image' }] } as never)).toEqual([file('D:\\quay\\a.mp4', 5), file('D:\\quay\\con\\b.jpg', 0, 'image')])
    expect(sourceFiles({ folder: '/Users/x', files: [{ name: 'a.mp4', kind: 'video' }] } as never)).toEqual([file('/Users/x/a.mp4', 0)])
    // (0.18) chỉ clip chưa đo lần nào mới làm lâu thêm; clip dài tính như 30 giây, clip đã bỏ thì thôi
    const some = sourceFiles({ folder: '/x', files: [{ name: 'a.mp4', kind: 'video', durationSec: 8, fresh: true }, { name: 'b.mp4', kind: 'video', durationSec: 8 }, { name: 'c.mp4', kind: 'video', durationSec: 300, fresh: true }] })
    expect([freshSec(some), freshSec(keepFiles(some, ['/x/c.mp4']))]).toEqual([38, 8])
    // thư mục lớn và thư mục con của nó cùng được thêm: mỗi clip chỉ tính một lần
    const clip = (path: string): SourceFile => ({ path, kind: 'video', sec: 5 })
    const scans = { 'D:\\quay': { files: [clip('D:\\quay\\a.mov'), clip('D:\\quay\\ngày 1\\b.mov')] }, 'D:/quay/ngày 1': { files: [clip('D:/quay/ngày 1/b.mov'), clip('D:/quay/ngày 1/c.mov')] }, 'E:\\đang đọc': null }
    expect(gather(Object.keys(scans), scans).map((x) => x.path.split(/[\\/]/).pop())).toEqual(['a.mov', 'b.mov', 'c.mov'])
  })
  it('đang dựng: cảnh đã đặt trên timeline, rồi tới cảnh Claude chọn; xuất xong thì lấy từ chính video đó', () => {
    const clips = ['a', 'b', 'c'].map((id) => ({ id, path: `/s/${id}.mp4`, name: id, kind: 'video', durationSec: 8, order: 0, subject: '', highlights: [] }))
    const plan = { topic: '', clips, scripts: [{ hook: 'Mở', hookTitle: '', headline: '', points: [], ending: '', hookClip: 'b' }, { hook: 'Mở', hookTitle: '', headline: '', points: [{ title: '', say: '', clipIds: ['c'] }], ending: '' }], sec: 30, costUsd: 0, warnings: [] }
    const s = state({ plan: plan as never }, ['done', 'queued', 'queued'])
    expect(jobShot(s, 0)).toEqual({ shot: { path: '/s/b.mp4', sec: 1 }, real: false })
    expect(jobShot(s, 1)).toEqual({ shot: { path: '/s/c.mp4', sec: 1 }, real: false })
    s.variants[0].picks = { hook: { clipId: 'a', from: 2 } } as never
    expect(jobShot(s, 0).shot).toEqual({ path: '/s/a.mp4', sec: 2.4 })
    s.variants[0].videoFile = '/ra/1.mp4'
    expect(jobShot(s, 0)).toEqual({ shot: { path: '/ra/1.mp4', sec: 1 }, real: true })
  })
})

const style: CapcutStyle = { id: 'cc_1', name: 'Mẫu link', kind: 'knowledge', from: ['clip'], link: 'https://www.tiktok.com/@a/video/1', createdAt: '2026-12-01', shotSec: 2, transPerMin: 4, transitions: [], music: [], guide: ['Mở bằng câu hỏi'] }
const draft = (over: Partial<CommandDraft>): CommandDraft => ({ ...emptyCommand(), folders: ['D:\\quay'], voice: { type: 'capcut', voice: 'Nguồn nhỏ' }, topic: 'Bình gas mini nổ vì đâu', count: 1, sec: 40, ...over })
const jobOf = (d: CommandDraft, styles = [style]) => TemplateJobSchema.parse(buildCommand(d, targetOf(d.pick, styles), { capcut: true }))

describe('«Dùng lại lệnh»', () => {
  const OWN = 'Mở đầu: Bình gas nổ vì đâu?\n\nBình để sát lửa thì nóng dần, áp suất bên trong tăng theo.\n\nVan cũ hở mà không hay, gas rò ra khắp bếp.\n\nKết: Lưu lại để tối nay kiểm tra.'
  it.each<[string, Partial<CommandDraft>]>([
    ['AI viết', { text: 'nói gần gũi', facts: 'Bếp 2200W', images: 'missing', look: 'slim', mood: 'dramatic' }],
    ['nhiều video, chủ đề riêng', { count: 3, takes: [{ pick: 'Nguyên nhân', text: '' }, { pick: 'Tính năng', text: 'tự ngắt' }, { pick: '', text: 'chuyện nhà tôi' }] }],
    ['tự viết một bài', { script: 'own', own: OWN, topic: '', sec: null }],
    ['tự viết, video sau AI viết khác', { script: 'own', own: OWN, topic: '', sec: null, count: 3 }],
    ['tự viết, đọc chung', { script: 'own', own: OWN, topic: '', sec: null, count: 3, same: true }],
    ['tự viết hai bài', { script: 'own', own: `=== Video 1 ===\n\n${OWN}\n\n=== Video 2 ===\n\nMở đầu: Van kêu xì là lỗi gì?\n\nGioăng cao su đã lão hoá.\n\nThay luôn khi đổi bình.\n\nKết: Nhớ nhé.`, topic: '', sec: null, count: null }],
    ['thời sự', { pick: 'news', topic: 'Mưa lớn chiều nay làm ngập nhiều tuyến đường', text: 'giọng nghiêm túc', count: 2 }],
    ['mẫu học từ link', { pick: 'cc_1', look: 'sample' }],
    ['chưa chọn giọng', { voice: null }],
  ])('%s: lấy lại rồi dựng ra đúng lệnh cũ', (_, over) => {
    const old = jobOf(draft(over))
    const back = draftOfJob(old, [style])
    expect(back).not.toBeNull()
    expect(jobOf(back!).template).toEqual(old.template)
    expect(jobOf(back!).count).toBe(old.count)
    expect(back!.folders).toEqual(['D:\\quay'])
  })
  it('lượt dùng thứ ô soạn không có thì không nhận bừa', () => {
    expect(draftOfJob(TemplateJobSchema.parse(input({ musicPath: '/nhac.mp3' })))).toBeNull()
    expect(draftOfJob(TemplateJobSchema.parse(input({}, { aspect: '16:9' })))).toBeNull()
    expect(draftOfJob(TemplateJobSchema.parse(input({}, { excludeFiles: ['a.mp4'] })))).toBeNull()
    expect(draftOfJob(jobOf(draft({ pick: 'cc_1', look: 'sample' })), [])).not.toBeNull()
  })
  it('chủ đề đã gửi tách lại thành ô chọn và ô ghi', () => {
    for (const t of [{ pick: 'Nguyên nhân', text: '' }, { pick: 'Tính năng', text: 'bếp tự ngắt' }, { pick: '', text: 'chuyện nhà tôi' }]) expect(takeOf(topicOf(t), 'knowledge')).toEqual(t)
  })
})

describe('soạn lệnh', () => {
  const knowledge = targetOf('knowledge', [])
  it('thiếu ô nào thì chỉ đúng ô đó', () => {
    expect(commandGaps(emptyCommand(), knowledge).map((x) => x.at)).toEqual(['folders', 'voice', 'topic'])
    expect(commandGaps(draft({ script: 'own', own: '' }), knowledge)[0].at).toBe('own')
    expect(commandGaps(draft({ text: 'x'.repeat(1001) }), knowledge)[0].at).toBe('text')
    expect(commandGaps(draft({}), knowledge)).toEqual([])
  })
  it('(0.17.1) dạng không giọng mà lời dặn nói tới giọng đọc thì phải hỏi lại', () => {
    const ask = (text: string, over: Partial<CommandDraft> = {}): boolean => {
      const d = draft({ mode: 'text', text, ...over })
      return wantsVoice(d, targetOf(d.pick, [], d.mode))
    }
    // câu thật của người dùng: dặn cách đọc mà clip ra không có giọng
    expect(ask('thời sự, chia sẻ, phân tích, chữ gas đọc thành chữ ga bình thường, kịch tính')).toBe(true)
    for (const x of ['giọng nữ miền Nam', 'lồng tiếng vui vui', 'cho voice trầm', 'đọc chậm thôi', 'thêm giọng đọc']) expect(ask(x), x).toBe(true)
    for (const x of ['', 'giọng văn hài hước', 'giọng điệu nhẹ nhàng', 'không cần giọng đọc', 'không có voice', 'chữ to, dễ đọc', 'người xem đọc kịp']) expect(ask(x), x).toBe(false)
    // đang có giọng, hoặc tự viết từng dòng chữ, thì khỏi hỏi
    expect(ask('đọc chậm thôi', { mode: 'voice' })).toBe(false)
    expect(ask('đọc chậm thôi', { script: 'own', own: 'Một\nHai' })).toBe(false)
  })
  it('(0.17.1) lượt không giọng lấy lại cho có giọng: giữ nguyên lệnh, độ dài về mức quen của dạng có giọng', () => {
    const quiet = draftOfJob(TemplateJobSchema.parse(buildCommand(draft({ mode: 'text', voice: null, sec: null }), knowledge, { capcut: true })))!
    expect(quiet).toMatchObject({ mode: 'text', sec: 20 })
    expect(withVoice(quiet)).toMatchObject({ mode: 'voice', sec: null, topic: 'Bình gas mini nổ vì đâu', folders: ['D:\\quay'] })
    expect(withVoice({ ...quiet, sec: 30 }).sec).toBe(30)
    expect(commandGaps(withVoice(quiet), knowledge).map((x) => x.at)).toEqual(['voice'])
  })
  it('«Tự chọn» đang là gì', () => {
    expect(vibeHints(draft({ topic: 'Nhiều vụ nổ bình gas gần đây' }), knowledge)).toMatchObject({ lookNow: 'box', moodNow: 'kịch tính', kicker: 'CẢNH BÁO' })
    expect(vibeHints(draft({ topic: '3 cách gấp áo' }), knowledge)).toMatchObject({ moodNow: '', kicker: '' })
    expect(vibeHints(draft({ topic: '3 cách gấp áo', mood: 'happy', look: 'slim' }), knowledge)).toMatchObject({ lookNow: 'slim', moodNow: 'vui vẻ', kicker: 'MẸO HAY' })
  })
  it('kịch bản đang xem còn đúng khi đổi sang giọng đọc nhanh như nhau, hết đúng khi đổi chủ đề hay độ dài', () => {
    const k = scriptKey(draft({}), knowledge)
    expect(scriptKey(draft({ voice: { type: 'capcut', voice: 'Giọng bé' } }), knowledge)).toBe(k)
    expect(scriptKey(draft({ topic: 'Van kêu xì' }), knowledge)).not.toBe(k)
    expect(scriptKey(draft({ sec: 60 }), knowledge)).not.toBe(k)
  })
  it('khung hiện câu của đúng video đó, biết tới đâu nói tới đó; nhãn nhỏ theo chuyện', () => {
    const titles = (over: Partial<CommandDraft>, kind: 'knowledge' | 'news' = 'knowledge') => { const d = draft(over); return Array.from({ length: d.count ?? 1 }, (_, i) => draftTitle(d, kind, i)) }
    expect(titles({})).toEqual(['Tít của bạn ở đây'])
    expect(titles({ count: 3, takes: [{ pick: 'Nguyên nhân', text: 'van cũ' }, { pick: '', text: 'chuyện nhà tôi' }] })).toEqual(['Nguyên nhân', 'chuyện nhà tôi', 'AI tự chọn'])
    const own = 'Mở đầu: Bình gas nổ vì đâu?\n\nBình để sát lửa thì nóng dần.\n\nKết: Lưu lại nhé.'
    expect(titles({ script: 'own', own, count: 2 })).toEqual(['Bình gas nổ vì đâu?', 'AI tự chọn'])
    expect(titles({ script: 'own', own, count: 2, same: true })).toEqual(['Bình gas nổ vì đâu?', 'Bình gas nổ vì đâu?'])
    expect(titles({ pick: 'news', topic: '', count: 2 }, 'news')).toEqual(['Câu mở đầu của bạn ở đây', 'AI tự chọn'])
    expect(coverOf(draft({ topic: 'Nhiều vụ nổ bình gas gần đây' }), knowledge)).toEqual({ kicker: 'CẢNH BÁO', look: 'box', paint: BOX_TONES.hot })
    expect(coverOf(draft({ topic: '3 cách gấp áo' }), knowledge).kicker).toBe('BẠN CÓ BIẾT')
    expect(coverOf(draft({ pick: 'news' }), targetOf('news', [])).look).toBe('box')
    expect(coverOf(draft({ pick: 'beauty' }), targetOf('beauty', [])).paint).toEqual(BOX_TONES.soft)
  })
  it('đoán mất bao lâu ngay cả khi chưa ghi chủ đề; nhiều video thì lâu hơn', () => {
    const min = (over: Partial<CommandDraft>, seen = true): number => Number(/^khoảng (\d+) phút$/.exec(commandMinutes(draft(over), knowledge, { capcut: true, seen }))?.[1])
    expect(min({ topic: '' })).toBe(min({}))
    expect(min({ count: 5 })).toBeGreaterThan(min({ count: 2 }))
    expect(min({ count: 1 }, false)).toBeGreaterThanOrEqual(min({ count: 1 }))
    // (0.18) 500 giây clip chưa đo lần nào thì lâu thêm hơn hai phút
    const first = commandMinutes(draft({ count: 1 }), knowledge, { capcut: true, seen: false, sourceSec: 500 })
    expect(Number(/^khoảng (\d+) phút$/.exec(first)?.[1])).toBeGreaterThanOrEqual(min({ count: 1 }) + 2)
  })
  it('nói trước giọng tốn gì', () => {
    expect(voiceCost(draft({ count: 3 }), 'knowledge')).toBe('Giọng có dấu ✦ tốn điểm CapCut cho cả 3 bài.')
    expect(voiceCost(draft({ voice: null }), 'knowledge')).toBe('')
    expect(voiceCost(draft({ voice: { type: 'system', voice: '', rate: 1 } }), 'knowledge')).toBe('')
  })
})

describe('«Viết lại bài này»', () => {
  const clip: ClipInfo = { id: 'a', name: 'a.mp4', kind: 'video', durationSec: 8, order: 0, subject: 'bếp', highlights: [], motion: null }
  /** Claude giả: mỗi bài một chuyện riêng, đánh số tăng dần để biết bài nào là bài mới */
  const asked: string[] = []
  const words = ['sấy tóc ngược chân', 'khoá van trước khi ngủ', 'lau mặt kính bằng giấm', 'gấp áo theo hàng dọc', 'rã đông trong ngăn mát', 'mài dao mỗi tháng một lần', 'phơi chăn lúc trưa nắng', 'tưới cây vào sáng sớm']
  const fake = (): void => {
    asked.length = 0
    let n = 0
    setClaudeFactory((() => ({
      messages: {
        parse: async (q: { messages: { content: unknown }[] }) => {
          const prompt = JSON.stringify(q.messages[0].content)
          if (prompt.includes('Lời chưa vừa độ dài')) throw new Error('giữ bài cũ')
          asked.push(prompt)
          const one = () => {
            const w = words[n % words.length]
            n++
            return { angle: `Góc ${n}`, hook: `${w} thì sao nhỉ, câu ${n}?`, hookTitle: `Tít ${n}`, kicker: 'CẦN BIẾT', headline: `Tít ${n}`, hookClip: null, hookClips: [], endingClips: [], points: [{ label: 'Ý 1', title: w, say: `Nên ${w} vì tiện và đỡ tốn công.`, clips: [], scene: '', sceneEn: '' }, { label: 'Ý 2', title: `Nhớ ${w}`, say: `Hôm nào quên thì mai ${w} lại.`, clips: [], scene: '', sceneEn: '' }], ending: `Kết ${n} ${w}.`, missingInfo: [] }
          }
          const many = Number(/VIẾT(?: THÊM)? (\d+) (?:KỊCH BẢN|VIDEO)/.exec(prompt)?.[1] ?? 0)
          const parsed_output = many ? { scripts: Array.from({ length: many }, one) } : one()
          return { model: 'x', usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn', parsed_output }
        },
      },
    })) as never)
  }
  const cacheOf = () => {
    const m = new Map<string, unknown>()
    return { get: async (k: string) => m.get(k) ?? null, set: async (k: string, v: unknown) => void m.set(k, v) } as never
  }
  const brain = () => ({ apiKey: 'x', model: 'claude-test', meter: new UsageMeter() })
  const params = (more: object, count = 3) => {
    const t = TemplateJobSchema.parse(input({ voice: undefined, ...more }, { count })).template
    if (t.id === 'news') throw new Error('sai mẫu')
    return t.params
  }
  it('chỉ bài được bấm đổi, các bài khác giữ nguyên; lúc dựng ra đúng bài vừa xem mà không hỏi lại Claude', async () => {
    fake()
    const cache = cacheOf()
    const first = (await writeScripts('knowledge', params({}), 3, [clip], '', { claude: brain(), cache })).scripts
    const wrote = asked.length
    const once = (await writeScripts('knowledge', params({ redo: [1] }), 3, [clip], '', { claude: brain(), cache })).scripts
    expect(once.map((x) => x.hook)).toEqual([first[0].hook, expect.not.stringContaining(first[1].hook), first[2].hook])
    const twice = (await writeScripts('knowledge', params({ redo: [1, 0] }), 3, [clip], '', { claude: brain(), cache })).scripts
    expect(twice[1].hook).toBe(once[1].hook)
    expect(twice[0].hook).not.toBe(first[0].hook)
    const n = asked.length
    expect((await writeScripts('knowledge', params({ redo: [1, 0] }), 3, [clip], '', { claude: brain(), cache })).scripts.map((x) => x.hook)).toEqual(twice.map((x) => x.hook))
    expect(asked).toHaveLength(n)
    // bài vừa bỏ cũng nằm trong lời dặn để Claude không viết lại y như vậy
    expect(asked[wrote]).toContain(first[1].hook)
  })
  it('một video cũng viết lại được; bài người dùng tự viết thì giữ nguyên', async () => {
    fake()
    const cache = cacheOf()
    const one = (await writeScripts('knowledge', params({}, 1), 1, [clip], '', { claude: brain(), cache })).scripts
    expect((await writeScripts('knowledge', params({ redo: [0] }, 1), 1, [clip], '', { claude: brain(), cache })).scripts[0].hook).not.toBe(one[0].hook)
    const own = { hook: 'Câu của tôi', hookTitle: 'Tít của tôi', points: [{ title: 'Một', say: 'Lời một của tôi.' }], ending: 'Hết.' }
    const mine = (await writeScripts('knowledge', params({ ...own, redo: [0] }, 1), 1, [clip], '', { claude: brain(), cache })).scripts
    expect(mine[0].hook).toBe('Câu của tôi')
    expect(mine[0].ai).toBeUndefined()
  })
})
