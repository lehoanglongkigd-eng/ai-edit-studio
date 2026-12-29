/**
 * (0.18) AI XẾP CẢNH cho video chỉ có nhạc. App đo máy quay rồi đưa Claude danh sách các khúc êm (`goodShots`); Claude chọn khúc nào hợp
 * điều người dùng muốn thấy, xếp thành một mạch hình, chỉ ra cảnh nào nên để lâu, cảnh nào nên chiếu chậm. Giây nào cắt vào đâu vẫn do
 * app tính theo nhạc (`reelTiming`). Không có Claude, hoặc Claude lỗi, thì app tự xếp theo số đo và nói rõ cho người dùng.
 */
import { z } from 'zod'
import { REEL_TOPIC } from '@shared/templates/form'
import type { PointKind, PointsParams } from '@shared/templates/job'
import { spanName } from '../../media/camera'
import type { ClipInfo } from '../grid'
import { fillCuts, goodShots, longestReel, orderShots, REEL_MIN, roughCuts, shotKey, type ReelCut, type ReelShot } from './reel'
import { ask, relevance, shortTitle, type PointsScript, type WriteOptions } from './script'

/** trung bình một cảnh mấy giây khi chưa học mẫu nào: đủ để nhìn ra cái đẹp, chưa kịp chán */
export const REEL_SHOT_SEC: Record<PointKind, number> = { beauty: 2, knowledge: 1.7 }

const ReelSchema = z.object({
  title: z.string().describe('tên bộ cảnh, 2–6 chữ, VD «Dưỡng tóc buổi sáng»; để đặt tên dự án, không hiện trên hình'),
  angle: z.string().describe('mạch hình đi thế nào, một câu ngắn tối đa 80 ký tự, VD «Từ toàn cảnh vào cận tay, kết bằng mái tóc bóng»'),
  shots: z
    .array(
      z.object({
        id: z.string().describe('mã khúc, VD k12'),
        long: z.boolean().describe('true = cảnh đáng ngắm, để lâu hơn các cảnh khác'),
        slow: z.boolean().describe('true = chiếu chậm lại một nửa; chỉ dùng cho khúc có ghi «chậm được»'),
      }),
    )
    .describe('các khúc theo đúng thứ tự chiếu'),
  spare: z.array(z.string()).describe('mã 3–8 khúc khác vẫn hợp điều người dùng muốn thấy, hợp nhất trước, app dùng khi video còn thiếu giây; không còn khúc hợp thì để rỗng'),
})
const ReelsSchema = z.object({
  reels: z.array(ReelSchema).describe('mỗi video một bộ cảnh, theo thứ tự'),
  missing: z.array(z.string()).describe('điều người dùng muốn thấy mà không khúc nào có, mỗi điều vài chữ; đủ cả thì để rỗng'),
})
type Reels = z.infer<typeof ReelsSchema>

const vi = (v: number): string => v.toFixed(1).replace('.', ',')

/** một dòng cho mỗi khúc: Claude không xem được hình nên phải kể đủ dài mấy giây, máy đi thế nào, quay cái gì */
export function shotLines(shots: ReelShot[]): string {
  const no = new Map([...new Set(shots.map((s) => s.clip.id))].map((id, i) => [id, i + 1]))
  return shots
    .map((s) =>
      [
        s.code,
        `clip ${no.get(s.clip.id)}`,
        s.clip.kind === 'image' ? 'ảnh' : `${vi(s.to - s.from)} giây`,
        s.camera ? spanName(s.camera) : '',
        s.slowable ? 'chậm được' : '',
        `hay ${Math.max(1, Math.min(5, Math.round(s.importance)))}/5`,
        [s.what, s.clip.subject && s.what !== s.clip.subject ? `(${s.clip.subject})` : ''].filter(Boolean).join(' '),
      ]
        .filter(Boolean)
        .join(' · '),
    )
    .join('\n')
}

export interface ReelAsk {
  /** hỏi cho những video nào (đếm từ 0) */
  at: number[]
  /** các bộ cảnh đã có của video khác */
  others: ReelCut[][]
  /** các bộ cảnh người dùng vừa bỏ của chính video này */
  dropped: ReelCut[][]
}

const codesIn = (cuts: ReelCut[]): string => cuts.map((c) => c.code).join(', ')

