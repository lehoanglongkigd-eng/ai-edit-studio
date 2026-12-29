// (0.18) clip gửi từ điện thoại: đặt lại tên, gửi từng khúc, đứt mạng thì gửi tiếp, dừng thì dọn sạch
import { existsSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { clipName, dropDelivery, finishDelivery, receivePiece, receiving, startDelivery } from '../src/main/phone/inbox'

const root = join(mkdtempSync(join(tmpdir(), 'cukcuk-inbox-')), 'Từ điện thoại')
const body = (b: Buffer): Readable => Readable.from([b.subarray(0, 3), b.subarray(3)].filter((x) => x.length))
const clip = (n: number, seed = 7): Buffer => Buffer.from(Array.from({ length: n }, (_, i) => (i * seed) % 251))
const file = (name: string, size: number, type = ''): { name: string; size: number; type: string } => ({ name, size, type })

describe('clip gửi từ điện thoại', () => {
  it('đặt lại tên cho an toàn, chỉ nhận video và ảnh', () => {
    expect(['IMG_1.MOV', '../../x.mp4', 'C:\\a\\b.jpg', 'a:b?.mp4', 'CON.mp4', ' .an.mp4', 'Sấy tóc 1.mov'].map((x) => clipName(x))).toEqual(['IMG_1.MOV', 'x.mp4', 'b.jpg', 'a-b-.mp4', 'clip CON.mp4', 'an.mp4', 'Sấy tóc 1.mov'])
    expect([clipName('video', 'video/quicktime'), clipName('IMG_2.HEIC', 'image/jpeg'), clipName('1000012', 'video/mp4')]).toEqual(['video.mov', 'IMG_2.HEIC.jpg', '1000012.mp4'])
    for (const [name, type] of [['a.heic', 'image/heic'], ['x.exe', ''], ['nhạc.mp3', 'audio/mpeg'], ['kịch bản.txt', 'text/plain'], ['', '']]) expect(clipName(name, type)).toBeNull()
  })
  it('gửi từng khúc; lệch chỗ thì chỉ báo chỗ đúng; đủ rồi mới mang tên thật', async () => {
    const a = clip(100)
    const r = await startDelivery(root, null, [file('IMG_1.MOV', 100), file('ghi chu.txt', 5), file('img_1.mov', 4)])
    expect(r).toMatchObject({ take: [0, 2], skip: ['ghi chu.txt'] })
    expect(receiving()).toBe(true)
    expect(await receivePiece(r.id, 0, 0, body(a.subarray(0, 40)))).toEqual({ at: 40 })
    await expect(finishDelivery(r.id)).rejects.toThrow('chưa nhận đủ')
    const dir = join(root, readdirSync(root)[0])
    expect(basename(dir)).toMatch(/^\d{4}-\d\d-\d\d \d\dh\d\d$/)
    expect(readdirSync(dir)).toEqual(['IMG_1.MOV.dang-gui'])
    // hỏi xem tới đâu, gửi nhầm chỗ cũ: không ghi gì thêm
    expect(await receivePiece(r.id, 0, 0, body(Buffer.alloc(0)))).toEqual({ at: 40 })
    expect(await receivePiece(r.id, 0, 10, body(a.subarray(10, 60)))).toEqual({ at: 40 })
    expect(await receivePiece(r.id, 0, 40, body(a.subarray(40)))).toEqual({ at: 100 })
    // hai file trùng tên thì đánh số, không ghi đè
    await receivePiece(r.id, 2, 0, body(clip(4)))
    const done = await finishDelivery(r.id)
    expect(done).toEqual({ dir, files: [join(dir, 'IMG_1.MOV'), join(dir, 'img_1 (2).mov')] })
    expect(readFileSync(done.files[0]).equals(a)).toBe(true)
    // mạng chập chờn hỏi lại thì vẫn trả lời; chốt rồi thì không xoá được nữa
    expect(await finishDelivery(r.id)).toEqual(done)
    expect(await dropDelivery(r.id)).toBe(false)
    expect(receiving()).toBe(false)

    // gửi thêm vào đúng thư mục đó
    const more = await startDelivery(root, dir, [file('IMG_1.MOV', 6)])
    await receivePiece(more.id, 0, 0, body(clip(6)))
    expect((await finishDelivery(more.id)).files).toEqual([join(dir, 'IMG_1 (3).MOV')])
    expect(readFileSync(join(dir, 'IMG_1.MOV')).equals(a)).toBe(true)
  })
  it('hai lượt cùng gửi vào một thư mục: tên trùng thì đánh số, không lượt nào đè lượt nào', async () => {
    const dir = join(root, 'hai lượt')
    mkdirSync(dir)
    const [a, b] = [await startDelivery(root, dir, [file('IMG_9.MOV', 3)]), await startDelivery(root, dir, [file('IMG_9.MOV', 4)])]
    await receivePiece(a.id, 0, 0, body(clip(3)))
    await receivePiece(b.id, 0, 0, body(clip(4)))
    expect([(await finishDelivery(a.id)).files, (await finishDelivery(b.id)).files]).toEqual([[join(dir, 'IMG_9.MOV')], [join(dir, 'IMG_9 (2).MOV')]])
    expect(['IMG_9.MOV', 'IMG_9 (2).MOV'].map((x) => readFileSync(join(dir, x)).length)).toEqual([3, 4])
  })
  it('khúc cũ còn treo ở đường mạng cũ thì cắt, khúc mới không bị ghi chồng', async () => {
    const a = clip(60, 11)
    const { id } = await startDelivery(root, null, [file('b.mp4', 60)])
    const hung = new PassThrough()
    const first = receivePiece(id, 0, 0, hung)
    hung.write(a.subarray(0, 20))
    await expect.poll(async () => readdirSync(root).flatMap((d) => readdirSync(join(root, d)).filter((x) => x.startsWith('b.mp4')).map((x) => readFileSync(join(root, d, x)).length))).toEqual([20])
    const second = receivePiece(id, 0, 20, body(a.subarray(20)))
    await expect(first).rejects.toThrow()
    expect(await second).toEqual({ at: 60 })
    expect(readFileSync((await finishDelivery(id)).files[0]).equals(a)).toBe(true)
  })
  it('gửi dài hơn đã báo, hết chỗ, toàn file lạ, lượt không còn: nói rõ', async () => {
    const { id } = await startDelivery(root, null, [file('c.mp4', 10)])
    await expect(receivePiece(id, 0, 0, body(clip(30)))).rejects.toThrow('không khớp')
    await expect(receivePiece(id, 1, 0, body(clip(3)))).rejects.toThrow('không còn')
    await expect(receivePiece('la', 0, 0, body(clip(3)))).rejects.toThrow('không còn')
    await expect(startDelivery(root, null, [file('a.heic', 5, 'image/heic')])).rejects.toThrow('chưa đọc được loại file này: a.heic')
    await expect(startDelivery(root, null, Array.from({ length: 100 }, () => file('to.mp4', 1e13)))).rejects.toThrow('không đủ chỗ')
  })
  it('dừng gửi: xoá clip vừa nhận, clip lượt trước còn nguyên; file dở để quá lâu thì dọn', async () => {
    const dir = join(root, 'lượt trước')
    mkdirSync(dir)
    writeFileSync(join(dir, 'giu.mp4'), 'giữ')
    const { id } = await startDelivery(root, dir, [file('x.mp4', 4), file('y.mp4', 50)])
    await receivePiece(id, 0, 0, body(clip(4)))
    await receivePiece(id, 1, 0, body(clip(9)))
    expect(readdirSync(dir).sort()).toEqual(['giu.mp4', 'x.mp4', 'y.mp4.dang-gui'])
    expect(await dropDelivery(id)).toBe(true)
    expect(readdirSync(dir)).toEqual(['giu.mp4'])

    const old = join(root, 'bỏ dở')
    mkdirSync(old)
    writeFileSync(join(old, 'z.mp4.dang-gui'), 'dở')
    utimesSync(join(old, 'z.mp4.dang-gui'), new Date(0), new Date(0))
    writeFileSync(join(dir, 'moi.mp4.dang-gui'), 'đang nhận')
    await startDelivery(root, null, [file('t.mp4', 4)])
    await expect.poll(() => existsSync(old)).toBe(false)
    expect(readdirSync(dir).sort()).toEqual(['giu.mp4', 'moi.mp4.dang-gui'])
  })
})
