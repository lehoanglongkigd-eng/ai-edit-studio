/**
 * Đọc FILE KỊCH BẢN TỪNG VIDEO (0.9.2) — Word / Excel / txt / md → danh sách { hook, tít?, lời thân? }.
 * Bảng có cột Hook / Nội dung được ưu tiên; không có bảng thì đọc chữ thô theo khối «Video 1 / Hook: … / Nội dung: …».
 */
import { extname } from 'node:path'
import { hookScriptFromTable, htmlTables, parseHookScript, type HookScriptItem } from '@shared/templates/hook-script'
import { readDocText, tablesHtml } from '../ai/script'

export const HOOK_SCRIPT_EXTS = ['docx', 'xlsx', 'txt', 'md', 'csv']

export async function readHookScript(path: string): Promise<HookScriptItem[]> {
  const ext = extname(path).toLowerCase()
  if (!HOOK_SCRIPT_EXTS.includes(ext.slice(1))) throw new Error('Chỉ đọc được file Word (.docx), Excel (.xlsx) hoặc chữ (.txt, .md, .csv).')
  if (ext === '.docx' || ext === '.xlsx') {
    const html = await tablesHtml(path)
    for (const t of html ? htmlTables(html) : []) {
      const r = hookScriptFromTable(t)
      if (r?.length) return r
    }
  }
  if (ext === '.csv') {
    const rows = (await readDocText(path))
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((l) => l.split(/[,;\t](?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.replace(/^"|"$/g, '').replace(/""/g, '"')))
    const r = hookScriptFromTable(rows)
    if (r?.length) return r
  }
  const items = parseHookScript(await readDocText(path))
  if (!items.length)
    throw new Error('Không thấy hook nào trong file. Ghi mỗi video một khối «Video 1 / Hook: … / Nội dung: …», mỗi dòng một hook, hoặc bảng có cột «Hook» (+ «Nội dung»).')
  return items
}

/**
 * (0.9.4) Lời thân của MỘT video từ file (Word / Excel / txt / md / csv) → chữ liền một khối: bỏ nhãn «Nội dung:»,
 * «Lời thân:», «Voice:» ở đầu, gộp dòng. File có cả «Hook: … / Nội dung: …» thì lấy phần nội dung.
 */
export async function readPlainScript(path: string): Promise<string> {
  const ext = extname(path).toLowerCase()
  if (!HOOK_SCRIPT_EXTS.includes(ext.slice(1))) throw new Error('Chỉ đọc được file Word (.docx), Excel (.xlsx) hoặc chữ (.txt, .md, .csv).')
  const raw = await readDocText(path)
  const items = parseHookScript(raw)
  const body = items.length === 1 && items[0].narration ? items[0].narration : raw
  const text = body
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*•]\s*)?(?:nội dung|lời thân|lời đọc|voice|vo|thân)\s*[:：]\s*/i, '').trim())
    .filter((l) => l && !/^\s*(?:video|clip)\s*\d+\s*[:.]?\s*$/i.test(l))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) throw new Error('File không có chữ nào để làm lời thân.')
  return text.slice(0, 4000)
}
