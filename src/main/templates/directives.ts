/**
 * ĐẠO DIỄN THEO GHI CHÚ (Mẫu nhanh 0.9) — một lượt Claude (model chính, cache theo nội dung) đọc:
 *  hook + tít + ghi chú khi dựng + dạng thân + danh sách clip (chủ thể, khoảnh khắc đẹp) → trả lệnh CÓ CẤU TRÚC:
 *   - pace: nhịp cắt nhanh / vừa / chậm (đổi độ dài shot trung bình);
 *   - fx: hiệu ứng nhiều / vừa / ít (whoosh mỗi điểm cắt, loé sáng, rung… hoặc bớt);
 *   - hook: clip + giây khớp đúng lời hook (khi để «AI chọn» cảnh mở đầu);
 *   - missing: chỗ thiếu cảnh cần chèn → tạo bằng Seedance / ảnh AI (mô tả tiếng Việt + tiếng Anh, vị trí, số giây);
 *   - sfx (0.9.4): chữ trong lời hook / lời thân nên có tiếng hợp nghĩa (nhắc giá → ka-ching, nổ → boom…);
 *   - todo: phần ghi chú app chưa tự làm được → báo người dùng.
 * Không có Claude → luật đơn giản theo từ khoá của ghi chú (nhanh / chậm / bắt mắt / thiếu cảnh…).
 */
import { createHash } from 'node:crypto'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { foldText } from '@shared/music-mood'
import { notesAskForScenes, sceneAskSentences } from '@shared/templates/notes'
import { CUE_SFX, type SfxRule } from '@shared/templates/sfx-cues'
import { claudeClient } from '../brain/claude/client'
import type { BrainCache, BrainClaude } from './editor'
import type { ClipInfo } from './grid'

export type Pace = 'fast' | 'normal' | 'slow'
export type FxLevel = 'more' | 'normal' | 'less'

export interface MissingShotPlan {
  section: 'hook' | 'body' | 'cta'
  /** vị trí trong phần (0 = đầu, 1 = cuối) */
  at: number
  sec: number
  prompt: string
  promptEn?: string
}

export interface Directives {
  pace: Pace
  fx: FxLevel
  hook?: { clipId: string; from: number; why: string }
  missing: MissingShotPlan[]
  /** (0.9.4) chữ trong lời nên có tiếng hợp nghĩa (Claude chọn) */
  sfx: SfxRule[]
  todo: string[]
  by: 'claude' | 'rules' | 'none'
}

export interface DirectInput {
  hook: string
  headline?: string
  notes?: string
  bodyForm: 'music' | 'voice' | 'speech'
  bodyText?: string
  totalSec: number
  /** cần chọn cảnh mở đầu */
  wantHook: boolean
  /** (0.9.6) cảnh mở đầu các video khác cùng lượt đã dùng — chọn khoảnh khắc khác */
  avoidHooks?: { clipId: string; from: number }[]
  clips: ClipInfo[]
  topic?: string
  /** trần số cảnh AI được tạo */
  maxMissing: number
  /** (0.14) số video có lời khác nhau trong `bodyText`, mỗi video một dòng «[Video n]» */
  parts?: number
  /** (0.14) lời do Claude viết theo ghi chú rồi → phần ghi chú về nội dung lời không phải việc còn sót */
  scripted?: boolean
}

/** số ký tự lời thân đưa cho Claude */
const bodyMax = (inp: DirectInput): number => 1500 * (inp.parts ?? 1)
/** số chỗ có tiếng hiệu ứng mỗi video */
const sfxMax = (inp: DirectInput): number => Math.max(2, Math.min(10, Math.round(inp.totalSec / 4)))

/** hệ số độ dài shot theo nhịp */
export const PACE_SCALE: Record<Pace, number> = { fast: 0.68, normal: 1, slow: 1.35 }

const NONE: Directives = { pace: 'normal', fx: 'normal', missing: [], sfx: [], todo: [], by: 'none' }

