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
