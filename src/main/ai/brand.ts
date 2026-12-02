/**
 * ĐỌC GUIDELINE THƯƠNG HIỆU (PDF) BẰNG CLAUDE → bộ nhận diện (màu, phông, slogan, hotline, quy tắc).
 * Claude đọc cả chữ lẫn hình trong PDF (guideline thường là chữ đã chuyển thành nét vẽ).
 */
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import { FONT_CATALOG } from '@shared/fonts'
import { newId } from '@shared/ids'
import type { BrandKit } from '@shared/library'
import { DEFAULT_CLAUDE_MODEL } from './providers/llm'

const HEX = z.string().describe('Mã màu dạng #RRGGBB')
const FONT_IDS = FONT_CATALOG.map((f) => f.id) as [string, ...string[]]

const BrandDraftSchema = z.object({
  name: z.string().describe('Tên thương hiệu'),
  primary: HEX.describe('Màu chủ đạo'),
  secondary: HEX.optional().describe('Màu phụ (nếu có)'),
  accent: HEX.optional().describe('Màu nhấn dùng cho viền/điểm nhấn (nếu có)'),
  textOnPrimary: HEX.optional().describe('Màu chữ đặt trên nền màu chủ đạo'),
  colors: z.array(z.object({ name: z.string(), hex: HEX })).describe('Toàn bộ bảng màu chính thức'),
  heading: z.object({
    name: z.string().describe('Tên phông tiêu đề theo guideline'),
    fallbackId: z.enum(FONT_IDS).describe('Phông có sẵn trong app gần giống nhất'),
  }),
  body: z.object({
    name: z.string().describe('Tên phông nội dung theo guideline'),
    fallbackId: z.enum(FONT_IDS).describe('Phông có sẵn trong app gần giống nhất'),
  }),
  slogan: z.string().optional(),
  hotline: z.string().optional(),
  website: z.string().optional(),
  rules: z.array(z.string()).describe('Quy tắc guideline áp dụng khi dựng video: dùng logo, khoảng trống, màu nền, điều cấm…'),
  logos: z.array(z.string()).describe('Mô tả các phiên bản logo trong guideline (để người dùng tự nạp file logo)'),
})

const HEX_RE = /^#[0-9a-fA-F]{6}$/
const fixHex = (h: string | undefined): string | undefined => {
  if (!h) return undefined
  const v = h.trim().toUpperCase()
  if (HEX_RE.test(v)) return v
  const m = /^#?([0-9A-F]{3})$/.exec(v)
  return m ? `#${m[1].split('').map((c) => c + c).join('')}` : undefined
}

export async function brandFromPdf(pdfPath: string, apiKey: string | null, model?: string, signal?: AbortSignal): Promise<{ kit: BrandKit; logoNotes: string[] }> {
  if (!apiKey && !process.env.ANTHROPIC_API_KEY) throw new Error('Chưa có API key Claude — dán key ở Cài đặt › AI (Kết nối Claude).')
  const st = await stat(pdfPath)
  if (st.size > 30 * 1024 * 1024) throw new Error('File PDF lớn hơn 30 MB — hãy xuất bản nhẹ hơn (giảm chất lượng ảnh) rồi thử lại.')
  const data = (await readFile(pdfPath)).toString('base64')
  const client = new Anthropic(apiKey ? { apiKey } : {})
  const fmt = zodOutputFormat(BrandDraftSchema)
  const fonts = FONT_CATALOG.map((f) => `${f.id} (${f.label}, ${f.category})`).join('; ')
  const stream = client.beta.messages.stream(
    {
      model: model || DEFAULT_CLAUDE_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: fmt.schema } },
      system:
        'Bạn là chuyên viên nhận diện thương hiệu kiêm biên tập video. Đọc kỹ guideline (cả hình ảnh trong trang), trích đúng thông số chính thức — không bịa. Mã màu lấy theo HEX/RGB ghi trong guideline. Quy tắc viết ngắn gọn bằng tiếng Việt, tập trung điều cần làm/cấm khi đặt logo, chữ, màu trên video.',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data }, title: basename(pdfPath) },
            {
              type: 'text',
              text: `Trích bộ nhận diện thương hiệu từ guideline này để dùng khi dựng video quảng cáo ngắn. Phông có sẵn trong app để chọn phông dự phòng gần giống nhất: ${fonts}.`,
            },
          ],
        },
      ],
    },
    { signal },
  )
  const msg = await stream.finalMessage()
  if (msg.stop_reason === 'refusal') throw new Error('Claude từ chối đọc tài liệu này.')
  if (msg.stop_reason === 'max_tokens') throw new Error('Guideline quá dài — kết quả bị cắt. Hãy thử lại với file ít trang hơn.')
  const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
  const d = fmt.parse(text) as z.infer<typeof BrandDraftSchema>
  const primary = fixHex(d.primary) ?? '#E11D2E'
  const now = new Date().toISOString()
  const kit: BrandKit = {
    id: newId('brand'),
    name: d.name,
    primary,
    secondary: fixHex(d.secondary),
    accent: fixHex(d.accent),
    textOnPrimary: fixHex(d.textOnPrimary),
    colors: d.colors.flatMap((c) => {
      const hex = fixHex(c.hex)
      return hex ? [{ name: c.name, hex }] : []
    }),
    heading: { name: d.heading.name, fallbackId: d.heading.fallbackId },
    body: { name: d.body.name, fallbackId: d.body.fallbackId },
    logos: [],
    slogan: d.slogan || undefined,
    hotline: d.hotline || undefined,
    website: d.website || undefined,
    rules: d.rules,
    source: basename(pdfPath),
    createdAt: now,
    updatedAt: now,
  }
  return { kit, logoNotes: d.logos }
}
