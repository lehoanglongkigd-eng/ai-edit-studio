/**
 * LLM "đọc hiểu" kịch bản: với từng phân cảnh, suy ra mô tả hình ảnh, prompt tiếng Anh
 * (cho kho stock/AI tạo ảnh), từ khoá, cảm xúc và gợi ý media có sẵn phù hợp nhất.
 * Lời thoại KHÔNG bị LLM viết lại → giữ nguyên để căn với voice.
 */
import { z } from 'zod'
import { TransitionTypeSchema, type AspectRatio, type Asset, type TransitionType } from '@shared/schema/project'
import { COLOR_LOOKS } from '@shared/color'
import { brandBrief, type BrandKit } from '@shared/library'
import { STICKERS } from '@shared/stickers'
import type { EditingStyle } from '@shared/schema/style'
import { lessonsPrompt } from '@shared/styles/lessons'
import type { LlmClient } from './providers/types'
import type { ParsedScene } from './script'

const SceneSchema = z.object({
  index: z.number().int(),
  title: z.string(),
  visual: z.string(),
  visualPromptEn: z.string(),
  keywords: z.array(z.string()),
  mood: z.string(),
  assetIds: z.array(z.string()),
  needsFootage: z.boolean(),
  /** Nếu phải tạo footage AI: cảnh cần chuyển động (video) hay ảnh tĩnh là đủ */
  footageKind: z.enum(['video', 'image']),
})

export const ScenePlanSchema = z.object({
  scenes: z.array(SceneSchema),
  musicMood: z.string(),
})

const STICKER_IDS = ['none', ...STICKERS.map((s) => s.id)] as [string, ...string[]]
const LOOK_IDS = COLOR_LOOKS.map((l) => l.id) as [string, ...string[]]

/** Chế độ "Claude đạo diễn toàn bộ": thêm chữ trên màn hình, sticker, chuyển cảnh, màu cho từng cảnh + lời kêu gọi cuối */
export const DirectedPlanSchema = z.object({
  scenes: z.array(
    SceneSchema.extend({
      onScreenText: z.string(),
      sticker: z.enum(STICKER_IDS),
      transition: TransitionTypeSchema,
      colorLook: z.enum(LOOK_IDS),
    }),
  ),
  musicMood: z.string(),
  colorLook: z.enum(LOOK_IDS),
  cta: z.string(),
})

export interface ScenePlan {
  scenes: (z.infer<typeof SceneSchema> & { onScreenText?: string; sticker?: string; transition?: TransitionType; colorLook?: string })[]
  musicMood: string
  /** có khi Claude đạo diễn toàn bộ */
  colorLook?: string
  cta?: string
}

const DIRECT_SYSTEM = `

CHẾ ĐỘ ĐẠO DIỄN TOÀN BỘ — bạn quyết định luôn phần trình bày của từng phân cảnh:
- onScreenText: chữ lớn trên màn hình (tiếng Việt, ≤ 6 từ, súc tích, gây chú ý: lợi ích, con số, giá, câu hỏi). KHÔNG chép lại lời thoại. Để "" nếu cảnh không cần chữ (đừng phân cảnh nào cũng có chữ — chừng 40–70% cảnh).
- sticker: id sticker trong "stickerCatalog" hợp nội dung (giá/khuyến mãi → nhóm Bán hàng; chỉ vào chi tiết → Chỉ dẫn; kêu gọi theo dõi → Mạng xã hội; cảm xúc → emoji). Dùng tiết chế: tối đa ~1/3 số cảnh, còn lại "none" — trừ khi có "stickerAmount" (mức sticker chép từ video mẫu) thì theo đúng mức đó. Có "styleColorLook" → dùng làm colorLook chung.
- transition: chuyển cảnh VÀO cảnh này, hợp nhịp & kiểu edit (video bán hàng nhanh: cut "none"/"zoom-in"/"slide-*"; cảm xúc: "fade"/"dissolve"). Cảnh đầu luôn "none". Không dùng quá 3 kiểu khác nhau trong một video.
- colorLook: bộ lọc màu cho cảnh (thường giống colorLook chung; chỉ khác khi cảnh cần không khí riêng).
- colorLook (chung): một bộ lọc thống nhất cho cả video (đồ ăn → "food", sản phẩm gia dụng → "product", da người → "skin", cảm xúc → "cinema"…; "none" nếu media đã đẹp).
- cta: câu kêu gọi hành động cuối video (≤ 6 từ, vd "Mua ngay hôm nay!"), "" nếu không phù hợp.
Nếu có "brand": tuân thủ guideline thương hiệu (màu, giọng văn, quy tắc) — chữ trên màn hình có thể dùng slogan/hotline khi hợp lý.`