export function reelPrompt(kind: PointKind, p: PointsParams, shots: ReelShot[], topic: string, a: ReelAsk, o: { avg: number; guide?: string[] }): string {
  const n = a.at.length
  const wants = p.topic === REEL_TOPIC ? 'chưa dặn gì, bạn chọn những cảnh đẹp nhất' : p.topic
  const mine = a.at.map((i) => p.topics?.[i]?.trim() ?? '')
  const about = Math.max(3, Math.round(p.durationSec / o.avg))
  return [
    `Bạn là người dựng video ngắn kiểu ${kind === 'beauty' ? 'BEAUTY (chăm sóc tóc, da, làm đẹp)' : 'CẬN CẢNH, KỂ BẰNG HÌNH'}. Video chỉ có nhạc: không giọng đọc, không chữ. Hình phải tự kéo người xem đi từ cảnh đầu tới cảnh cuối.`,
    `NGƯỜI DÙNG MUỐN THẤY: ${wants}`,
    `DẶN THÊM: ${p.notes || '(không có)'}`,
    ...(mine.some(Boolean) ? [`RIÊNG TỪNG VIDEO (yêu cầu chính, đúng thứ tự):`, ...mine.map((t, k) => `${k + 1}. ${t || '(để trống: bạn tự chọn kiểu cảnh khác các video kia)'}`)] : []),
    topic ? `Source quay: ${topic}` : '',
    o.guide?.length ? `CÁCH DỰNG CỦA VIDEO MẪU (học nhịp, cách mở đầu, thứ tự cảnh; lời dặn của người dùng được ưu tiên hơn):\n${o.guide.map((x) => `- ${x}`).join('\n')}` : '',
    '',
    'Các khúc dùng được. App đã đo máy quay và bỏ hết khúc rung. Mỗi dòng: mã, clip, dài mấy giây, máy quay đi thế nào, có chiếu chậm được không, hay tới đâu, quay cái gì.',
    shotLines(shots),
    '',
    `Xếp cảnh cho ${n > 1 ? `${n} video` : 'một video'}, ${n > 1 ? 'mỗi video ' : ''}dài chừng ${Math.round(p.durationSec)} giây, khoảng ${about} cảnh, trung bình mỗi cảnh ${vi(o.avg)} giây. Người dùng dặn nhịp nhanh thì nhiều cảnh hơn, dặn chậm thì ít cảnh hơn.`,
    'Cách chọn:',
    '- Chỉ lấy khúc đúng điều người dùng muốn thấy. Khúc đẹp mà lạc chuyện thì bỏ. Ít khúc hợp thì chọn ít cảnh thôi, app tự lo độ dài.',
    '- Cảnh đầu phải khiến người đang lướt dừng lại: một động tác đẹp, một cận cảnh lạ mắt, hoặc chính thành phẩm.',
    '- Sau đó đi thành một mạch xem là hiểu, ví dụ từ lúc bắt đầu, tới lúc làm, tới lúc xong. Việc nào làm trước thì chiếu trước.',
    '- Hai cảnh liền nhau nên khác clip và khác cỡ cảnh (toàn, trung, cận). Hai cú lia cùng hướng nối nhau thì rất mượt, ngược hướng thì chen một cảnh đứng yên vào giữa.',
    '- Cảnh cuối là thành phẩm hoặc khoảnh khắc đẹp nhất, để ngân lâu.',
    '- Không chiếu một khúc hai lần. Vài khúc na ná nhau thì lấy một khúc đẹp nhất.',
    '- «long» cho nhiều nhất một phần tư số cảnh. «slow» cho động tác đẹp như vuốt tóc, giọt nước rơi, tay thoa kem, nhiều nhất một phần ba số cảnh, và chỉ với khúc có ghi «chậm được».',
    ...(kind === 'beauty' ? ['- Không xếp cảnh thành kiểu trước và sau nếu source không quay thật cả hai.'] : []),
    ...(n > 1 || a.others.length ? ['- Mỗi video phải khác hẳn: cảnh mở đầu khác clip, bộ cảnh khác nhau nhiều nhất có thể, mạch hình khác nhau.'] : []),
    ...(a.others.length ? [`Các video khác trong lượt đã lấy: ${a.others.map((x) => codesIn(x)).join(' | ')}. Tránh dùng lại khi còn khúc khác hợp.`] : []),
    ...(a.dropped.length ? [`Người dùng đã bỏ ${a.dropped.length > 1 ? 'các bộ cảnh' : 'bộ cảnh'} này: ${a.dropped.map((x) => codesIn(x)).join(' | ')}. Chọn bộ khác hẳn: cảnh mở đầu khác, phần lớn các cảnh khác.`] : []),
  ]
    .filter((x) => x !== '')
    .join('\n')
}

/** câu trả lời → cảnh thật: mã lạ và mã lặp thì bỏ, chiếu chậm chỉ khi khúc đó chậm được (hàm thuần) */
export function cutsOf(reply: Pick<Reels['reels'][number], 'shots' | 'spare'>, shots: ReelShot[]): { cuts: ReelCut[]; spare: ReelShot[] } {
  const by = new Map(shots.map((s) => [s.code, s]))
  const seen = new Set<string>()
  const take = (id: string): ReelShot | undefined => {
    const s = by.get(id.trim().toLowerCase())
    if (!s || seen.has(s.code)) return undefined
    seen.add(s.code)
    return s
  }
  const cuts = reply.shots.flatMap((x): ReelCut[] => {
    const s = take(x.id)
    return s ? [{ ...s, ...(x.long ? { long: true } : {}), ...(x.slow && s.slowable ? { slow: true } : {}) }] : []
  })
  return { cuts, spare: reply.spare.flatMap((id) => take(id) ?? []) }
}

