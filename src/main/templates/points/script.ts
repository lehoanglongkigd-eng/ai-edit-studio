/**
 * (0.10) KỊCH BẢN THEO Ý cho mẫu Kiến thức / Beauty — một lượt Claude (model chính, cache theo nội dung) đọc chủ đề +
 * thông tin thật + ghi chú + danh sách clip → mở đầu, các ý (tít, lời đọc, clip khớp ý đó) và lời kết.
 *  - Người dùng tự ghi phần nào thì phần đó giữ NGUYÊN CHỮ, Claude chỉ ghép clip và viết phần còn trống.
 *  - Không bịa: số liệu / công dụng chỉ lấy từ thông tin người dùng đưa hoặc chữ thấy trên hình; thiếu thì nói chung và
 *    báo người dùng. Beauty: không dùng lời hứa kiểu y tế.
 *  - Không có Claude: phải tự ghi mở đầu + các ý; clip ghép theo từ trùng trong tên file.
 *  - (0.14) Nhiều video: `writeScripts` cho mỗi video một kịch bản khác hẳn (góc kể, câu mở đầu, tít, lời, cảnh).
 *  - (0.15) Video nào người dùng chọn chủ đề riêng (`params.topics`) thì kịch bản video đó viết đúng chủ đề ấy.
 */
import { createHash } from 'node:crypto'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { foldText } from '@shared/music-mood'
import { shortTitle } from '@shared/templates/own-script'
import { riskyClaims, strayNumbers } from '@shared/templates/claims'
import type { Point, PointKind, PointsParams } from '@shared/templates/job'
import { hasTopics, topicBrief } from '@shared/templates/takes'
import { noteByVideo, writeApart, type Spoken } from '@shared/templates/variety'
import { claudeClient } from '../../brain/claude/client'
import type { BrainCache, BrainClaude } from '../editor'
import type { ClipInfo } from '../grid'
import { narrationWords } from '../narration'

export { shortTitle }

export interface ScriptPoint extends Point {
  /** clip khớp ý này (rỗng = source không có cảnh hợp) */
  clipIds: string[]
  /** (0.15) không có clip quay đúng việc: clip gần nhất cùng câu chuyện, xem `nearPoints` */
  nearIds?: string[]
  /** mô tả cảnh cần có — để tạo bằng AI khi người dùng chọn */
  scene?: string
  sceneEn?: string
}

export interface PointsScript {
  /** (0.15) chủ đề người dùng chọn cho video này */
  about?: string
  /** (0.14) góc kể của video này khi mỗi video một kịch bản */
  angle?: string
  hook: string
  hookTitle: string
  /** (0.13) nhãn + tít cho hộp chữ mở đầu (trống = app tự lấy) */
  kicker?: string
  headline?: string
  hookClip?: string
  /** (0.11.1) clip Claude chọn cho lúc đọc lời mở đầu / lời kết */
  hookClips?: string[]
  endingClips?: string[]
  points: ScriptPoint[]
  ending: string
  by: 'claude' | 'user'
  warnings: string[]
}

