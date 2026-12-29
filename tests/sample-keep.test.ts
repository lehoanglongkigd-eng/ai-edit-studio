/** (0.18) mẫu học xong tự lưu, tự có tên; học lại link cũ thì làm mới chứ không thêm mẫu trùng; đổi tên được */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SampleResult } from '@shared/ipc'

const env = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => env.dir, getVersion: () => '0', isPackaged: false }, shell: {} }))
vi.mock('../src/main/store', () => ({ paths: { get userData() { return env.dir }, get cache() { return env.dir } } }))
vi.mock('../src/main/library', () => ({ listLibrary: async () => [] }))
vi.mock('../src/main/protocol', () => ({ allowPath: () => undefined }))
vi.mock('../src/main/capcut/fonts', () => ({ windowsFontDirs: () => [], fontBook: () => ({ pick: () => ({ path: null }) }) }))
vi.mock('../src/main/capcut/library', () => ({ EMPTY_LIBRARY: {}, scanCapcutLibrary: async () => ({ fonts: [] }) }))
vi.mock('../src/main/capcut/from-sample', () => ({ styleFromSample: () => ({ shotSec: 2, transPerMin: 4, transitions: [], music: [], guide: ['Mở bằng câu hỏi.'] }) }))
import { capcutStyles, learnFromVideo, removeCapcutStyle, renameCapcutStyle } from '../src/main/capcut/host'

env.dir = mkdtempSync(join(tmpdir(), 'mau-'))
const file = join(env.dir, 'capcut-styles.json')
beforeEach(() => rmSync(file, { force: true }))
afterAll(() => rmSync(env.dir, { recursive: true, force: true }))

const seen = (name: string): SampleResult => ({ style: {}, changes: [], usedClaude: true, costUsd: 0, warnings: [], about: { form: 'voice', subject: 'knowledge', name, coverSec: 1, sfx: 'few' } }) as unknown as SampleResult
/** ffmpeg giả không chạy được: không có ảnh bìa thì vẫn phải lưu được mẫu */
const learn = (name: string, link?: string) => learnFromVideo(seen(name), { runId: 'r', path: 'khong-co.mp4', name: '', title: 'Tên dài của video gốc', ...(link ? { link } : {}) }, { ffmpeg: 'khong-co-ffmpeg', ffprobe: 'khong-co-ffprobe' } as never)
const names = async (): Promise<string[]> => (await capcutStyles()).map((x) => x.name)

describe('mẫu đã học', () => {
  it('học xong là đã lưu, tên theo kiểu video; hai clip cùng kiểu thì thêm số', async () => {
    await learn('Cảnh báo kịch tính', 'https://www.tiktok.com/@a/video/1')
    await learn('Cảnh báo kịch tính', 'https://www.tiktok.com/@a/video/2')
    expect(await names()).toEqual(['Cảnh báo kịch tính 2', 'Cảnh báo kịch tính'])
    expect(JSON.parse(readFileSync(file, 'utf8'))).toHaveLength(2)
  })
  it('học lại đúng link cũ: vẫn một mẫu, giữ mã cũ và tên người dùng đã đặt', async () => {
    const a = await learn('Mẹo bếp vui', 'https://www.tiktok.com/@a/video/1?is_from_webapp=1')
    await renameCapcutStyle(a.id, '  Mẹo   của chị Lan ')
    const b = await learn('Bếp nhanh gọn', 'https://m.tiktok.com/@a/video/1')
    expect(b.id).toBe(a.id)
    expect(await names()).toEqual(['Mẹo của chị Lan'])
    // hai clip YouTube chỉ khác nhau ở mã video thì là hai mẫu
    await learn('Kể chuyện', 'https://www.youtube.com/watch?v=aaa&t=3')
    await learn('Mở hộp', 'https://www.youtube.com/watch?v=bbb')
    expect(await names()).toEqual(['Mở hộp', 'Kể chuyện', 'Mẹo của chị Lan'])
    // Facebook để mã bài sau dấu «?»: hai bài khác nhau thì không được đè lên nhau; đuôi theo dõi thì bỏ qua
    await learn('Bài một', 'https://www.facebook.com/story.php?story_fbid=111&id=9&mibextid=abc')
    await learn('Bài hai', 'https://m.facebook.com/story.php?story_fbid=222&id=9')
    await learn('Bài một', 'https://facebook.com/story.php?id=9&story_fbid=111&utm_source=zalo')
    expect((await names()).slice(0, 2)).toEqual(['Bài một', 'Bài hai'])
    for (const x of (await capcutStyles()).slice(0, 2)) await removeCapcutStyle(x.id)
    // clip thả từ máy không có link: lần nào cũng là mẫu mới
    await learn('Từ máy')
    await learn('Từ máy')
    expect(await names()).toHaveLength(5)
  })
  it('đang học dở mà đổi tên, xoá mẫu khác thì không bị trả lại như cũ', async () => {
    const [a, b] = [await learn('Một', 'https://youtu.be/1'), await learn('Hai', 'https://youtu.be/2')]
    const late = learn('Ba', 'https://youtu.be/3')
    await Promise.all([late, renameCapcutStyle(a.id, 'Tên mới'), removeCapcutStyle(b.id), learn('Bốn', 'https://youtu.be/4')])
    expect((await names()).sort()).toEqual(['Ba', 'Bốn', 'Tên mới'])
  })
  it('mẫu học từ bản cũ mang nguyên tên video: rút gọn, hai mẫu cùng kiểu vẫn hai tên', async () => {
    const long = 'Đi ăn nhà hàng 5 sao mà cứ tưởng là đi chợ có thể trả giá'
    const old = (id: string) => ({ id, name: long, kind: 'knowledge', from: [long], link: `https://youtu.be/${id}`, createdAt: '', shotSec: 2, transPerMin: 0, transitions: [], music: [], guide: ['Hoạt hình kể chuyện: mở bằng câu hỏi'] })
    writeFileSync(file, JSON.stringify([old('a'), old('b'), old('c')]))
    expect(await names()).toEqual(['Hoạt hình kể chuyện', 'Hoạt hình kể chuyện 2', 'Hoạt hình kể chuyện 3'])
  })
  it('đổi tên: trùng thì thêm số, để trống thì giữ tên cũ', async () => {
    const a = await learn('Một', 'https://youtu.be/1')
    await learn('Hai', 'https://youtu.be/2')
    expect((await renameCapcutStyle(a.id, 'hai')).map((x) => x.name)).toEqual(['Hai', 'hai 2'])
    expect((await renameCapcutStyle(a.id, '   ')).map((x) => x.name)).toEqual(['Hai', 'hai 2'])
  })
  it('xoá mẫu thì dọn luôn hình và clip của nó, không đụng file ở chỗ khác', async () => {
    const a = await learn('Một', 'https://youtu.be/1')
    mkdirSync(join(env.dir, 'mau'), { recursive: true })
    const [cover, clip, other] = [join(env.dir, 'mau', 'a.jpg'), join(env.dir, 'mau', 'a.mp4'), join(env.dir, 'cua-toi.jpg')]
    for (const f of [cover, clip, other]) writeFileSync(f, 'x')
    writeFileSync(file, JSON.stringify([{ ...a, cover, clip }, { ...a, id: 'cc_2', name: 'Hai', cover: other }]))
    expect((await capcutStyles())[0]).toMatchObject({ cover, clip })
    expect(await removeCapcutStyle(a.id)).toHaveLength(1)
    expect([cover, clip].map((f) => existsSync(f))).toEqual([false, false])
    await removeCapcutStyle('cc_2')
    expect(existsSync(other)).toBe(true)
  })
})
