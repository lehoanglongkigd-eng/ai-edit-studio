/** Vẽ sẵn mọi chữ của dự án thành PNG cho FFmpeg ghép — dùng chung cho hộp Xuất và cửa sổ vẽ chữ ẩn (job tự động) */
import type { TextOverlay } from '@shared/ipc'
import type { Project } from '@shared/schema/project'
import { loadProjectFonts } from './fonts'
import { clearTextCache, exportTextOverlay } from './textRaster'

export async function buildTextOverlays(p: Project): Promise<TextOverlay[]> {
  // tải đủ phông (và độ đậm) dự án dùng trước khi vẽ chữ ra ảnh → không bị phông dự phòng
  await loadProjectFonts(p)
  clearTextCache()
  const out: TextOverlay[] = []
  const { width: W, height: H, aspectRatio: ar, fps } = p.settings
  for (const t of p.tracks) {
    if (t.type !== 'text' || t.hidden) continue
    for (const c of t.clips) {
      // bộ đếm có thể để chữ rỗng (chỉ hiện con số) → vẫn phải xuất
      if (c.type !== 'text' || !c.enabled || (!c.text.trim() && !c.counter)) continue
      out.push(exportTextOverlay(c, W, H, ar, fps))
      // nhường luồng giao diện khi có nhiều chữ động
      if (out.length % 20 === 0) await new Promise((r) => setTimeout(r, 0))
    }
  }
  return out
}