const ReplySchema = z.object({
  hook: z.string().describe('lời mở đầu giọng AI đọc, 1–2 câu ngắn nêu đúng băn khoăn người xem đang gặp'),
  hookTitle: z.string().describe('tít mở đầu trên hình, tối đa 32 ký tự'),
  kicker: z.string().describe('nhãn 1–3 chữ IN HOA đè trên hộp tít, đúng không khí lời mở đầu, VD «CẢNH BÁO», «CHẤN ĐỘNG», «SỰ THẬT», «MẸO HAY»; tối đa 16 ký tự'),
  headline: z.string().describe('tít trong hộp chữ lớn lúc mở đầu: 5–11 chữ, tối đa 48 ký tự, nói thẳng chuyện đáng chú ý nhất'),
  hookClip: z.string().nullable().describe('mã clip hợp nhất để mở đầu, VD c3; null nếu không có'),
  points: z.array(
    z.object({
      label: z.string().describe('nhãn nhỏ, tối đa 14 ký tự, VD «Bí quyết 1», «Lỗi 2», «Bước 3»'),
      title: z.string().describe('tít của ý trên hình, tối đa 32 ký tự'),
      say: z.string().describe('lời đọc của ý này, 1–3 câu ngắn'),
      clips: z.array(z.string()).describe('mã các clip quay ĐÚNG việc đang nói (tối đa 4); không có clip khớp thì để rỗng, đừng gán đại'),
      nearClips: z
        .array(z.string())
        .describe('chỉ ghi khi clips rỗng: mã 2–4 clip gần nhất cùng câu chuyện để lên hình lúc đọc ý này, VD nói nguyên nhân tai nạn thì lấy cảnh hiện trường. Không lấy clip trái lời, VD đang nói mối nguy mà lên hình món được khuyên dùng. Không có thì để rỗng'),
      scene: z.string().describe('mô tả ngắn cảnh minh hoạ ý này (tiếng Việt)'),
      sceneEn: z.string().describe('mô tả cảnh tiếng Anh cho AI tạo hình: chủ thể, hành động, bối cảnh, ánh sáng; không chữ, không logo, không mặt người cận'),
    }),
  ),
  ending: z.string().describe('lời kết 1 câu: nhắc lại điều chính, mời lưu lại'),
  hookClips: z.array(z.string()).describe('mã 2–4 clip hợp với LỜI MỞ ĐẦU, đúng chuyện đang nêu; không có thì để rỗng'),
  endingClips: z.array(z.string()).describe('mã 2–4 clip hợp với LỜI KẾT (ưu tiên clip chưa dùng cho ý nào); không có thì để rỗng'),
  missingInfo: z.array(z.string()).describe('thông tin còn thiếu khiến lời phải nói chung chung (rỗng nếu đủ)'),
})
type Reply = z.infer<typeof ReplySchema>
const OneOfSet = ReplySchema.extend({ angle: z.string().describe('góc kể riêng của video này, tối đa 60 ký tự, VD «Dấu hiệu rò gas và việc cần làm ngay»') })
const SetSchema = z.object({ scripts: z.array(OneOfSet).describe('mỗi video một kịch bản, theo thứ tự') })

const RULES: Record<PointKind, string[]> = {
  knowledge: [
    '- Giọng gần gũi, câu ngắn, nói thẳng việc cần làm. Mỗi ý chỉ một việc.',
    '- Chỉ nêu điều chắc chắn đúng.',
  ],
  beauty: [
    '- Giọng nhẹ nhàng, thân mật như chia sẻ với bạn bè. Không chê ngoại hình người xem.',
    '- Chỉ nói công dụng có trong THÔNG TIN THẬT. Không dùng: trị, chữa, đặc trị, dứt điểm, cam kết, 100%, tốt nhất, số 1, hiệu quả tức thì. Mỹ phẩm và máy chăm sóc cá nhân không phải thuốc.',
    '- Không mô tả kết quả trước / sau nếu không có clip quay thật.',
  ],
}

/** (0.14) viết một loạt kịch bản khác nhau */
export interface SetAsk {
  /** viết cho những video nào lượt này (số thứ tự từ 0) */
  at: number[]
  /** kịch bản các video khác đã có, không được viết giống */
  done: PointsScript[]
  /** lượt viết lại vì lần trước giống nhau quá */
  again?: boolean
}