/** luật theo từ khoá khi không có Claude (hàm thuần) */
export function rulesDirectives(notes: string | undefined, maxMissing: number): Directives {
  const n = foldText(notes ?? '')
  if (!n.trim()) return { ...NONE }
  const pace: Pace = /\b(nhanh|don dap|gap|cuon|fast|nhip manh)\b/.test(n) ? 'fast' : /\b(cham|tu tu|thong tha|nhe nhang|slow)\b/.test(n) ? 'slow' : 'normal'
  const fx: FxLevel = /(bat mat|kich tinh|manh|nhieu hieu ung|giat|soc|hut mat)/.test(n) ? 'more' : /(it hieu ung|toi gian|don gian|nhe nhang|sach)/.test(n) ? 'less' : 'normal'
  // câu YÊU CẦU chèn / tạo cảnh → một cảnh AI mô tả bằng chính câu đó (tiếng Việt)
  const missing: MissingShotPlan[] = sceneAskSentences(notes)
    .slice(0, Math.max(0, maxMissing))
    .map((s, i, arr) => ({ section: 'body' as const, at: (i + 1) / (arr.length + 1), sec: 4, prompt: s.slice(0, 300) }))
  const todo = missing.length ? ['Chưa kết nối Claude → cảnh chèn được tạo theo nguyên câu ghi chú (kết nối Claude để AI hiểu đúng chỗ thiếu và mô tả cảnh rõ hơn).'] : []
  return { pace, fx, missing, sfx: [], todo, by: 'rules' }
}

const ReplySchema = z.object({
  pace: z.enum(['fast', 'normal', 'slow']).describe('nhịp cắt theo ghi chú; không nhắc thì normal'),
  fx: z.enum(['more', 'normal', 'less']).describe('mức hiệu ứng chuyển cảnh / SFX / loé sáng theo ghi chú; không nhắc thì normal'),
  hook: z
    .object({ clip: z.string().describe('mã clip, VD c3'), from: z.number().describe('giây bắt đầu khoảnh khắc trong clip'), why: z.string() })
    .nullable()
    .describe('cảnh mở đầu khớp nhất với lời hook (null nếu không được yêu cầu)'),
  missing: z
    .array(
      z.object({
        section: z.enum(['hook', 'body', 'cta']),
        at: z.number().describe('vị trí trong phần, 0 = đầu, 1 = cuối'),
        sec: z.number().describe('số giây cảnh cần (3–8)'),
        prompt: z.string().describe('mô tả cảnh tiếng Việt'),
        promptEn: z.string().describe('mô tả cảnh tiếng Anh cho AI tạo video: chủ thể, hành động, bối cảnh, góc máy, ánh sáng; không chữ, không logo, không người nói vào máy'),
      }),
    )
    .describe('chỗ ghi chú nói thiếu cảnh / cần chèn cảnh mà clip có sẵn không có — để AI tạo'),
  sfx: z
    .array(
      z.object({
        words: z.string().describe('1–3 chữ trích NGUYÊN VĂN từ lời hook / lời thân, đúng chỗ tiếng vang lên'),
        sound: z.enum(CUE_SFX),
        why: z.string(),
      }),
    )
    .describe('tiếng hiệu ứng hợp NGHĨA lời đọc — đặt đúng chữ'),
  todo: z.array(z.string()).describe('việc ghi chú yêu cầu mà người dựng còn phải tự tay làm; thường là rỗng'),
})
type Reply = z.infer<typeof ReplySchema>

/**
 * (0.9.4) ghi chú thêm cho từng clip (hàm thuần): chữ Mắt Thần đọc được trên hình, hình hơi tối / nhoè, và điều đã học
 * từ những lần người dùng sửa video Mẫu nhanh trước (hay bỏ / hay chèn / thích làm mở đầu).
 */
export function clipNotes(c: Pick<ClipInfo, 'onScreenText' | 'quality' | 'pref' | 'hookPref'>): string {
  const parts: string[] = []
  if (c.onScreenText?.length) parts.push(`chữ trên hình: ${c.onScreenText.slice(0, 3).join(' / ').slice(0, 80)}`)
  if ((c.quality ?? 1) < 0.75) parts.push('hình hơi tối / nhoè')
  if ((c.pref ?? 0) >= 1) parts.push('người dùng hay giữ / chèn clip này')
  else if ((c.pref ?? 0) <= -1) parts.push('người dùng hay BỎ clip này')
  if ((c.hookPref ?? 0) >= 1) parts.push('người dùng thích làm cảnh mở đầu')
  else if ((c.hookPref ?? 0) <= -1) parts.push('người dùng hay ĐỔI khi clip này làm mở đầu')
  return parts.join('; ')
}

