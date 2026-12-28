/**
 * (0.17) CHỮ TRÊN HÌNH CHO VIDEO CHỈ CÓ NHẠC: không ai đọc, người xem nhìn hình là chính và chỉ liếc chữ. Nên mỗi câu ngắn, nói một
 * chuyện, câu sau nối câu trước như đang kể. Claude trả lời theo khuôn riêng ở đây rồi đổi về khuôn chung (`Reply`) để phần ghép clip, soi
 * số bịa, tránh trùng giữa các video dùng lại của `script.ts`.
 */
import { z } from 'zod'
import type { PointKind, PointsParams } from '@shared/templates/job'
import { topicBrief } from '@shared/templates/takes'
import { LINE_MAX, linesIn, splitLine, wordsFor } from '@shared/templates/text-form'
import type { ClipInfo } from '../grid'
import { clipLines, RULES, storyOf, type Reply, type SetAsk } from './script'

export const LinesSchema = z.object({
  hook: z.string().describe('câu mở đầu hiện trên hình, 5–9 chữ, khiến người đang lướt dừng lại'),
  kicker: z.string().describe('nhãn 1–3 chữ IN HOA hợp với câu mở đầu, VD «MẸO HAY», «THỬ LIỀN», «SỰ THẬT»; tối đa 16 ký tự'),
  hookClip: z.string().nullable().describe('mã clip hợp nhất để mở đầu, VD c3; null nếu không có'),
  lines: z.array(
    z.object({
      text: z.string().describe('một câu hiện trên hình: 4–8 chữ, tối đa 50 ký tự, một chuyện'),
      label: z.string().describe('chỉ ghi khi câu này là một bước trong quy trình, VD «Bước 1»; còn lại để rỗng'),
      clips: z.array(z.string()).describe('mã các clip quay ĐÚNG việc trong câu này (tối đa 4); không có thì để rỗng, đừng gán đại'),
      nearClips: z.array(z.string()).describe('chỉ ghi khi clips rỗng: mã 2–4 clip gần nhất cùng câu chuyện, không trái với chữ; không có thì để rỗng'),
      scene: z.string().describe('mô tả ngắn cảnh minh hoạ câu này (tiếng Việt)'),
      sceneEn: z.string().describe('mô tả cảnh tiếng Anh cho AI tạo hình: chủ thể, hành động, bối cảnh, ánh sáng; không chữ, không logo, không mặt người cận'),
    }),
  ),
  ending: z.string().describe('câu kết hiện trên hình, 4–8 chữ'),
  hookClips: z.array(z.string()).describe('mã 2–4 clip hợp với CÂU MỞ ĐẦU; không có thì để rỗng'),
  endingClips: z.array(z.string()).describe('mã 2–4 clip hợp với CÂU KẾT (ưu tiên clip chưa dùng); không có thì để rỗng'),
  missingInfo: z.array(z.string()).describe('thông tin còn thiếu khiến chữ phải nói chung chung (rỗng nếu đủ)'),
})
type Lines = z.infer<typeof LinesSchema>
export const LineSetSchema = z.object({
  scripts: z.array(LinesSchema.extend({ angle: z.string().describe('góc kể riêng của video này, tối đa 60 ký tự, VD «Một buổi sáng vội vàng»') })).describe('mỗi video một bài, theo thứ tự'),
})

/** câu trả lời → khuôn chung; câu nào Claude lỡ viết dài quá thì tách đôi, hai nửa cùng cảnh (hàm thuần) */
export const asReply = ({ lines, ...rest }: Lines & { angle?: string }): Reply & { angle?: string } => {
  return {
    ...rest,
    hookTitle: rest.hook,
    headline: rest.hook,
    points: lines.flatMap(({ text, label, ...shot }) => splitLine(text, LINE_MAX).map((title, i) => ({ ...shot, label: i ? '' : label, title, say: title }))),
  }
}