export function pointsPrompt(kind: PointKind, p: PointsParams, clips: { code: string; clip: ClipInfo }[], topic: string, guide: string[] = [], set?: SetAsk): string {
  const list = clips
    .map(({ code, clip: c }) => {
      const hi = [...c.highlights].sort((a, b) => b.importance - a.importance).slice(0, 2)
      const text = c.onScreenText?.length ? ` · chữ trên hình: ${c.onScreenText.slice(0, 3).join(' / ').slice(0, 80)}` : ''
      return `- ${code} (${c.kind === 'image' ? 'ảnh' : `${c.durationSec.toFixed(1)}s`}): ${c.subject || c.name}${hi.length ? ` — ${hi.map((h) => h.what).join('; ')}` : ''}${text}`
    })
    .join('\n')
  const words = narrationWords(p.durationSec)
  const own = p.points.length > 0
  const topics = set ? topicBrief(p.topics, set.at) : []
  const alone = set ? '' : (p.topics?.[0] ?? '')
  const brief = (s: PointsScript): string => [s.hook, ...s.points.map((x) => `${x.title}: ${x.say}`), s.ending].filter(Boolean).join(' | ').slice(0, 900)
  return [
    `Bạn viết kịch bản video ngắn tiếng Việt kiểu ${kind === 'beauty' ? 'BEAUTY (chăm sóc tóc, da, làm đẹp)' : 'CHIA SẺ KIẾN THỨC'}, giọng AI đọc trên hình có sẵn.`,
    `CHỦ ĐỀ: ${p.topic}`,
    alone && !own ? `CHỦ ĐỀ RIÊNG CỦA VIDEO NÀY (cả bài viết đúng phần này của chủ đề trên): ${alone}` : '',
    topic ? `Footage quay: ${topic}` : '',
    `THÔNG TIN THẬT (nguồn duy nhất cho số liệu, công dụng):\n${p.facts || '(người dùng không đưa)'}`,
    `GHI CHÚ CỦA NGƯỜI DỰNG: ${p.notes || '(không có)'}`,
    guide.length ? `CÁCH KỂ CỦA VIDEO MẪU (học nhịp kể, cách mở đầu, giọng văn; không chép nội dung; ghi chú của người dựng được ưu tiên hơn):\n${guide.map((x) => `- ${x}`).join('\n')}` : '',
    '',
    'Clip có sẵn:',
    list || '(không có clip nào)',
    '',
    p.hook ? `LỜI MỞ ĐẦU người dùng đã ghi (giữ nguyên): ${p.hook}` : '',
    p.hookTitle ? `TÍT MỞ ĐẦU người dùng đã ghi (giữ nguyên): ${p.hookTitle}` : '',
    own ? `CÁC Ý người dùng đã ghi — trả về ĐÚNG ${p.points.length} ý, đúng thứ tự, chép nguyên chữ; việc của bạn là ghép clip:\n${p.points.map((x, i) => `${i + 1}. ${x.label ? `[${x.label}] ` : ''}${x.auto ? '(chưa có tít, bạn đặt tít ngắn)' : x.title}: ${x.say}`).join('\n')}` : '',
    p.ending ? `LỜI KẾT người dùng đã ghi (giữ nguyên): ${p.ending}` : '',
    set?.done.length ? `KỊCH BẢN CÁC VIDEO ĐÃ CÓ (lấy thông tin được, nhưng không chép lại câu nào, không dùng lại góc kể, câu mở đầu hay tít):\n${set.done.map((s, i) => `- Video ${i + 1}${s.angle || s.about ? ` (${[s.about, s.angle].filter(Boolean).join(' · ')})` : ''}, tít «${s.headline || s.hookTitle}»: ${brief(s)}`).join('\n')}` : '',
    '',
    ...(set
      ? [
          `VIẾT ${set.at.length} KỊCH BẢN cho ${set.at.length} video đăng trên cùng một kênh. Người xem lướt gặp cả loạt phải thấy đây là những video khác hẳn nhau, không phải một bài đọc lại.${set.again ? ' Lần viết trước có bài gần như chép lại bài khác, lần này phải khác rõ.' : ''}`,
          ...topics,
          `- Mỗi video một GÓC KỂ riêng (angle), vẫn đúng ${topics.length ? 'chủ đề riêng của video đó' : 'chủ đề'} và ghi chú. VD: kể một tình huống thật trong nhà · dấu hiệu nhận biết và cách xử lý · so sánh được và chưa được · hiểu lầm hay gặp · làm theo từng bước · hỏi và đáp · lời khuyên khi chọn mua.`,
          topics.length
            ? '- Ghi chú nêu nhiều việc thì đưa mỗi việc vào video có chủ đề riêng hợp nhất.'
            : '- Chủ đề hoặc ghi chú nêu nhiều việc thì chia ra các video, mỗi video nói kỹ phần của mình; gộp cả loạt lại thì không sót việc nào.',
          '- Câu mở đầu mỗi video một kiểu (câu hỏi, lời cảnh báo, một cảnh đời thường, một sự thật, một lời khuyên thẳng), không hai video nào mở bằng cùng mấy chữ đầu.',
          '- Nhãn, tít, tít trong hộp, lời từng ý, lời kết đều khác nhau. Cùng một thông tin cần nhắc lại thì nói bằng câu khác.',
          '- Mỗi video đứng một mình: không nhắc «video trước», «phần 2». Tránh dùng chung hookClip và cảnh giữa các video khi còn clip khác hợp.',
          '',
        ]
      : []),
    set ? 'Yêu cầu cho từng kịch bản:' : 'Yêu cầu:',
    own ? '' : `- Mở đầu → 3 đến 5 ý → lời kết. Tổng lời đọc (cả mở đầu và lời kết) khoảng ${words} chữ, đừng quá ${Math.round(words * 1.1)} chữ (đọc ~${Math.round(p.durationSec)} giây).`,
    ...RULES[kind],
    '- Lời phải khớp hình: ưu tiên những ý có clip quay đúng việc đó. Con số đọc phải trùng con số thấy trên hình.',
    '- Ý nào không có clip quay đúng việc thì để clips rỗng và ghi nearClips: clip gần nhất cùng câu chuyện, không trái với lời.',
    '- KHÔNG bịa số liệu, công dụng, nghiên cứu. Thiếu thì nói chung và ghi vào missingInfo.',
    ...(p.notes && !own && !set ? ['- Ghi chú của người dựng dặn nói những gì thì lời phải nói đủ (VD dặn «ưu và nhược điểm» thì có cả hai).'] : []),
    '- Nhãn và tít trong hộp (kicker, headline): ngắn, bắt mắt, nhưng chỉ nói điều lời đọc có nói; không thêm số, không hù doạ quá sự thật.',
    '- Lời đọc thuần: không emoji, không gạch đầu dòng, không ngoặc kép. Nối mạch tự nhiên giữa các ý.',
  ]
    .filter((x, i, a) => x || a[i - 1])
    .join('\n')
}