export interface ReelSet {
  /** bộ cảnh của từng video, cùng thứ tự với `scripts` */
  reels: ReelCut[][]
  /** cùng bộ cảnh đó ở khuôn kịch bản, để hộp «Xem trước» và báo cáo dùng chung */
  scripts: PointsScript[]
  warnings: string[]
}

const clean = (s: string): string => s.replace(/\p{Extended_Pictographic}/gu, '').replace(/["“”«»]/g, '').replace(/\s+/g, ' ').trim()

/** bộ cảnh → khuôn kịch bản: mỗi cảnh một dòng, kèm giây sẽ lấy trong clip (hàm thuần) */
export function reelScript(cuts: ReelCut[], o: { title: string; angle?: string; about?: string; sec: number; by: 'claude' | 'user' }): PointsScript {
  const at = roughCuts(cuts, o.sec)
  return {
    ...(o.about ? { about: o.about } : {}),
    ...(o.angle ? { angle: o.angle } : {}),
    hook: o.title,
    hookTitle: o.title,
    ...(cuts[0] ? { hookClip: cuts[0].clip.id, hookAt: at[0].from } : {}),
    points: cuts.map((c, i) => ({ title: c.what.slice(0, 120), say: c.what.slice(0, 400), clipIds: [c.clip.id], ...(c.clip.kind === 'video' ? { at: { from: at[i].from, to: at[i].to } } : {}), ...(at[i].slow ? { slow: true } : {}) })),
    ending: '',
    by: o.by,
    ai: true,
    sec: Math.round(o.sec),
    warnings: [],
  }
}

/** nhịp khi không có Claude: đọc trong lời dặn */
const paceIn = (notes = ''): number => (/nhanh|dồn dập|năng động|sôi động/i.test(notes) ? 0.7 : /chậm|nhẹ nhàng|thư giãn|từ từ|êm ả/i.test(notes) ? 1.4 : 1)

/**
 * BỘ CẢNH CHO CẢ LƯỢT: mỗi video một bộ. `params.redo` = các video người dùng bấm «Chọn lại cảnh», theo đúng thứ tự bấm: làm lại y từng
 * bước nên lúc dựng ra đúng bộ cảnh đã xem.
 */
export async function pickReels(kind: PointKind, p: PointsParams, count: number, clips: ClipInfo[], topic: string, o: WriteOptions & { shotSec?: number; used?: Map<string, number>; opened?: Set<string> }): Promise<ReelSet> {
  const avg = o.shotSec ? Math.min(3.5, Math.max(0.8, o.shotSec)) : REEL_SHOT_SEC[kind]
  const sec = p.durationSec
  const shots = goodShots(clips, { need: sec * count * 1.4 })
  if (!shots.length) throw new Error('Không có khúc quay nào đủ êm để dựng. Thêm clip quay vững tay hơn, hoặc giữ máy yên thêm vài giây mỗi cảnh.')
  if (longestReel(shots) < REEL_MIN) throw new Error(`Source chỉ có ${vi(longestReel(shots))} giây cảnh quay êm, chưa đủ một video. Thêm clip rồi dựng lại nhé.`)
  const any = p.topic === REEL_TOPIC && !p.topics?.some((t) => t.trim())
  const used = new Map(o.used ?? [])
  const opened = new Set(o.opened ?? [])
  const reels: ReelCut[][] = []
  const words: { title: string; angle?: string; by: 'claude' | 'user' }[] = []
  const warnings: string[] = []
  const about = (i: number): string => p.topics?.[i]?.trim() ?? ''
  const mark = (cuts: ReelCut[], n: 1 | -1): void => cuts.forEach((c) => used.set(shotKey(c), (used.get(shotKey(c)) ?? 0) + n))

  /** khúc hay nhất, chưa dùng ở video khác đứng trước */
  const fresh = (list: ReelShot[]): ReelShot[] => {
    const worth = (s: ReelShot): number => s.score - 2 * (used.get(shotKey(s)) ?? 0)
    return [...list].sort((a, b) => worth(b) - worth(a))
  }
  /** app tự xếp theo số đo; người dùng có ghi muốn thấy gì thì khúc trùng chữ được cộng điểm */
  const byRules = (i: number): ReelCut[] => {
    const text = [any ? '' : p.topic, about(i), p.notes ?? ''].join(' ')
    const liked = shots.map((s) => ({ ...s, score: s.score + Math.min(3, relevance(text, s.clip)) }))
    const cuts = orderShots(liked, { sec, avg: avg * paceIn(p.notes), variant: i, used, opened })
    return fillCuts(cuts, fresh(liked), sec)
  }
  const put = (i: number, cuts: ReelCut[], w: (typeof words)[number]): void => {
    if (reels[i]) mark(reels[i], -1)
    reels[i] = cuts
    words[i] = w
    mark(cuts, 1)
    opened.add(cuts[0].clip.id)
  }
  const nameOf = (i: number): string => shortTitle(about(i) || (any ? '' : p.topic) || 'Cảnh đẹp', 40)

  const lacks = new Set<string>()
  const askFor = async (a: ReelAsk): Promise<{ cuts: ReelCut[]; title: string; angle?: string }[]> => {
    const prompt = reelPrompt(kind, p, shots, topic, a, { avg, ...(o.guide ? { guide: o.guide } : {}) })
    const reply = await ask('reel', ReelsSchema, prompt, 5000 + Math.round((sec / avg) * 60 + 600) * a.at.length, { ...o, claude: o.claude! })
    for (const x of reply.missing) if (x.trim()) lacks.add(clean(x).slice(0, 80))
    return a.at.map((i, k) => {
      const x = reply.reels[k]
      const { cuts, spare } = x ? cutsOf(x, shots) : { cuts: [], spare: [] }
      // không dặn muốn thấy gì thì khúc đẹp nào cũng thêm được; có dặn thì chỉ thêm khúc Claude bảo hợp
      const has = new Set([...cuts, ...spare].map((s) => s.code))
      const full = cuts.length ? fillCuts(cuts, [...spare, ...(any ? fresh(shots.filter((s) => !has.has(s.code))) : [])], sec) : []
      if (longestReel(full) < REEL_MIN) return { cuts: [], title: '' }
      return { cuts: full, title: shortTitle(clean(x.title), 40) || nameOf(i), ...(clean(x.angle) ? { angle: shortTitle(clean(x.angle), 90) } : {}) }
    })
  }
  const failed = (e: Error): void => {
    if (o.signal?.aborted) throw e
    warnings.push(`Claude chưa xếp được cảnh (${e.message.split('\n')[0].slice(0, 120)}) nên app tự chọn theo số đo, chưa theo được lời dặn.`)
  }

  if (o.claude) {
    // bài dài thì mỗi lượt hỏi ít video hơn, để Claude không phải trả lời quá dài
    const most = sec > 45 ? 3 : 5
    try {
      for (let i = 0; i < count; i += most) {
        const at = Array.from({ length: Math.min(most, count - i) }, (_, k) => i + k)
        const got = await askFor({ at, others: reels.filter(Boolean), dropped: [] })
        got.forEach((x, k) => x.cuts.length && put(at[k], x.cuts, { title: x.title, ...(x.angle ? { angle: x.angle } : {}), by: 'claude' }))
      }
    } catch (e) {
      failed(e as Error)
    }
  } else warnings.push(any && !p.notes ? 'Chưa kết nối Claude nên app chọn cảnh theo số đo: khúc êm, cú lia đẹp, chỗ có động tác.' : 'Chưa kết nối Claude nên app chọn cảnh theo số đo, chưa theo được lời dặn.')
  for (let i = 0; i < count; i++) if (!reels[i]) put(i, byRules(i), { title: nameOf(i), by: 'user' })

  const dropped = new Map<number, ReelCut[][]>()
  for (const i of p.redo ?? []) {
    if (!reels[i]) continue
    const had = [...(dropped.get(i) ?? []), reels[i]].slice(-3)
    dropped.set(i, had)
    if (o.claude) {
      try {
        const [x] = await askFor({ at: [i], others: reels.filter((_, k) => k !== i), dropped: had })
        if (x.cuts.length) {
          put(i, x.cuts, { title: x.title, ...(x.angle ? { angle: x.angle } : {}), by: 'claude' })
          continue
        }
      } catch (e) {
        failed(e as Error)
      }
    }
    // bộ vừa bỏ vẫn tính là đã dùng, để lần này app né
    mark(had[had.length - 1], 1)
    put(i, byRules(i), { title: nameOf(i), by: 'user' })
  }
  if (lacks.size) warnings.push(`Source không có cảnh: ${[...lacks].slice(0, 4).join('; ')}. App lấy các cảnh gần nhất với điều bạn muốn.`)
  return {
    reels,
    scripts: reels.map((cuts, i) => reelScript(cuts, { ...words[i], ...(about(i) ? { about: about(i) } : {}), sec: Math.min(sec, longestReel(cuts)) })),
    warnings: [...new Set(warnings)],
  }
}
