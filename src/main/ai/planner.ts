/**
 * LLM "đọc hiểu" kịch bản: với từng phân cảnh, suy ra mô tả hình ảnh, prompt tiếng Anh
 * (cho kho stock/AI tạo ảnh), từ khoá, cảm xúc và gợi ý media có sẵn phù hợp nhất.
 * Lời thoại KHÔNG bị LLM viết lại → giữ nguyên để căn với voice.
 */
import { z } from 'zod'
import type { AspectRatio, Asset } from '@shared/schema/project'
import type { EditingStyle } from '@shared/schema/style'
import { lessonsPrompt } from '@shared/styles/lessons'
import type { LlmClient } from './providers/types'
import type { ParsedScene } from './script'

export const ScenePlanSchema = z.object({
  scenes: z.array(
    z.object({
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
    }),
  ),
  musicMood: z.string(),
})
export type ScenePlan = z.infer<typeof ScenePlanSchema>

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
Danh mục media có thể kèm "description" do AI thị giác mô tả nội dung thật của hình — ưu tiên dựa vào mô tả này hơn tên file.`

export async function planWithLlm(
  llm: LlmClient,
  scenes: ParsedScene[],
  assets: Asset[],
  style: EditingStyle,
  aspect: AspectRatio,
  signal?: AbortSignal,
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
      scenes: scenes.map((s, index) => ({ index, title: s.title, narration: s.narration, directives: s.directives })),
      assetCatalog: catalog,
    },
    null,
    1,
  )
  const plan = await llm.json({ system: SYSTEM, prompt, schema: ScenePlanSchema, maxTokens: 64000, signal })
  const valid = new Set(catalog.map((c) => c.id))
  for (const s of plan.scenes) s.assetIds = s.assetIds.filter((id) => valid.has(id))
  return plan
}
