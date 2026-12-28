/** (0.16) lượt dựng dừng chờ người dùng: nói rõ đang cần gì, «Cho app bấm lại», thông báo góc màn hình */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { TextClip } from '@shared/schema/project'
import { BUILTIN_STYLES } from '@shared/styles/builtins'
import { TemplateJobSchema, type JobNeed, type JobState } from '@shared/templates/job'
import { capcutTts, chunkStarts, voiceChunks, type CapcutAuto, type CapcutVoiceDeps } from '../src/main/capcut/voice'
import type { FfmpegBins } from '../src/main/media/ffmpeg'
import { noticeOf } from '../src/main/templates/notice'
import { JobQueue, type RunnerDeps } from '../src/main/templates/runner'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir(), getVersion: () => '0', isPackaged: false } }))

const dir = mkdtempSync(join(tmpdir(), 'nsv-need-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const TEXT = 'Bếp điện từ không có lửa. Bếp điện từ nấu rất nhanh. Lưu lại để xem sau nhé.'

/** một lượt tạo giọng: `run` = app tự bấm, `made` = CapCut đã tạo xong (ghi file giọng) */
let n = 0
type RunAsk = Parameters<CapcutAuto['run']>[0]
function studio(run: (made: (count?: number) => void, r: RunAsk) => Promise<{ credits: boolean }>, o: Partial<CapcutVoiceDeps> & { retries?: boolean } = {}) {
  const base = join(dir, `may-${++n}`)
  const folder = join(base, 'giong')
  mkdirSync(join(folder, 'textReading'), { recursive: true })
  let texts: string[] = voiceChunks(TEXT)
  const made = (count = texts.length): void => {
    const at = chunkStarts(texts)
    const list = texts.slice(0, count).map((t, i) => ({ i, name: `${t.slice(0, 10)}...`, start: at[i] }))
    for (const f of list) writeFileSync(join(folder, 'textReading', `${f.i}.wav`), 'x')
    writeFileSync(join(folder, 'draft_content.json'), JSON.stringify({ materials: { audios: list.map((f) => ({ id: `a${f.i}`, type: 'text_to_audio', name: f.name, path: `##_draftpath_placeholder_0E-1_##/textReading/${f.i}.wav` })) }, tracks: [{ segments: list.map((f) => ({ material_id: `a${f.i}`, target_timerange: { start: f.start * 1e6, duration: 1e6 } })) }] }))
  }
  const auto: CapcutAuto = { voice: 'Nguồn nhỏ', run: (r) => run(made, r), close: async () => undefined, again: () => Boolean(o.retries) }
  const client = capcutTts({
    bins: {} as FfmpegBins,
    indexFile: join(base, 'giong.json'),
    pollMs: 5,
    stallMs: 40,
    auto,
    create: async (p) => {
      texts = p.tracks[0].clips.map((c) => (c as TextClip).text)
      return { name: p.name, folder, opened: false }
    },
    ...o,
  })
  const needs: (JobNeed | null)[] = []
  let again = false
  const go = (onNeed?: (x: JobNeed | null) => void) =>
    client.prepare!([TEXT], {
      name: 'Bếp',
      need: (x) => {
        needs.push(x)
        onNeed?.(x)
      },
      again: () => {
        const a = again
        again = false
        return a
      },
    })
  return { go, needs, made, press: () => void (again = true) }
}
const kinds = (xs: (JobNeed | null)[]): (string | null)[] => xs.map((x) => x?.kind ?? null)

describe('chờ giọng CapCut', () => {
  it('app tự bấm được: chỉ nhắc rời chuột, xong thì hết nhắc', async () => {
    const s = studio(async (made) => (made(), { credits: false }))
    await s.go()
    expect(kinds(s.needs)).toEqual(['hands', null])
    expect(s.needs[0]).toMatchObject({ project: 'Giọng đọc - Bếp', voice: 'Nguồn nhỏ' })
  })
  it('app bấm không được: báo cần người dùng kèm lý do; bấm «Cho app bấm lại» thì app thử lần nữa', async () => {
    let runs = 0
    const s = studio(async (made) => {
      if (++runs === 1) throw new Error('CapCut không mở được dự án giọng')
      made()
      return { credits: false }
    })
    await s.go((x) => x?.kind === 'voice' && s.press())
    expect(runs).toBe(2)
    expect(kinds(s.needs)).toEqual(['hands', 'voice', 'hands', null])
    expect(s.needs[1]).toEqual({ kind: 'voice', project: 'Giọng đọc - Bếp', voice: 'Nguồn nhỏ', why: 'CapCut không mở được dự án giọng', retry: true, total: 3 })
  })
  it('(0.17) bấm trượt thì app tự làm lại tới ba lần, không gọi người', async () => {
    let runs = 0
    const s = studio(
      async (made) => {
        if (++runs < 3) throw new Error('CapCut mở dự án giọng quá lâu')
        made()
        return { credits: false }
      },
      { retries: true },
    )
    await s.go()
    expect(runs).toBe(3)
    expect(kinds(s.needs)).toEqual(['hands', null])
  })
  it('(0.17) CapCut đang mở dự án khác: có nút cho app đóng giúp, bấm là chạy tiếp', async () => {
    const s = studio(async (made, r) => {
      r.blocked!(true)
      while (!r.go!()) await new Promise((ok) => setTimeout(ok, 2))
      r.blocked!(false)
      made()
      return { credits: false }
    })
    await s.go((x) => x?.kind === 'open' && s.press())
    expect(kinds(s.needs)).toEqual(['hands', 'open', 'hands', null])
    expect(s.needs[1]).toMatchObject({ project: 'Giọng đọc - Bếp', retry: true })
  })
  it('người dùng tự bấm trong CapCut thì đi tiếp, app không giành bấm', async () => {
    let runs = 0
    const s = studio(async () => {
      runs++
      throw new Error('không thấy nút')
    })
    await s.go((x) => x?.kind === 'voice' && s.made())
    expect(runs).toBe(1)
    expect(s.needs.at(-1)).toBeNull()
  })
  it('đã bấm «Tạo lời nói» rồi thì không cho bấm lại: giọng ✦ bị trừ điểm hai lần', async () => {
    let runs = 0
    const now = vi.spyOn(Date, 'now')
    const start = 1_800_000_000_000
    let shift = 0
    now.mockImplementation(() => start + shift)
    const s = studio(async () => {
      runs++
      shift += 100_000
      // bấm xong hơn 90 giây mà CapCut chưa trả giọng
      setTimeout(() => (shift += 100_000), 0)
      return { credits: true }
    })
    try {
      await s.go((x) => {
        if (x?.kind !== 'voice') return
        s.press()
        setTimeout(() => s.made(), 30)
      })
    } finally {
      now.mockRestore()
    }
    expect(runs).toBe(1)
    const asked = s.needs.find((x) => x?.kind === 'voice')!
    expect(asked.retry).toBeUndefined()
    expect(asked.why).toContain('chưa trả giọng về')
  })
  it('chọn «Tôi tự bấm»: nói cần giọng nào hay dùng, không có nút bấm lại', async () => {
    const s = studio(async () => ({ credits: false }), { auto: undefined, favorites: ['Nguồn nhỏ ngọt ngào'] })
    await s.go((x) => x?.kind === 'voice' && s.made())
    expect(kinds(s.needs)).toEqual(['voice', null])
    expect(s.needs[0]).toEqual({ kind: 'voice', project: 'Giọng đọc - Bếp', voice: 'Nguồn nhỏ ngọt ngào', total: 3 })
  })
})

describe('hàng đợi', () => {
  const need: JobNeed = { kind: 'voice', project: 'Giọng đọc - Bếp', voice: 'Nguồn nhỏ', retry: true, why: 'bấm trượt' }
  it('«Cho app bấm lại» chỉ nhận khi đúng là đang chờ; huỷ thì hết cần', async () => {
    const events: JobState[] = []
    let pressed = 0
    const queue = new JobQueue({
      dataDir: join(dir, 'jobs'),
      voiceDir: join(dir, 'voice'),
      bins: {} as FfmpegBins,
      claude: async () => null,
      tts: async () => ({
        cfg: { type: 'capcut' },
        client: {
          id: 'gia',
          voice: 'giả',
          prepare: async (_t: string[], o: { signal?: AbortSignal; need?(x: JobNeed | null): void; again?(): boolean }) => {
            o.need?.(need)
            for (;;) {
              if (o.signal?.aborted) throw new Error('Đã huỷ')
              if (o.again?.()) {
                pressed++
                o.need?.({ ...need, why: 'vẫn trượt' })
              }
              await new Promise((r) => setTimeout(r, 5))
            }
          },
        },
      }),
      music: { library: async () => [], features: async () => null },
      style: async () => BUILTIN_STYLES[0],
      brand: async () => null,
      onEvent: (s: JobState) => void events.push(s),
    } as unknown as RunnerDeps)
    const src = join(dir, 'trong')
    mkdirSync(src, { recursive: true })
    const job = queue.submit({ sourceFolders: [src], useClaude: false, template: { id: 'knowledge', params: { topic: 'Bếp', hook: 'Bếp nào an toàn?', points: [{ title: 'Bếp từ', say: 'Bếp từ không có lửa.' }] } } })
    const until = async (ok: () => boolean): Promise<void> => {
      for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 10))
      expect(ok(), queue.get(job.id)?.error ?? queue.get(job.id)?.message).toBe(true)
    }
    await until(() => queue.get(job.id)?.need?.kind === 'voice')
    expect([queue.retryVoice('job_la'), queue.retryVoice(job.id)]).toEqual([false, true])
    // bấm liên tục: đang bấm lại rồi thì thôi
    expect(queue.get(job.id)?.need).toEqual({ kind: 'hands', project: need.project, voice: need.voice })
    expect(queue.retryVoice(job.id)).toBe(false)
    await until(() => queue.get(job.id)?.need?.why === 'vẫn trượt')
    expect(pressed).toBe(1)
    queue.cancel(job.id)
    await until(() => queue.get(job.id)?.status === 'cancelled')
    expect(queue.get(job.id)?.need).toBeUndefined()
    expect(queue.retryVoice(job.id)).toBe(false)
    expect(events.some((e) => e.need?.kind === 'hands')).toBe(true)
  })

  it('thông báo góc màn hình: chỉ khi vừa cần người dùng, vừa xong hoặc vừa lỗi', () => {
    const job = TemplateJobSchema.parse({ name: 'Bình gas mini', sourceFolders: ['/s'], count: 2, template: { id: 'knowledge', params: { topic: 'Bếp gas' } } })
    const at = (o: Partial<JobState> = {}): JobState => ({ id: 'j', job, status: 'running', progress: 0.4, stage: 'voice', message: '', variants: [1, 2].map((index) => ({ index, status: 'done', warnings: [], capcut: { name: 'a', folder: '', notes: [] } })), createdAt: 1, ...o })
    expect(noticeOf(undefined, at({ status: 'done' }))).toBeNull()
    expect(noticeOf(at(), at({ progress: 0.5 }))).toBeNull()
    expect(noticeOf(at(), at({ need: { kind: 'hands', project: 'p' } }))?.title).toContain('Rời chuột')
    expect(noticeOf(at({ need: { kind: 'hands', project: 'p' } }), at({ need }))?.body).toContain('cho app bấm lại')
    expect(noticeOf(at({ need }), at({ need: { ...need, why: 'khác' } }))).toBeNull()
    expect(noticeOf(at({ need }), at())).toBeNull()
    expect(noticeOf(at(), at({ status: 'done' }))).toEqual({ title: '2 video đã nằm trong CapCut', body: 'Bình gas mini' })
    expect(noticeOf(at(), at({ status: 'error', message: 'Không thấy thư mục' }))).toEqual({ title: 'Chưa dựng được video', body: 'Không thấy thư mục' })
    expect(noticeOf(at(), at({ status: 'cancelled' }))).toBeNull()
  })
})
