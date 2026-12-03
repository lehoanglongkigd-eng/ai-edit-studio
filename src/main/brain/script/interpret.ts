/**
 * CLAUDE ĐỌC HIỂU KỊCH BẢN (một lượt gọi, structured output) — bổ sung cho bản offline:
 * phân loại lại chữ trên màn hình (giá cũ/mới, mã SP, ngày giờ, CTA…), gắn chữ với câu thoại,
 * tách diễn xuất / cách sản phẩm xuất hiện, suy ý đồ hiệu ứng, mã sản phẩm.
 * KHÔNG bao giờ thêm/sửa câu thoại (giữ nguyên id). Lỗi gì cũng trả lại spec đầu vào.
 */
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { EffectIntentSchema, ScreenTextKindSchema, type EffectIntent, type ScreenText, type ScriptSpec, type SpecScene } from '@shared/brain/script-spec'
import { DEFAULT_CLAUDE_MODEL } from '../../ai/providers/llm'
import { activeMeter, claudeClient, messageText } from '../claude/client'
import { lintSpec } from './lint'
import { codeKey, foldVi, uniqueCodes } from './numbers-vi'
import { tagIntents } from './spec'

const OutScreenTextSchema = z.object({
  raw: z.string().describe('Nguyên văn mục chữ trong cột "Text trên màn hình" (không tự viết chữ mới)'),
  kind: ScreenTextKindSchema,
  text: z.string().nullable().describe('headline/cta/keyword/countdown: nội dung hiển thị'),
  label: z.string().nullable().describe('price: tên/nhãn sản phẩm'),
  oldPrice: z.number().nullable().describe('price: giá cũ (VND, số nguyên đầy đủ, vd 1590000)'),
  newPrice: z.number().nullable().describe('price: giá mới (VND)'),
  code: z.string().nullable().describe('mã sản phẩm (vd A-100)'),
  date: z.string().nullable().describe('datetime: ngày, vd "27/11"'),
  time: z.string().nullable().describe('datetime: giờ 24h, vd "09:00–22:00"'),
  items: z.array(z.string()).nullable().describe('list/voucher: các mục'),
  lineId: z.string().nullable().describe('id câu thoại mà chữ này đi kèm (vd "s2.l1"), null nếu không rõ'),
})

const OutSceneSchema = z.object({
  id: z.string().describe('id cảnh, giữ nguyên ("s1", "s2"…)'),
  screenTexts: z.array(OutScreenTextSchema),
  acting: z.array(z.string()).describe('ghi chú diễn xuất của host (biểu cảm, động tác)'),
  productAppearance: z.string().nullable().describe('sản phẩm xuất hiện thế nào trong cảnh'),
  intents: z.array(EffectIntentSchema).describe('ý đồ hiệu ứng suy ra từ cột Hình ảnh/Diễn xuất'),
  productCodes: z.array(z.string()).describe('mã sản phẩm liên quan tới cảnh'),
})

const OutSchema = z.object({ scenes: z.array(OutSceneSchema) })
type OutScene = z.infer<typeof OutSceneSchema>

const SYSTEM = `Bạn là trợ lý biên tập video bán hàng (đồ gia dụng, livestream) của một team Việt Nam. Bạn đọc kịch bản dạng bảng đã được app tách sẵn và trả về bản hiểu có cấu trúc.

Ý nghĩa 3 cột chính:
1. "Lời thoại Host" — câu host phải NÓI. Đây là phần chính để app cắt các lần quay cho khớp. Bạn KHÔNG được thêm, bỏ, sửa hay gộp câu thoại; chỉ tham chiếu bằng id có sẵn (vd "s2.l1").
2. "Text trên màn hình" — chữ hiện trên video. Phân loại từng mục: price (giá — có thể có giá cũ → giá mới), code (mã sản phẩm), datetime (ngày/giờ live), cta (kêu gọi hành động: đặt báo thức, vào live, follow…), voucher, countdown (đếm ngược, "13 TIẾNG"), list (nhiều mục ngắn), keyword (1–2 từ nhấn mạnh), headline (còn lại). Giữ "raw" đúng nguyên văn từng mục; có thể tách một mục ghép nhiều ý thành nhiều mục nhưng không bịa chữ mới. Giá luôn quy ra VND đầy đủ ("900K" = 900000, "1 triệu 4" = 1400000, "1.590K" = 1590000). Chỗ chưa điền ("4.XXX") thì để giá null. Gắn lineId vào câu thoại nói cùng sản phẩm/con số/ý.
3. "Hình ảnh/Diễn xuất" — mẫu diễn xuất và hình: tách acting (biểu cảm, động tác host), productAppearance (sản phẩm xuất hiện ra sao), và intents (ý đồ hiệu ứng): punch-in (phóng cận mặt host nhấn câu), zoom-product (zoom/cận sản phẩm), product-reveal (sản phẩm hiện ra/nảy/trượt vào), strike-price (gạch giá cũ → giá mới), countdown, reveal-word (chữ hiện theo từng từ lời đọc), reveal-line (chữ hiện từng dòng), logo-end (logo/thẻ kết), flash, shake, whoosh, pop. Các #tag người viết ghi là ý đồ bắt buộc, phải giữ.

Bản phân tích offline của app được gửi kèm làm gợi ý — sửa chỗ sai, bổ sung chỗ thiếu. Mã sản phẩm dạng chữ+số (A-100, AC-261, S16); có thể suy mã từ tên sản phẩm nếu kịch bản đã nêu mã đó ở chỗ khác. Trả về đủ mọi cảnh, đúng id.`