export function linesPrompt(kind: PointKind, p: PointsParams, clips: { code: string; clip: ClipInfo }[], topic: string, guide: string[] = [], set?: SetAsk): string {
  const own = p.points.length > 0
  const topics = set ? topicBrief(p.topics, set.at) : []
  const alone = set ? '' : (p.topics?.[0] ?? '')
  return [
    `Bạn viết CHỮ TRÊN HÌNH cho video ngắn tiếng Việt kiểu ${kind === 'beauty' ? 'BEAUTY (chăm sóc tóc, da, làm đẹp)' : 'CHIA SẺ KIẾN THỨC'}. Video chỉ có nhạc và chữ, không có giọng đọc: người xem nhìn hình là chính, chữ phải liếc một cái là hiểu.`,
    `CHỦ ĐỀ: ${p.topic}`,
    alone && !own ? `CHỦ ĐỀ RIÊNG CỦA VIDEO NÀY (cả bài viết đúng phần này của chủ đề trên): ${alone}` : '',
    topic ? `Footage quay: ${topic}` : '',
    `THÔNG TIN THẬT (nguồn duy nhất cho số liệu, công dụng):\n${p.facts || '(người dùng không đưa)'}`,
    `GHI CHÚ CỦA NGƯỜI DỰNG: ${p.notes || '(không có)'}`,
    guide.length ? `CÁCH KỂ CỦA VIDEO MẪU (học nhịp kể, cách mở đầu, giọng văn, câu dài ngắn; không chép nội dung; ghi chú của người dựng được ưu tiên hơn):\n${guide.map((x) => `- ${x}`).join('\n')}` : '',
    '',
    'Clip có sẵn:',
    clipLines(clips) || '(không có clip nào)',
    '',
    p.hook ? `CÂU MỞ ĐẦU người dùng đã ghi (giữ nguyên): ${p.hook}` : '',
    own ? `CÁC CÂU người dùng đã ghi — trả về ĐÚNG ${p.points.length} câu, đúng thứ tự, chép nguyên chữ; việc của bạn là ghép clip:\n${p.points.map((x, i) => `${i + 1}. ${x.label ? `[${x.label}] ` : ''}${x.title}`).join('\n')}` : '',
    p.ending ? `CÂU KẾT người dùng đã ghi (giữ nguyên): ${p.ending}` : '',
    set?.done.length ? `CHỮ CỦA CÁC VIDEO ĐÃ CÓ (không chép lại câu nào, không dùng lại góc kể hay câu mở đầu):\n${set.done.map((s, i) => `- Video ${i + 1}${s.angle || s.about ? ` (${[s.about, s.angle].filter(Boolean).join(' · ')})` : ''}: ${storyOf(s)}`).join('\n')}` : '',
    '',
    ...(set
      ? [
          `VIẾT ${set.at.length} BÀI cho ${set.at.length} video đăng trên cùng một kênh. Người xem lướt gặp cả loạt phải thấy đây là những video khác hẳn nhau.${set.again ? ' Lần viết trước có bài gần như chép lại bài khác, lần này phải khác rõ.' : ''}`,
          ...topics,
          `- Mỗi video một GÓC KỂ riêng (angle), vẫn đúng ${topics.length ? 'chủ đề riêng của video đó' : 'chủ đề'} và ghi chú. VD: một buổi sáng vội · làm theo từng bước · điều ít ai để ý · trước giờ vẫn làm sai · một ngày của mình · quà cho người thân.`,
          topics.length ? '- Ghi chú nêu nhiều việc thì đưa mỗi việc vào video có chủ đề riêng hợp nhất.' : '- Chủ đề hoặc ghi chú nêu nhiều việc thì chia ra các video, mỗi video nói kỹ phần của mình.',
          '- Câu mở đầu mỗi video một kiểu, không hai video nào mở bằng cùng mấy chữ đầu. Tránh dùng chung hookClip và cảnh khi còn clip khác hợp.',
          '- Mỗi video đứng một mình: không nhắc «video trước», «phần 2».',
          '',
        ]
      : []),
    set ? 'Yêu cầu cho từng bài:' : 'Yêu cầu:',
    own
      ? ''
      : `- ĐỘ DÀI: người dùng đặt ${Math.round(p.durationSec)} giây, mà người xem chỉ đọc kịp chừng 3 chữ mỗi giây. Nên cả bài chừng ${wordsFor(p.durationSec)} chữ: câu mở đầu, ĐÚNG ${linesIn(p.durationSec)} câu ở giữa, rồi câu kết, mỗi câu khoảng 7 chữ. Viết dư là video dài quá số giây đã đặt.`,
    own ? '' : '- Cả bài là một mạch: câu sau nối câu trước như đang kể cho bạn nghe. Không viết thành danh sách rời, không câu nào chỉ có tên món hay tính từ suông.',
    ...RULES[kind],
    '- Chữ phải đúng với cảnh đang chiếu: ưu tiên nói những việc có clip quay. Con số phải trùng con số thấy trên hình.',
    '- Câu nào không có clip quay đúng việc thì để clips rỗng và ghi nearClips.',
    '- KHÔNG bịa số liệu, công dụng, nghiên cứu. Thiếu thì nói chung và ghi vào missingInfo.',
    '- Viết như người thật nhắn tin: không IN HOA cả câu, không emoji, không ngoặc kép, không gạch đầu dòng, không cần dấu chấm cuối câu.',
  ]
    .filter((x, i, a) => x || a[i - 1])
    .join('\n')
}