export function directPrompt(inp: DirectInput): string {
  const clips = inp.clips
    .filter((c) => !c.unusable)
    .slice(0, 40)
    .map((c) => {
      const hs = [...c.highlights]
        .sort((a, b) => b.importance - a.importance)
        .slice(0, 3)
        .map((h) => `${h.from.toFixed(1)}–${h.to.toFixed(1)}s ${h.kind}: ${h.what}`)
        .join('; ')
      const extra = clipNotes(c)
      return `${c.id} «${c.name}» ${c.kind === 'image' ? 'ảnh' : `${c.durationSec.toFixed(1)}s`}${c.people ? ', có người' : ''}${c.subject ? ` — ${c.subject}` : ''}${hs ? ` | ${hs}` : ''}${extra ? ` [${extra}]` : ''}`
    })
    .join('\n')
  return [
    'Bạn là đạo diễn dựng video ngắn tiếng Việt (TikTok / Reels / Shorts, kiểu kênh tin nóng / hóng biến).',
    'App tự dựng theo mẫu «Thời sự»: HOOK (voice AI đọc lời mở đầu + box tít) → THÂN → CTA. Bạn trả lệnh có cấu trúc để app làm theo.',
    inp.topic ? `Chủ đề source: ${inp.topic}` : '',
    `Lời hook: ${inp.hook}`,
    inp.headline ? `Tít: ${inp.headline}` : '',
    `Thân: ${inp.bodyForm === 'music' ? (inp.bodyText ? `chỉ nhạc, không ai đọc; chữ lần lượt hiện trên hình: ${inp.bodyText.slice(0, bodyMax(inp))}` : 'chỉ nhạc + B-roll') : inp.bodyForm === 'voice' ? `voice AI đọc: ${inp.bodyText?.slice(0, bodyMax(inp))}` : `lời nói thật trong clip: ${inp.bodyText?.slice(0, bodyMax(inp))}`}`,
    (inp.parts ?? 1) > 1 ? `Lượt này dựng ${inp.parts} video khác nhau, lời từng video đánh dấu [Video n] ở trên. Lệnh của bạn dùng chung cho cả ${inp.parts} video.` : '',
    `${(inp.parts ?? 1) > 1 ? 'Mỗi video' : 'Tổng'} ~${Math.round(inp.totalSec)} giây.`,
    `GHI CHÚ CỦA NGƯỜI DỰNG: ${inp.notes?.trim() || '(không có)'}`,
    '',
    'Clip có sẵn (mã, tên, độ dài, chủ thể | khoảnh khắc đẹp [ghi chú: chữ trên hình, chất lượng, điều đã học từ lần người dùng sửa trước]):',
    clips || '(không có)',
    '',
    'Yêu cầu:',
    '- pace / fx: chỉ đổi khỏi normal khi ghi chú nói rõ (VD «nhịp nhanh, bắt mắt» → fast + more).',
    inp.wantHook ? '- hook: chọn MỘT khoảnh khắc trong các clip trên khớp nhất với lời hook (đúng chủ thể / sự việc, mạnh, gây tò mò). Tránh cảnh người nói vào máy, hình tối / nhoè, clip người dùng hay bỏ hoặc hay đổi khi làm mở đầu; ưu tiên clip người dùng thích làm mở đầu nếu khớp lời hook.' : '- hook: null.',
    inp.wantHook && inp.avoidHooks?.length
      ? `- Các video khác trong cùng lượt ĐÃ mở đầu bằng: ${inp.avoidHooks.map((h) => `${h.clipId} giây ${h.from.toFixed(1)}`).join(', ')} — chọn khoảnh khắc KHÁC (ưu tiên clip khác) để người xem lướt qua các video không thấy cùng một cảnh mở đầu.`
      : '',
    inp.maxMissing && notesAskForScenes(inp.notes)
      ? `- missing: CHỈ những cảnh ghi chú yêu cầu chèn / tạo (đúng chỗ, đúng nội dung ghi chú nói). Không tự thêm cảnh ghi chú không nhắc, kể cả khi lời đọc nói tới thứ không có clip. Tối đa ${inp.maxMissing} cảnh. Mô tả cụ thể để AI tạo video.`
      : '- missing: [] (ghi chú không yêu cầu chèn cảnh → KHÔNG tạo cảnh mới; thiếu hình thì dùng clip có sẵn gần nghĩa nhất).',
    inp.bodyForm !== 'music' || inp.hook
      ? `- sfx: đọc lời hook${inp.bodyText ? ' + lời thân' : ''}, chọn tối đa ${sfxMax(inp)} chỗ${(inp.parts ?? 1) > 1 ? ' cho MỖI video' : ''} mà một tiếng hiệu ứng làm rõ NGHĨA (trích nguyên văn 1–3 chữ): nhắc giá / tiền / mua / chốt đơn → cash · giảm giá / sale / % → coin · quà / miễn phí → sparkle · nổ → boom · sốc / chấn động → hit · cháy → whoosh-deep · cảnh báo / nguy hiểm → alarm · lừa đảo / hàng giả / sai → wrong · chính hãng / an toàn → ding · chỉ còn / sắp hết → ticktock · tin nóng / thông báo → notify · camera ghi lại → shutter · lao dốc / giảm mạnh → drop · tăng vọt → riser-short · hồi hộp / sự thật → heartbeat · làm đúng / xong → success · lột xác / khác hẳn → magic · khoe thành quả → tada · nâng cấp → level-up · nhắn tin / bình luận → message · tìm kiếm → typing · bấm nút → click · serum / dưỡng ẩm → water-drop · sấy / gió → wind. Ghi chú có nói về SFX thì làm đúng ghi chú; ghi chú «ít hiệu ứng» → chỉ 1–3 chỗ quan trọng nhất (VD giá). Không chọn chữ không có trong lời.`
      : '- sfx: [].',
    `- todo: CHỈ ghi việc ghi chú yêu cầu mà các lệnh trên không làm được và người dựng còn phải tự tay làm trong CapCut. Mỗi dòng một việc, lời thường cho người không rành kỹ thuật: không nhắc tên lệnh (pace, fx, normal…), không ghi mã clip. Không khí, cảm xúc, mức kịch tính thì nhạc và tiếng động đã lo, KHÔNG liệt kê. Không còn việc gì thì trả [].${inp.scripted ? ' Lời và chữ đã được viết theo ghi chú rồi, nên phần nói về nội dung, giọng văn, bố cục, chữ này đọc hay viết thành chữ kia (VD «gas» thành «ga») thì coi như xong, KHÔNG liệt kê.' : ''}`,
  ]
    .filter(Boolean)
    .join('\n')
}