const STOP = new Set('cho cua khi thi la va voi khong nen dung nhung cac mot hai ba bon nam ban minh nay do de tu den ra vao len xuong hay con rat qua can phai duoc trong ngoai truoc sau video clip mov mp4 img dsc anh canh'.split(' '))
const tokens = (s: string): Set<string> => new Set(foldText(s).split(' ').filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)))

/** (0.11.1) số từ chung giữa lời đọc và điều app hiểu về clip (chủ thể, tên, việc trong clip): càng cao càng hợp (hàm thuần) */
export function relevance(text: string, c: ClipInfo): number {
  const want = tokens(text)
  return [...tokens(`${c.subject ?? ''} ${c.name} ${c.highlights.map((h) => h.what).join(' ')}`)].filter((w) => want.has(w)).length
}

/**
 * Ghép clip theo từ trùng giữa ý và tên / chủ thể clip (không có Claude) — mỗi clip vào ý hợp nhất; ý không trùng từ nào thì lấy
 * clip chưa dùng theo thứ tự quay. Hết clip → rỗng (hàm thuần).
 */
export function matchClips(points: Point[], clips: ClipInfo[]): string[][] {
  const pool = clips.filter((c) => !c.unusable).sort((a, b) => a.order - b.order)
  const bag = new Map(pool.map((c) => [c.id, tokens(`${c.subject ?? ''} ${c.name} ${c.highlights.map((h) => h.what).join(' ')}`)]))
  const want = points.map((p) => tokens(`${p.title} ${p.say}`))
  // chữ có ở nhiều ý (tên món, tên máy…) nói lên ít hơn chữ chỉ có ở một ý
  const weight = (w: string): number => 1 / want.filter((x) => x.has(w)).length
  const pairs = want
    .flatMap((x, i) => pool.map((c) => ({ i, c, n: [...bag.get(c.id)!].filter((w) => x.has(w)).reduce((a, w) => a + weight(w), 0) })))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.i - b.i || a.c.order - b.c.order)
  const taken = new Set<string>()
  const out: string[][] = points.map(() => [])
  for (const { i, c } of pairs) {
    if (taken.has(c.id) || out[i].length >= 3) continue
    taken.add(c.id)
    out[i].push(c.id)
  }
  for (const ids of out) {
    if (ids.length) continue
    const c = pool.find((x) => !taken.has(x.id))
    if (!c) break
    taken.add(c.id)
    ids.push(c.id)
  }
  return out
}

