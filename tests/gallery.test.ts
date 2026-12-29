/** (0.18) kho mẫu trên mạng: đọc trang CapCut và YouTube, nhớ lại, tải clip xem thử của mẫu CapCut. Không gọi mạng thật */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { countText, fromHost, GALLERY_HOSTS, GALLERY_THEMES, tagOf } from '@shared/gallery'
import { blockAt, fetchCapcutClip, galleryList, parseExplore, parseShorts, parseTemplatePage, viewsOf, type GalleryDeps } from '../src/main/sample/gallery'

const dir = mkdtempSync(join(tmpdir(), 'kho-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const tpl = (id: string, more: object = {}): object => ({ templateId: id, title: ` Mẫu ${id} `, useCount: 1_234_567, templateDuration: 9_140, coverWidth: 720, coverHeight: 1280, coverUrl: `https://p16-capcut-sign-sg.ibyteimg.com/${id}.webp`, videoUrl: `https://v16-vod.capcutvod.com/${id}.mp4`, structuredData: { clipsCount: 5, url: `https://www.capcut.com/template-detail/mau/${id}` }, ...more })
const explore = (list: object[]): string => `<html><script>window._x={"a":"]}\\"","videoTemplates":${JSON.stringify(list)},"hasMore":true}</script></html>`
const short = (id: string, say: string): string => `"shortsLockupViewModel":${JSON.stringify({ accessibilityText: say, onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: id } } } })}`
const reply = (body: string | Uint8Array, status = 200, headers: Record<string, string> = {}): Response => new Response(body as never, { status, headers })
/** mạng giả: địa chỉ nào trả gì; ghi lại đã hỏi những địa chỉ nào */
function web(pages: Record<string, () => Response>): GalleryDeps & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    fetch: async (url) => {
      asked.push(url)
      const at = Object.keys(pages).find((k) => url.includes(k))
      if (!at) throw new Error('net::ERR_NAME_NOT_RESOLVED')
      return pages[at]()
    },
  }
}