// số 0: chỗ của «số dòng chữ thân AI» (bỏ ở 0.9.6) — giữ để lời đã lưu vẫn dùng lại được
const keyOf = (inp: DirectInput, model: string): string =>
  `direct3:${createHash('sha1')
    .update(JSON.stringify([model, inp.hook, inp.headline, inp.notes, inp.bodyForm, inp.bodyText?.slice(0, bodyMax(inp)), Math.round(inp.totalSec), 0, inp.wantHook, inp.maxMissing, inp.topic, ...(inp.avoidHooks?.length ? [inp.avoidHooks.map((h) => `${h.clipId}@${h.from.toFixed(1)}`)] : []), ...((inp.parts ?? 1) > 1 ? [inp.parts] : []), ...(inp.scripted ? ['s'] : []), inp.clips.map((c) => [c.id, c.name, c.durationSec, c.subject, c.highlights.length, clipNotes(c)])]))
    .digest('hex')
    .slice(0, 24)}`

/**
 * (0.17.1) dòng «chưa tự làm được» mà thật ra không còn việc gì: nhắc tên lệnh trong app («để fx normal»), hoặc dặn đọc chữ này thành chữ kia mà lời Claude
 * viết đã không còn chữ đó. `said` = lời đã bỏ dấu, có khoảng trắng hai đầu
 */