const clean = (s: string): string => s.replace(/\p{Extended_Pictographic}/gu, '').replace(/["“”«»]/g, '').replace(/\s+/g, ' ').trim()
const sentence = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`)

/** lời thân = các ý + lời kết nối thành một mạch đọc (hàm thuần) */
export const pointsNarration = (s: Pick<PointsScript, 'points' | 'ending'>): string => [...s.points.map((p) => sentence(p.say)), ...(s.ending ? [sentence(s.ending)] : [])].join(' ')

export interface WriteOptions {
  claude: BrainClaude | null
  cache?: BrainCache
  signal?: AbortSignal
  guide?: string[]
}

interface Coded {
  coded: { code: string; clip: ClipInfo }[]
  idOf: Map<string, string>
  usable: ClipInfo[]
}
const codesOf = (clips: ClipInfo[]): Coded => {
  const usable = clips.filter((c) => !c.unusable)
  const coded = usable.slice(0, 60).map((clip, i) => ({ code: `c${i + 1}`, clip }))
  return { coded, idOf: new Map(coded.map((x) => [x.code, x.clip.id])), usable }
}

/** hỏi Claude một lượt, nhớ câu trả lời theo nội dung hỏi */
async function ask<T>(name: string, schema: z.ZodType<T>, prompt: string, maxTokens: number, o: WriteOptions & { claude: BrainClaude }): Promise<T> {
  const key = `${name}:${createHash('sha1').update(`${o.claude.model}|${prompt}`).digest('hex').slice(0, 24)}`
  const had = await o.cache?.get<T>(key)
  if (had) return had
  const msg = await claudeClient(o.claude.apiKey).messages.parse(
    { model: o.claude.model, max_tokens: maxTokens, thinking: { type: 'adaptive' }, output_config: { effort: 'low', format: zodOutputFormat(schema) }, messages: [{ role: 'user', content: prompt }] },
    { signal: o.signal },
  )
  o.claude.meter.add(msg.model, msg.usage)
  if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối viết kịch bản cho chủ đề này.')
  if (!msg.parsed_output) throw new Error('Claude trả về không đúng định dạng — thử lại.')
  await o.cache?.set(key, msg.parsed_output)
  return msg.parsed_output
}

const lacking = (xs: string[]): string[] => (xs.length ? [`Kịch bản còn thiếu thông tin nên nói chung chung: ${xs.slice(0, 5).join('; ').slice(0, 300)}.`] : [])

const riskyIn = (kind: PointKind, s: PointsScript): string[] => {
  const bad = kind === 'beauty' ? riskyClaims([s.hook, s.hookTitle, s.kicker ?? '', s.headline ?? '', ...s.points.flatMap((x) => [x.title, x.say]), s.ending].join('\n')) : []
  return bad.length ? [`Lời có chữ dễ bị coi là quảng cáo quá mức: ${bad.map((x) => `«${x}»`).join(', ')} — nên đổi trước khi đăng.`] : []
}

/** câu trả lời của Claude → kịch bản: phần người dùng tự ghi giữ nguyên chữ, mã clip đổi về clip thật, soi số bịa (hàm thuần) */
function scriptOf(kind: PointKind, p: PointsParams, reply: Reply, { idOf, usable }: Coded, known: string[] = []): { script: PointsScript; lacks: string[] } {
  const own = p.points.length > 0
  const warnings: string[] = []
  const ids = (codes: string[] | undefined): string[] => [...new Set((codes ?? []).map((c) => idOf.get(c.trim())).filter((x): x is string => !!x))].slice(0, 4)
  const extra = (i: number): Pick<ScriptPoint, 'clipIds' | 'nearIds' | 'scene' | 'sceneEn'> => {
    const x = reply.points[i]
    const clipIds = ids(x?.clips)
    // kịch bản nhớ từ bản cũ chưa có mục nearClips
    const near = clipIds.length ? [] : ids(x?.nearClips)
    return { clipIds, ...(near.length ? { nearIds: near } : {}), ...(x?.scene ? { scene: clean(x.scene) } : {}), ...(x?.sceneEn ? { sceneEn: clean(x.sceneEn) } : {}) }
  }
  const points: ScriptPoint[] = own
    ? p.points.map((x, i) => {
        const named = x.auto ? shortTitle(clean(reply.points[i]?.title ?? ''), 60) : ''
        return { ...x, ...(named ? { title: named } : {}), ...extra(i) }
      })
    : reply.points
        .slice(0, 6)
        .map((x, i) => ({ label: clean(x.label).slice(0, 24), title: shortTitle(clean(x.title), 60), say: clean(x.say).slice(0, 700), ...extra(i) }))
        .filter((x) => x.title && x.say.length >= 2)
  if (!points.length) throw new Error('Claude không viết được ý nào — thử ghi chủ đề cụ thể hơn hoặc tự ghi các ý.')
  const hook = p.hook || clean(reply.hook)
  if (hook.length < 2) throw new Error('Claude không viết được lời mở đầu — thử ghi chủ đề cụ thể hơn.')
  const script: PointsScript = {
    hook,
    hookTitle: p.hookTitle || shortTitle(clean(reply.hookTitle) || hook),
    // kịch bản lưu từ bản cũ chưa có hai mục này
    ...(clean(reply.kicker ?? '') ? { kicker: clean(reply.kicker).slice(0, 18) } : {}),
    ...(!p.hookTitle && clean(reply.headline ?? '') ? { headline: shortTitle(clean(reply.headline), 60) } : {}),
    ...(reply.hookClip && idOf.has(reply.hookClip.trim()) ? { hookClip: idOf.get(reply.hookClip.trim()) } : {}),
    ...(ids(reply.hookClips).length ? { hookClips: ids(reply.hookClips) } : {}),
    ...(ids(reply.endingClips).length ? { endingClips: ids(reply.endingClips) } : {}),
    points,
    ending: p.ending || (own ? '' : clean(reply.ending)),
    by: 'claude',
    warnings,
  }
  // chỉ soát số của phần Claude viết — lời người dùng tự ghi là của họ
  const written = [p.hook ? '' : script.hook, p.hookTitle ? '' : script.hookTitle, script.headline ?? '', ...(own ? [] : points.flatMap((x) => [x.title, x.say])), p.ending ? '' : script.ending].join('\n')
  const stray = strayNumbers(written, [p.topic, ...(p.topics ?? []), p.hook, p.hookTitle, p.facts, p.notes ?? '', p.ending, ...p.points.map((x) => `${x.title} ${x.say}`), ...known, ...usable.flatMap((c) => c.onScreenText ?? [])])
  if (stray.length) warnings.push(`Lời Claude viết có số không thấy trong thông tin bạn đưa: ${stray.join(', ')} — kiểm tra lại trước khi đăng.`)
  warnings.push(...riskyIn(kind, script))
  return { script, lacks: own ? [] : reply.missingInfo.map((x) => x.trim()).filter(Boolean) }
}

export async function writePoints(kind: PointKind, p: PointsParams, clips: ClipInfo[], topic: string, o: WriteOptions): Promise<PointsScript> {
  const c = codesOf(clips)
  if (!o.claude) {
    if (!p.points.length || !p.hook) throw new Error('Để AI viết kịch bản cần kết nối Claude (Cài đặt → Kết nối Claude) — hoặc tự ghi lời mở đầu và ít nhất một ý.')
    const m = matchClips(p.points, c.usable)
    const out: PointsScript = { hook: p.hook, hookTitle: p.hookTitle || shortTitle(p.hook), points: p.points.map((x, i) => ({ ...x, clipIds: m[i] })), ending: p.ending, by: 'user', warnings: [] }
    if (c.usable.length) out.warnings.push('Chưa kết nối Claude → cảnh cho từng ý được ghép theo tên file; nên xem lại trên timeline.')
    out.warnings.push(...riskyIn(kind, out))
    return out
  }
  const { script, lacks } = scriptOf(kind, p, await ask('points', ReplySchema, pointsPrompt(kind, p, c.coded, topic, o.guide), 6000, { ...o, claude: o.claude }), c)
  return { ...script, warnings: [...script.warnings, ...lacking(lacks)] }
}

export interface ScriptSet {
  /** kịch bản theo thứ tự video; ít hơn số video = các video sau đọc lại vòng tròn */
  scripts: PointsScript[]
  warnings: string[]
}

const noted = (scripts: PointsScript[], more: string[] = []): ScriptSet => ({ scripts, warnings: [...noteByVideo(scripts.map((s) => s.warnings)), ...more] })

const spokenOf = (s: PointsScript): Spoken => ({ hook: s.hook, title: s.headline || s.hookTitle, text: `${s.hook} ${pointsNarration(s)}` })

/**
 * (0.14) KỊCH BẢN CHO CẢ LƯỢT: người dùng tự viết sẵn nhiều bài thì mỗi video đọc một bài; để Claude viết thì mỗi video một kịch bản
 * khác hẳn. Có phần người dùng tự ghi (câu mở đầu, các ý…) thì video 1 giữ nguyên chữ, các video sau viết khác đi. Tự viết một bài mà
 * không cho đổi lời (`vary` tắt) thì cả lượt đọc chung bài đó. (0.15) Video thứ k có `topics[k]` thì viết đúng chủ đề đó.
 */
export async function writeScripts(kind: PointKind, p: PointsParams, count: number, clips: ClipInfo[], topic: string, o: WriteOptions): Promise<ScriptSet> {
  if (p.scripts?.length) {
    const takes = p.scripts.slice(0, Math.max(1, count))
    const out: PointsScript[] = []
    // ba bài một lúc
    for (let i = 0; i < takes.length; i += 3) out.push(...(await Promise.all(takes.slice(i, i + 3).map((t) => writePoints(kind, { ...p, ...t, scripts: undefined }, clips, topic, o)))))
    return noted(out)
  }
  const about = (i: number): { about?: string } => (p.topics?.[i] ? { about: p.topics[i] } : {})
  const vary = count > 1 && (p.vary ?? (!p.points.length || hasTopics(p)))
  if (!vary || !o.claude) {
    // cả lượt đọc chung một bài thì chủ đề riêng của từng video không dùng được
    const one = count > 1 ? await writePoints(kind, { ...p, topics: undefined }, clips, topic, o) : { ...about(0), ...(await writePoints(kind, p, clips, topic, o)) }
    return noted([one], vary ? [`Chưa kết nối Claude nên ${count} video đọc chung một bài. Kết nối Claude để mỗi video một lời khác nhau.`] : [])
  }
  const claude = o.claude
  const c = codesOf(clips)
  const typed = Boolean(p.hook || p.hookTitle || p.points.length || p.ending)
  const first: PointsScript[] = typed ? [{ ...(p.points.length ? {} : about(0)), ...(await writePoints(kind, p, clips, topic, o)) }] : []
  const known = first.flatMap((s) => [s.hook, pointsNarration(s)])
  const free: PointsParams = typed ? { ...p, hook: '', hookTitle: '', points: [], ending: '' } : p
  // bài dài thì mỗi lượt viết ít hơn, để Claude không phải trả lời quá dài
  const most = p.durationSec > 60 ? 3 : 5
  const lacks: string[] = []
  const write = async (at: number[], done: PointsScript[], again: boolean): Promise<(PointsScript | undefined)[]> => {
    const r = await ask('pointset', SetSchema, pointsPrompt(kind, free, c.coded, topic, o.guide, { at, done, again }), 4000 + 3200 * at.length, { ...o, claude })
    return r.scripts.slice(0, at.length).map((x, k) => {
      let got: ReturnType<typeof scriptOf>
      try {
        got = scriptOf(kind, free, x, c, known)
      } catch {
        // bài hỏng (không có ý nào…) → để trống chỗ của video đó, lượt sau viết bù
        return undefined
      }
      const angle = shortTitle(clean(x.angle ?? ''), 70)
      lacks.push(...got.lacks)
      return { ...about(at[k]), ...(angle ? { angle } : {}), ...got.script }
    })
  }
  const { list, same } = await writeApart(first, count, most, write, spokenOf)
  if (!list.length) throw new Error('Claude không viết được kịch bản nào — thử ghi chủ đề cụ thể hơn.')
  return noted(list, [
    ...(same.length ? [`Lời video ${same.map((i) => i + 1).join(', ')} còn khá giống video khác. Ghi thêm thông tin hoặc yêu cầu để Claude có nhiều chuyện để kể hơn.`] : []),
    ...(list.length < count ? [`Claude chỉ viết được ${list.length} kịch bản cho ${count} video, các video sau đọc lại từ đầu.`] : []),
    ...lacking([...new Set(lacks)]),
  ])
}
