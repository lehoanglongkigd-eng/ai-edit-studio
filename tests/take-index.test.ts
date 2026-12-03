import { existsSync, readFileSync } from 'node:fs'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { MediaEntry, TranscriptChunk } from '@shared/brain/media-index'
import type { SpecLine } from '@shared/brain/script-spec'
import { buildTakeIndex } from '../src/main/brain/index/take-index'
import { detectSlate } from '../src/main/brain/index/slate'
import { guardChunk, crossFileRepeats } from '../src/main/brain/index/asr-guard'
import { splitSentences } from '../src/main/ai/takes'

const chunk = (text: string, at: number, flags: TranscriptChunk['flags'] = []): TranscriptChunk => {
  const ws = text.split(' ').map((t, i) => ({ t, s: at + i * 0.3, e: at + i * 0.3 + 0.25 }))
  return { in: at, out: at + ws.length * 0.3, text, words: ws, flags }
}
const host = (id: string, chunks: TranscriptChunk[]): MediaEntry => ({ id, path: `/x/${id}.mp4`, name: `${id}.mp4`, kind: 'video', role: 'host', hasAudio: true, codes: [], transcript: chunks })
const line = (id: string, text: string): SpecLine => ({ id, text, codes: [], numbers: [] })

describe('chỉ mục lần quay', () => {
  it('tìm nhiều lần nói trong một file, ưu tiên lần đủ câu, bỏ đoạn bịa, gắn ngoài lề', () => {
    const l1 = line('s1.l1', 'Black Friday đại tiệc sale lớn nhất năm của Magic chính thức đổ bộ')
    const l2 = line('s2.l1', 'Máy làm sữa hạt từ 1 triệu 590 chỉ còn 900K')
    const a = host('A', [
      chunk('Hãy subscribe cho kênh Ghiền Mì Gõ', 0, ['hallucination']),
      chunk('Black Friday đại tiệc siêu xeo lớn nhất', 3),
      chunk('Black Friday đại tiệc siêu xeo lớn nhất năm của Magic chính thức đổ bộ', 8),
      chunk('Từ từ để đóng cửa thang máy', 14),
    ])
    const b = host('B', [chunk('Máy làm sữa hạt từ 1 triệu 590 chỉ còn 900 k', 1)])
    const { index, offscript } = buildTakeIndex([l1, l2], [a, b])
    const c1 = index.lines['s1.l1']
    expect(c1.length).toBe(2)
    expect(c1[0].in).toBeGreaterThanOrEqual(7.9)
    expect(c1[0].complete).toBe(true)
    expect(c1[1].complete).toBe(false)
    expect(index.lines['s2.l1'][0].mediaId).toBe('B')
    expect(offscript.A).toEqual([3])
  })

  it('lấy trọn mép câu khi host nói khác chữ, thêm tiểu từ cuối câu', () => {
    const l = line('s1.l1', 'Đi săn sale Black Friday mà chỉ săn deal thôi thì chưa đủ')
    const a = host('A', [chunk('Đi săn xe ốc lát vào đây mà chỉ săn điêu thôi thì chưa đủ đó nha', 20)])
    const c = buildTakeIndex([l], [a]).index.lines['s1.l1'][0]
    expect(c.in).toBeLessThan(20.01) // từ "Đi" (20.0), không phải từ "mà"
    expect(c.heard.endsWith('đó nha')).toBe(true)
  })

  it('số tiền viết số ↔ đọc chữ là một ("1.500K" = "1 triệu rưỡi")', () => {
    const l = line('s2.l1', 'Máy làm sữa hạt 1.500K chỉ còn 900K, nồi chiên không dầu 2.500K chỉ còn 1.400K')
    const good = host('A', [chunk('Máy làm sữa hạt 1 triệu rưỡi chỉ còn 900 Nồi chiên không dầu 2 triệu rưỡi chỉ còn 1 triệu tư', 1)])
    const other = host('B', [chunk('Máy làm sữa hạt chỉ 900k nồi chiên không dầu chỉ từ 1 triệu tư', 1)])
    const cs = buildTakeIndex([l], [good, other]).index.lines['s2.l1']
    expect(cs[0].mediaId).toBe('A')
    expect(cs[0].coverage).toBeGreaterThan(0.9)
  })

  it('câu nói diễn ý ngay sau câu trước vẫn là lần quay (paraphrase)', () => {
    const l1 = line('s4.l1', 'Đặc biệt quạt A004 Pro Max sẽ được tung xuyên suốt phiên live')
    const l2 = line('s4.l2', 'Đừng chỉ xem deal, hãy theo dõi livestream và tham gia các hoạt động để không bỏ lỡ cơ hội nhận quà nhé')
    const a = host('A', [chunk('Đặc biệt quà A004 Pro Max sẽ được tung xuyên suốt trong buổi live Mọi người hãy vừa xem live săn deal và theo dõi live stream để có cơ hội được nhận quà nữa nha', 2)])
    const { index } = buildTakeIndex([l1, l2], [a])
    const c = index.lines['s4.l2'][0]
    expect(c.flags).toContain('paraphrase')
    expect(c.in).toBeGreaterThan(index.lines['s4.l1'][0].out - 0.4)
    expect(c.heard.startsWith('Mọi người')).toBe(true)
  })

  it('không nhận nói chuyện ngoài lề làm diễn ý', () => {
    const l1 = line('s1.l1', 'Black Friday đại tiệc sale lớn nhất năm của Magic')
    const l2 = line('s1.l2', 'Máy làm sữa hạt chỉ còn 900K')
    const a = host('A', [chunk('Black Friday đại tiệc sale lớn nhất năm của Magic', 1), chunk('Từ từ để đóng cửa thang máy cao', 4.2)])
    const { index, offscript } = buildTakeIndex([l1, l2], [a])
    expect(index.lines['s1.l2']).toEqual([])
    expect(offscript.A).toEqual([1])
  })

  it('slate và đếm nhịp', () => {
    const w = (s: string) => s.split(' ').map((t, i) => ({ text: t, start: i, end: i + 0.5 }))
    expect(detectSlate(w('Cảnh 2 lần 3 Máy làm sữa hạt'))).toEqual({ skip: 4, slate: { scene: 2, take: 3 } })
    expect(detectSlate(w('cảnh hai lần ba Máy làm'))).toEqual({ skip: 4, slate: { scene: 2, take: 3 } })
    expect(detectSlate(w('1, 2, 3 Hàng loạt deal hot')).skip).toBe(3)
    expect(detectSlate(w('Một, hai, ba Đi săn sale')).skip).toBe(3)
    expect(detectSlate(w('13 tiếng đại tiệc')).skip).toBe(0)
    expect(detectSlate(w('2 triệu chỉ còn')).skip).toBe(0)
  })

  it('bộ lọc bịa', () => {
    const ws = (s: string) => s.split(' ').map((t, i) => ({ text: t, start: i * 0.3, end: i * 0.3 + 0.25 }))
    expect(guardChunk(ws('Hãy subscribe cho kênh Ghiền Mì Gõ Để không bỏ lỡ những video hấp dẫn'), 0.8, 4).flags).toContain('hallucination')
    expect(guardChunk(ws('Cảm ơn các bạn đã theo dõi và hẹn gặp lại'), 0.8, 4).real).toBe(0)
    expect(guardChunk(ws('Máy làm sữa hạt chỉ còn 900k'), 0.9, 2.5).flags).toEqual([])
    const rep = crossFileRepeats([[{ text: 'Xin chào các bạn nhé' }], [{ text: 'xin chào các bạn nhé' }], [{ text: 'Xin chào, các bạn nhé!' }]])
    expect(rep.size).toBe(1)
  })

  const ASR = process.env.NSV_E2E_OUT ? join(process.env.NSV_E2E_OUT, 'asr-v2.json') : ''
  const PROJ = '/Users/mac/Documents/AI Edit Studio/kịch bản teaser 27.11 (1)-202612030909/project.json'
  it.skipIf(!ASR || !existsSync(ASR) || !existsSync(PROJ))('teaser 27.11 thật', () => {
    const asr = JSON.parse(readFileSync(ASR, 'utf8')) as Record<string, TranscriptChunk[]>
    const proj = JSON.parse(readFileSync(PROJ, 'utf8')) as { scenes: { narration: string }[] }
    const lines: SpecLine[] = proj.scenes.flatMap((s, si) => splitSentences(s.narration).map((t, li) => line(`s${si + 1}.l${li + 1}`, t)))
    const hosts = Object.entries(asr).map(([k, v]) => ({ ...host(k, v), name: `${k}.MP4` }))
    const { index, offscript } = buildTakeIndex(lines, hosts)
    const out: string[] = []
    for (const l of lines) {
      out.push(`${l.id}: ${l.text}`)
      for (const c of index.lines[l.id].slice(0, 3)) out.push(`   ${c.score.toFixed(2)} ${c.mediaId} ${c.in}-${c.out} cov=${c.coverage} flu=${c.fluency} ${c.complete ? 'FULL' : ''} ${c.attempt}/${c.attempts} | ${c.heard}`)
    }
    out.push(`offscript: ${JSON.stringify(offscript)}`)
    writeFileSync(join(process.env.NSV_E2E_OUT!, 'takes.txt'), out.join('\n'))
    expect(index.lines['s1.l1'][0].mediaId).toBe('C5008')
  })
})