function settled(todo: string, said: string, scripted: boolean): boolean {
  if (/\b(?:pace|fx|sfx|normal|todo|missing)\b/i.test(todo)) return true
  const from = scripted ? /[«"'‘“]([^»"'’”]{1,30})[»"'’”][^«"'‘“]{0,30}thành\b/.exec(todo.normalize('NFC'))?.[1] : undefined
  return Boolean(from) && !said.includes(` ${foldText(from!).replace(/[^a-z0-9%$ ]/g, ' ').replace(/\s+/g, ' ').trim()} `)
}

/** làm sạch câu trả lời: clip lạ → bỏ, kẹp giây, cắt số cảnh / số dòng (hàm thuần) */
export function cleanDirectives(r: Reply, inp: DirectInput): Directives {
  const clip = r.hook ? inp.clips.find((c) => c.id === r.hook!.clip && !c.unusable) : undefined
  const hook0 = clip && inp.wantHook ? { clipId: clip.id, from: Math.max(0, Math.min(clip.kind === 'image' ? 0 : Math.max(0, clip.durationSec - 1), r.hook!.from)), why: r.hook!.why.slice(0, 160) } : undefined
  // (0.9.6) Claude vẫn chọn đúng cảnh mở đầu video khác cùng lượt đã dùng → bỏ, app tự chọn (né clip đã mở đầu)
  const hook = hook0 && !(inp.avoidHooks ?? []).some((h) => h.clipId === hook0.clipId && (clip!.kind === 'image' || Math.abs(h.from - hook0.from) < 2.5)) ? hook0 : undefined
  // tạo cảnh AI tốn phí → chỉ khi ghi chú yêu cầu rõ (Claude có tự đề xuất cũng bỏ)
  const missing = (notesAskForScenes(inp.notes) ? r.missing : [])
    .filter((m) => m.prompt.trim() || m.promptEn.trim())
    .slice(0, Math.max(0, inp.maxMissing))
    .map((m) => ({ section: m.section, at: Math.max(0, Math.min(1, m.at)), sec: Math.max(3, Math.min(8, m.sec || 4)), prompt: (m.prompt || m.promptEn).trim().slice(0, 300), ...(m.promptEn.trim() ? { promptEn: m.promptEn.trim().slice(0, 600) } : {}) }))
  // chữ Claude trích phải có thật trong lời (so khớp bỏ dấu) — không thì bỏ
  const said = ` ${foldText(`${inp.hook} ${inp.bodyText ?? ''}`).replace(/[^a-z0-9%$ ]/g, ' ').replace(/\s+/g, ' ')} `
  const sfx: SfxRule[] = (r.sfx ?? [])
    .map((x) => ({ words: foldText(x.words).replace(/[^a-z0-9%$ ]/g, ' ').replace(/\s+/g, ' ').trim(), sound: x.sound }))
    .filter((x) => x.words && x.words.split(' ').length <= 3 && said.includes(` ${x.words} `))
    .slice(0, 12 * (inp.parts ?? 1))
    .map((x) => ({ terms: [x.words], kind: x.sound, fold: true, by: 'claude' as const }))
  const todo = r.todo.map((t) => t.trim()).filter((t) => t && !settled(t, said, Boolean(inp.scripted))).slice(0, 6)
  return { pace: r.pace, fx: r.fx, ...(hook ? { hook } : {}), missing, sfx, todo, by: 'claude' }
}

export async function directEdit(inp: DirectInput, o: { claude: BrainClaude | null; cache?: BrainCache; signal?: AbortSignal; warn?(m: string): void }): Promise<Directives> {
  const needClaude = Boolean(inp.notes?.trim()) || inp.wantHook
  if (!needClaude) return { ...NONE }
  if (!o.claude) return rulesDirectives(inp.notes, inp.maxMissing)
  const key = keyOf(inp, o.claude.model)
  let reply = (await o.cache?.get<Reply>(key)) ?? null
  if (!reply) {
    try {
      const msg = await claudeClient(o.claude.apiKey).messages.parse(
        {
          model: o.claude.model,
          max_tokens: 4000 + 1000 * ((inp.parts ?? 1) - 1),
          thinking: { type: 'adaptive' },
          output_config: { effort: 'low', format: zodOutputFormat(ReplySchema) },
          messages: [{ role: 'user', content: directPrompt(inp) }],
        },
        { signal: o.signal },
      )
      o.claude.meter.add(msg.model, msg.usage)
      if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối')
      if (!msg.parsed_output) throw new Error('Claude trả về không đúng định dạng')
      reply = msg.parsed_output
      await o.cache?.set(key, reply)
    } catch (e) {
      if (o.signal?.aborted) throw e
      o.warn?.(`Claude đọc ghi chú lỗi (${(e as Error).message.split('\n')[0].slice(0, 120)}) → làm theo từ khoá của ghi chú.`)
      return rulesDirectives(inp.notes, inp.maxMissing)
    }
  }
  return cleanDirectives(reply, inp)
}