describe('đọc trang', () => {
  it('cắt đúng một khối, không nhầm ngoặc nằm trong chữ', () => {
    const s = 'x={"a":"}\\"]","b":[1,{"c":2}]};y'
    expect(blockAt(s, 2)).toEqual({ a: '}"]', b: [1, { c: 2 }] })
    expect(blockAt('{"a":1', 0)).toBeNull()
    expect(blockAt('{a:1}', 0)).toBeNull()
  })
  it('CapCut: lấy mẫu dọc có clip xem thử, bỏ mẫu một cảnh, mẫu ngang, mẫu thiếu hình', () => {
    const list = parseExplore(explore([tpl('70001'), tpl('70002', { coverWidth: 1280, coverHeight: 720 }), tpl('70003', { structuredData: { clipsCount: 1 } }), tpl('70004', { videoUrl: '' }), tpl('70005', { structuredData: { clipsCount: 3, url: 'javascript:alert(1)' } })]))
    expect(list.map((x) => x.id)).toEqual(['70001', '70005'])
    expect(list[0]).toMatchObject({ site: 'capcut', title: 'Mẫu 70001', uses: 1_234_567, sec: 9.1, clips: 5, video: 'https://v16-vod.capcutvod.com/70001.mp4', link: 'https://www.capcut.com/template-detail/mau/70001' })
    // link lạ trong trang thì không dùng
    expect(list[1].link).toBe('https://www.capcut.com/template-detail/x/70005')
    expect(parseExplore('<html>đổi giao diện</html>')).toEqual([])
  })
  it('chỉ nhận hình và clip ở đúng nơi giao diện được phép nạp', () => {
    expect(parseExplore(explore([tpl('70006', { coverUrl: 'https://la.example/a.webp' }), tpl('70007', { videoUrl: 'https://capcutvod.com.example/a.mp4' })]))).toEqual([])
    expect(['https://v19-vod.capcutvod.com/a.mp4', 'http://v19-vod.capcutvod.com/a.mp4', 'https://x.v19.capcutvod.com/a.mp4', 'https://capcutvod.com/a.mp4'].map((u) => fromHost(u, GALLERY_HOSTS.clips))).toEqual([true, false, false, false])
    expect(fromHost('https://i.ytimg.com/vi/a/oar1.jpg', GALLERY_HOSTS.pictures)).toBe(true)
  })
  it('YouTube: tên không kèm thẻ #, giữ thứ tự của trang, không trùng', () => {
    const list = parseShorts([short('aaaaaaaaaaa', 'Máy sấy tóc ion #maysaytoc #lamdep, 413 nghìn lượt xem – phát video ngắn'), short('bbbbbbbbbbb', 'Sấy phồng, 1,2 triệu lượt xem – phát video ngắn'), short('bbbbbbbbbbb', 'Sấy phồng, 1,2 triệu lượt xem – phát video ngắn')].join(','))
    expect(list.map((x) => [x.id, x.title, x.uses])).toEqual([['aaaaaaaaaaa', 'Máy sấy tóc ion', 413_000], ['bbbbbbbbbbb', 'Sấy phồng', 1_200_000]])
    expect(list[1]).toMatchObject({ link: 'https://www.youtube.com/shorts/bbbbbbbbbbb', frames: expect.arrayContaining(['https://i.ytimg.com/vi/bbbbbbbbbbb/oar1.jpg']) })
  })
  it('đọc số lượt xem, viết lại cho gọn, thẻ # không dấu', () => {
    expect(['413 nghìn lượt xem', '1,2 triệu lượt xem', '1.234 lượt xem', '1.2M views', '45K views', 'không có số'].map(viewsOf)).toEqual([413_000, 1_200_000, 1234, 1_200_000, 45_000, 0])
    expect([999, 1500, 413_000, 1_200_000, 2_000_000, 45_600_000].map(countText)).toEqual(['999', '2 nghìn', '413 nghìn', '1,2 triệu', '2 triệu', '46 triệu'])
    expect(tagOf('Máy sấy tóc Đẹp!')).toBe('maysaytocdep')
  })
  it('trang của một mẫu: tên và clip xem thử', () => {
    expect(parseTemplatePage('<meta data-x="1" property="og:title" content="CapCut template: 3 Clips &amp; Slowmo"><meta property="og:video:url" content="https://v16-vod.capcutvod.com/a.mp4?x=1&amp;y=2">')).toEqual({ title: '3 Clips & Slowmo', video: 'https://v16-vod.capcutvod.com/a.mp4?x=1&y=2' })
    expect(parseTemplatePage('<html></html>')).toBeNull()
  })
})

describe('danh sách', () => {
  it('chủ đề có hai trang thì xen kẽ, một trang hỏng vẫn ra trang kia, mở lại không hỏi nữa', async () => {
    const [a, b] = GALLERY_THEMES.capcut.find((t) => t.id === 'skin')!.from
    const d = web({ [`explore/${a}`]: () => reply(explore([tpl('1111'), tpl('2222')])), [`explore/${b}`]: () => reply(explore([tpl('3333'), tpl('1111')])) })
    expect((await galleryList({ site: 'capcut', theme: 'skin' }, d)).map((x) => x.id)).toEqual(['1111', '3333', '2222'])
    await galleryList({ site: 'capcut', theme: 'skin' }, d)
    expect(d.asked).toHaveLength(2)
    const half = web({ hairstyle: () => reply(explore([tpl('4444')])), haircut: () => reply('', 500) })
    expect((await galleryList({ site: 'capcut', theme: 'hair' }, half)).map((x) => x.id)).toEqual(['4444'])
  })
  it('trang nặng bất thường thì bỏ, không ôm hết vào bộ nhớ', async () => {
    const big = new Uint8Array(4 << 20)
    let sent = 0
    const endless = () => reply(new ReadableStream({ pull: (c) => (sent++, c.enqueue(big)) }) as unknown as Uint8Array)
    await expect(galleryList({ site: 'capcut', theme: 'before' }, web({ explore: endless }))).rejects.toThrow('Kiểm tra mạng')
    expect(sent).toBeLessThan(20)
  })
  it('mất mạng thì báo, trang đổi cách viết thì rỗng chứ không hỏng', async () => {
    await expect(galleryList({ site: 'capcut', theme: 'home' }, web({}))).rejects.toThrow('Kiểm tra mạng')
    expect(await galleryList({ site: 'capcut', theme: 'home' }, web({ explore: () => reply('<html></html>') }))).toEqual([])
  })
  it('gõ tìm thì mở đúng thẻ # của YouTube, chỉ gửi chữ người dùng gõ', async () => {
    const d = web({ hashtag: () => reply(short('ccccccccccc', 'Nồi chiên, 9 nghìn lượt xem – phát video ngắn')) })
    expect(await galleryList({ site: 'youtube', theme: 'hot', words: 'Nồi chiên không dầu' }, d)).toHaveLength(1)
    expect(d.asked).toEqual(['https://www.youtube.com/hashtag/noichienkhongdau/shorts?hl=vi&gl=VN'])
  })
})