// ───────── bài dài quá số giây đã đặt ─────────

export const CutSchema = z.object({
  scripts: z
    .array(
      z.object({
        hook: z.string().describe('câu mở đầu, gọn lại còn 5–9 chữ nếu đang dài'),
        lines: z.array(z.object({ from: z.number().describe('câu này lấy ý từ câu gốc số mấy, đếm từ 1'), text: z.string().describe('câu đã gọn, 4–8 chữ') })),
        ending: z.string().describe('câu kết, gọn lại còn 4–8 chữ nếu đang dài'),
      }),
    )
    .describe('đủ các bài, đúng thứ tự ở trên'),
})
type Cut = z.infer<typeof CutSchema>['scripts'][number]

const wordCount = (r: Pick<Reply, 'hook' | 'points' | 'ending'>): number => [r.hook, ...r.points.map((x) => x.title), r.ending].join(' ').split(/\s+/).filter(Boolean).length

/** (0.17.1) lời dặn viết gọn lại các bài chữ dài quá số giây đã đặt */
export const cutPrompt = (p: PointsParams, list: Reply[]): string =>
  [
    `Đây là chữ hiện trên hình của ${list.length > 1 ? `${list.length} video ngắn` : 'một video ngắn'} chỉ có nhạc và chữ. Người dùng đặt ${Math.round(p.durationSec)} giây mà bài dài quá, người xem đọc không kịp. Viết gọn lại cho vừa.`,
    `CHỦ ĐỀ: ${p.topic}`,
    `GHI CHÚ CỦA NGƯỜI DỰNG: ${p.notes || '(không có)'}`,
    ...list.flatMap((r, i) => [
      '',
      `BÀI ${i + 1}: đang ${r.points.length} câu ở giữa, cả bài ${wordCount(r)} chữ. Cần ĐÚNG ${linesIn(p.durationSec)} câu ở giữa, cả bài chừng ${wordsFor(p.durationSec)} chữ.`,
      `Mở đầu${p.hook ? ' (giữ nguyên)' : ''}: ${r.hook}`,
      ...r.points.map((x, k) => `${k + 1}. ${x.title}`),
      `Kết${p.ending ? ' (giữ nguyên)' : ''}: ${r.ending}`,
    ]),
    '',
    'Yêu cầu:',
    '- Bỏ câu ít quan trọng nhất hoặc gộp hai câu thành một. Giữ đúng thứ tự, ghi rõ câu mới lấy ý từ câu gốc số mấy.',
    '- Đọc liền vẫn là một mạch, đủ nghĩa, không cụt. Phần ghi chú nhấn mạnh thì phải còn.',
    '- Không thêm chuyện mới, không thêm con số, không IN HOA cả câu, không cần dấu chấm cuối câu.',
  ].join('\n')

/** bài đã gọn → khuôn chung: câu nào giữ cảnh của câu gốc nó lấy ý; câu gốc không có thật thì bỏ. null = trả lời không dùng được (hàm thuần) */
export function applyCut(p: Pick<PointsParams, 'hook' | 'ending'>, r: Reply, cut: Cut | undefined): Reply | null {
  const points = (cut?.lines ?? []).flatMap(({ from, text }) => {
    const src = r.points[Math.round(from) - 1]
    const title = text.replace(/\s+/g, ' ').trim()
    return src && title.length > 1 && title.length <= LINE_MAX ? [{ ...src, title, say: title }] : []
  })
  if (!cut || points.length < 2) return null
  const [hook, ending] = [p.hook ? '' : cut.hook.trim(), p.ending ? '' : cut.ending.trim()]
  return { ...r, points, ...(hook ? { hook, hookTitle: hook, headline: hook } : {}), ...(ending ? { ending } : {}) }
}