function promptOf(spec: ScriptSpec): string {
  const scenes = spec.scenes.map((s) => ({
    id: s.id,
    label: s.label,
    timeHint: s.timeHint,
    lines: s.lines.map((l) => ({ id: l.id, text: l.text })),
    screenTexts: s.screenTexts,
    visual: s.visual,
    productCodes: s.productCodes,
    notes: s.notes,
  }))
  return `Kịch bản${spec.title ? ` "${spec.title}"` : ''} (${spec.scenes.length} cảnh). Bản phân tích offline (JSON):\n${JSON.stringify(scenes, null, 1)}\n\nHãy trả về bản hiểu đã chỉnh cho từng cảnh.`
}

const nn = <T>(v: T | null | undefined): T | undefined => (v === null || v === undefined ? undefined : v)
const price = (v: number | null | undefined): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)

function mergeScene(scene: SpecScene, out: OutScene | undefined, allCodeKeys: Set<string>): SpecScene {
  if (!out) return scene
  const lineIds = new Set(scene.lines.map((l) => l.id))
  // chữ phải có thật trong cột chữ của cảnh (không nhận chữ Claude tự viết)
  const source = foldVi(scene.screenTexts.map((t) => t.raw).join(' '))
  const texts: ScreenText[] = []
  for (const t of out.screenTexts) {
    const raw = t.raw.trim()
    if (!raw || !foldVi(raw) || !source.includes(foldVi(raw))) continue
    const st: ScreenText = {
      raw,
      kind: t.kind,
      ...(nn(t.text) ? { text: t.text! } : {}),
      ...(nn(t.label) ? { label: t.label! } : {}),
      ...(price(t.oldPrice) ? { oldPrice: price(t.oldPrice) } : {}),
      ...(price(t.newPrice) ? { newPrice: price(t.newPrice) } : {}),
      ...(nn(t.code) ? { code: t.code! } : {}),
      ...(nn(t.date) ? { date: t.date! } : {}),
      ...(nn(t.time) ? { time: t.time! } : {}),
      ...(t.items?.length ? { items: t.items.map((i) => i.trim()).filter(Boolean) } : {}),
      ...(t.lineId && lineIds.has(t.lineId) ? { lineId: t.lineId } : {}),
    }
    texts.push(st)
  }
  const screenTexts = texts.length || !scene.screenTexts.length ? texts : scene.screenTexts
  // #tag là ý đồ người viết → luôn giữ
  const intents: EffectIntent[] = []
  for (const it of [...tagIntents([scene.visual.raw, ...scene.notes, ...scene.screenTexts.map((t) => t.raw)].join('\n')), ...out.intents]) if (!intents.includes(it)) intents.push(it)
  if (screenTexts.some((s) => s.kind === 'price' && s.oldPrice !== undefined && s.newPrice !== undefined) && !intents.includes('strike-price')) intents.push('strike-price')
  const acting = out.acting.map((a) => a.trim()).filter(Boolean)
  const appearance = nn(out.productAppearance)?.trim()
  // mã SP: giữ mã offline + mã Claude nêu mà có xuất hiện đâu đó trong kịch bản
  const productCodes = uniqueCodes([...scene.productCodes, ...out.productCodes.filter((c) => allCodeKeys.has(codeKey(c)))])
  return {
    ...scene,
    screenTexts,
    visual: {
      raw: scene.visual.raw,
      acting: acting.length ? acting : scene.visual.acting,
      ...(appearance ? { productAppearance: appearance } : scene.visual.productAppearance ? { productAppearance: scene.visual.productAppearance } : {}),
      intents,
    },
    productCodes,
  }
}

/** Khoá các mã SP có trong toàn bộ kịch bản (productCodes của cảnh đã gom từ mọi cột) */
function codeKeysIn(spec: ScriptSpec): Set<string> {
  const keys = new Set<string>()
  for (const s of spec.scenes) {
    for (const c of s.productCodes) keys.add(codeKey(c))
    for (const l of s.lines) for (const c of l.codes) keys.add(codeKey(c))
  }
  return keys
}

export interface InterpretOptions {
  apiKey: string | null
  model: string
  signal?: AbortSignal
}

/** Một lượt Claude đọc hiểu kịch bản; lỗi → trả nguyên spec (interpreted vẫn false) */
export async function interpretSpec(spec: ScriptSpec, opts: InterpretOptions): Promise<ScriptSpec> {
  if (!spec.scenes.length) return spec
  try {
    const client = claudeClient(opts.apiKey)
    const fmt = zodOutputFormat(OutSchema)
    const stream = client.beta.messages.stream(
      {
        model: opts.model || DEFAULT_CLAUDE_MODEL,
        max_tokens: 32000,
        // Model từ chối vì bộ lọc an toàn → máy chủ tự chạy lại trên model dự phòng
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'low', format: { type: 'json_schema', schema: fmt.schema } },
        system: SYSTEM,
        messages: [{ role: 'user', content: promptOf(spec) }],
      },
      { signal: opts.signal },
    )
    const msg = await stream.finalMessage()
    activeMeter()?.add(msg.model, msg.usage)
    if (msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens') return spec
    const parsed = fmt.parse(messageText(msg.content)) as z.infer<typeof OutSchema>
    const byId = new Map(parsed.scenes.map((s) => [s.id, s]))
    const keys = codeKeysIn(spec)
    const scenes = spec.scenes.map((s) => mergeScene(s, byId.get(s.id), keys))
    const next: ScriptSpec = { ...spec, scenes, interpreted: true }
    next.lint = lintSpec(next)
    return next
  } catch {
    return spec
  }
}
