/** "Bộ não Kiểu Edit" — định dạng file .aibrain (phần thuần, không I/O) */
import { EditingStyleSchema, type EditingStyle } from '../schema/style'

/** File "bộ não" (.aibrain): mang kiểu edit đã học sang máy khác */
export const BRAIN_FORMAT = 'ai-edit-studio-brain'

export function brainFile(styles: EditingStyle[], appVersion: string): string {
  return JSON.stringify({ format: BRAIN_FORMAT, version: 1, exportedAt: new Date().toISOString(), appVersion, styles }, null, 2)
}

export function parseBrainFile(text: string): EditingStyle[] {
  const j = JSON.parse(text) as { format?: string; styles?: unknown[] }
  if (j.format !== BRAIN_FORMAT || !Array.isArray(j.styles)) throw new Error('Không phải file bộ não của AI Edit Studio.')
  const out: EditingStyle[] = []
  for (const s of j.styles) {
    const p = EditingStyleSchema.safeParse(s)
    if (p.success) out.push(p.data)
  }
  if (!out.length) throw new Error('File bộ não không có kiểu edit hợp lệ.')
  return out
}