describe('tải clip của mẫu CapCut', () => {
  const link = 'https://www.capcut.com/template-detail/mau/9000001'
  const mp4 = new Uint8Array(5000).fill(7)
  const run = (d: GalleryDeps, at = link, signal = new AbortController().signal, seen: number[] = []) => fetchCapcutClip(at, { deps: d, outDir: dir, progress: (p) => void seen.push(p.progress), signal })
  const og = (video: string): Response => reply(`<meta property="og:title" content="CapCut template: Chậm"><meta property="og:video:secure_url" content="${video}">`)

  it('dán link: mở trang của mẫu rồi tải; có báo tiến độ', async () => {
    const seen: number[] = []
    const d = web({ 'template-detail': () => og('https://v16-vod.capcutvod.com/ok.mp4'), 'ok.mp4': () => reply(mp4, 200, { 'content-type': 'video/mp4', 'content-length': '5000' }) })
    const r = await run(d, link, undefined, seen)
    expect(r).toMatchObject({ title: 'Chậm', url: link, path: expect.stringMatching(/capcut-9000001-[0-9a-f]{6}\.mp4$/) })
    expect(readFileSync(r.path)).toHaveLength(5000)
    expect(seen.at(-1)).toBe(1)
  })
  it('bấm học từ kho: dùng luôn clip xem thử; hết hạn thì mở lại trang lấy link mới', async () => {
    const d = web({ 'explore/day': () => reply(explore([tpl('9000002')])), '9000002.mp4': () => reply('', 403), 'template-detail': () => og('https://v16-vod.capcutvod.com/moi.mp4'), 'moi.mp4': () => reply(mp4, 200, { 'content-type': 'video/mp4' }) })
    const [x] = await galleryList({ site: 'capcut', theme: 'day' }, d)
    expect((await run(d, x.link)).title).toBe('Mẫu 9000002')
    expect(d.asked.slice(1).map((u) => u.split('/').pop())).toEqual(['9000002.mp4', '9000002', 'moi.mp4'])
  })
  it('không phải clip, link lạ, bấm dừng: báo rõ và không để lại file dở', async () => {
    await expect(run(web({ 'template-detail': () => og('https://v16-vod.capcutvod.com/a.mp4'), 'a.mp4': () => reply('<html>', 200, { 'content-type': 'text/html' }) }))).rejects.toThrow('chưa cho tải')
    await expect(run(web({ 'template-detail': () => reply('', 404) }))).rejects.toThrow('Không mở được mẫu')
    await expect(run(web({}), 'https://www.capcut.com/explore/beauty')).rejects.toThrow('không phải mẫu CapCut')
    const stop = new AbortController()
    const slow = web({ 'template-detail': () => og('https://v16-vod.capcutvod.com/b.mp4'), 'b.mp4': () => reply(new ReadableStream({ start: (c) => { c.enqueue(mp4); setTimeout(() => stop.abort(), 20) } }) as unknown as Uint8Array, 200, { 'content-type': 'video/mp4' }) })
    await expect(run(slow, 'https://www.capcut.com/template-detail/mau/9000003', stop.signal)).rejects.toThrow('Đã huỷ')
    expect(readdirSync(dir).map((x) => x.slice(0, 14)).sort()).toEqual(['capcut-9000001', 'capcut-9000002'])
    // trang chỉ sang chỗ khác không phải kho clip của CapCut thì không tải
    const stray = web({ 'template-detail': () => og('https://ke-xau.com/a.mp4'), 'a.mp4': () => reply(mp4, 200, { 'content-type': 'video/mp4' }) })
    await expect(run(stray)).rejects.toThrow('Không mở được mẫu')
    expect(stray.asked).toHaveLength(1)
  })
})