const SYSTEM = `Bạn là đạo diễn dựng phim (video editor) chuyên nghiệp cho video YouTube và mạng xã hội Việt Nam.
Nhiệm vụ: đọc kịch bản đã chia phân cảnh và lên kế hoạch HÌNH ẢNH cho từng phân cảnh.

Với MỖI phân cảnh (giữ đúng "index"), trả về:
- title: tiêu đề ngắn (≤ 8 từ, tiếng Việt).
- visual: mô tả hình ảnh nên xuất hiện (tiếng Việt, 1 câu, cụ thể: chủ thể, bối cảnh, góc máy).
- visualPromptEn: prompt TIẾNG ANH ngắn gọn để tìm stock footage / tạo ảnh AI (subject, setting, lighting, camera). Không chứa chữ trên hình, không logo.
- keywords: 4–8 từ khoá (cả tiếng Việt có dấu và tiếng Anh) để khớp tên file media.
- mood: cảm xúc/không khí (vd: "hào hứng", "trầm lắng").
- assetIds: id media trong danh mục phù hợp nhất, xếp theo mức phù hợp, tối đa 6. CHỈ dùng id có trong danh mục.
- needsFootage: true nếu danh mục không có media phù hợp, hoặc phân cảnh có chỉ dẫn [FOOTAGE]/[ẢNH]/[VIDEO].
- footageKind: "video" nếu hình cần CHUYỂN ĐỘNG mới truyền tải được (người/vật đang làm gì, sóng nước, xe cộ, nấu ăn, thể thao…), "image" nếu ảnh tĩnh là đủ (phong cảnh, sản phẩm, chân dung, tư liệu) — dùng khi phải tạo footage AI.
Thêm musicMood: mô tả ngắn phong cách nhạc nền.
Tuân thủ các quy tắc của kiểu edit được cung cấp.
Nếu có "lessonsFromUserEdits": đó là những lần người dùng đã SỬA lựa chọn của AI trước đây — hãy rút ra sở thích của họ và áp dụng.
Danh mục media có thể kèm "description" do AI thị giác mô tả nội dung thật của hình — ưu tiên dựa vào mô tả này hơn tên file.
Nếu có "topic" (chủ đề video): đó là KHOÁ chọn hình — chỉ đưa vào assetIds media đúng chủ đề; media lạc đề thì bỏ, phân cảnh không còn media đúng chủ đề → needsFootage = true (app tạo bằng AI). visualPromptEn luôn bám chủ đề.
Có "topic" và các phân cảnh là các bước / ý khác nhau: media phải thể hiện đúng HÀNH ĐỘNG CHÍNH của phân cảnh (vd bước «ủ cơm» cần cảnh nồi cơm / cơm chín — cảnh vo gạo là sai bước; nhưng vo gạo trong thau hay trong nồi đều đúng bước vo gạo, không cần khớp từng chi tiết dụng cụ / góc máy). Không có media nào đúng hành động chính → needsFootage = true, đừng dùng tạm cảnh của bước khác.`

export async function planWithLlm(
  llm: LlmClient,
  scenes: ParsedScene[],
  assets: Asset[],
  style: EditingStyle,
  aspect: AspectRatio,
  signal?: AbortSignal,
  opts: { direct?: boolean; brand?: BrandKit | null; topic?: string } = {},
): Promise<ScenePlan> {
  const catalog = assets
    .filter((a) => a.kind !== 'audio')
    .slice(0, 400)
    .map((a) => ({
      id: a.id,
      kind: a.kind,
      file: a.name,
      folder: a.path.split(/[\\/]/).slice(-2, -1)[0] ?? '',
      durationSec: a.meta.duration ? Math.round(a.meta.duration / 1e5) / 10 : undefined,
      description: a.description,
      tags: a.tags.length ? a.tags.slice(0, 10) : undefined,
    }))
  const prompt = JSON.stringify(
    {
      format: aspect === '9:16' ? 'video dọc 9:16 cho TikTok/Reels/Shorts' : 'video ngang 16:9 cho YouTube',
      editingStyle: {
        name: style.name,
        description: style.description,
        averageShotSeconds: style.pacing.avgShotSec,
        rules: style.rules,
        footageStyle: style.footage.generationStyle,
        lessonsFromUserEdits: lessonsPrompt(style),
      },
      ...(opts.topic?.trim() ? { topic: opts.topic.trim() } : {}),
      scenes: scenes.map((s, index) => ({ index, title: s.title, narration: s.narration, directives: s.directives })),
      assetCatalog: catalog,
      ...(opts.brand ? { brand: brandBrief(opts.brand) } : {}),
      ...(opts.direct
        ? {
            stickerCatalog: STICKERS.map((st) => ({ id: st.id, name: st.name, category: st.category })),
            colorLooks: COLOR_LOOKS.map((l) => ({ id: l.id, name: l.name })),
            ...(style.effects.colorLook && style.effects.colorLook !== 'none' ? { styleColorLook: style.effects.colorLook } : {}),
            ...(style.effects.stickers
              ? { stickerAmount: style.effects.stickers === 'many' ? 'nhiều — gần như cảnh nào cũng có sticker' : style.effects.stickers === 'few' ? 'ít — chỉ cảnh quan trọng' : 'không dùng sticker' }
              : {}),
          }
        : {}),
    },
    null,
    1,
  )
  const plan: ScenePlan = opts.direct
    ? await llm.json({ system: SYSTEM + DIRECT_SYSTEM, prompt, schema: DirectedPlanSchema, maxTokens: 64000, signal })
    : await llm.json({ system: SYSTEM, prompt, schema: ScenePlanSchema, maxTokens: 64000, signal })
  const valid = new Set(catalog.map((c) => c.id))
  for (const s of plan.scenes) s.assetIds = s.assetIds.filter((id) => valid.has(id))
  return plan
}
