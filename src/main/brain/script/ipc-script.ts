/**
 * KÊNH IPC TRANG KỊCH BẢN & VOICE (0.5): Claude viết / sửa kịch bản, mở file cũ, lưu .xlsx, kiểm tra.
 * Tiến độ gửi qua ai:progress (runId), huỷ bằng ai:cancel.
 */
import { existsSync, readdirSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { ScriptDoc } from '@shared/brain/script-doc'
import { IPC, type ProgressEvent, type ScriptCheck, type ScriptOpenResult, type ScriptReviseRequest, type ScriptSaveOptions, type ScriptWriteRequest, type ScriptWriteResult } from '@shared/ipc'
import { getSecret, loadSettings } from '../../store'
import { dirRole } from '../workflow/standard-project'
import { writeScriptXlsx } from '../workflow/template-xlsx'
import { checkScriptDoc, openScriptDocs, reviseScript, writeScript } from './write'

const safeName = (s: string): string => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Kich-ban'

/** Thư mục kịch bản của dự án (01_Kich-ban…) — không có thì chính thư mục dự án */
export function scriptDirOf(projectFolder: string): string {
  const root = resolve(projectFolder)
  try {
    const d = readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
      .find((n) => dirRole(n) === 'script')
    return d ? join(root, d) : root
  } catch {
    return root
  }
}

async function claudeOpts(): Promise<{ apiKey: string | null; model: string }> {
  const s = await loadSettings()
  // viết kịch bản luôn dùng Claude (key Anthropic đã lưu), kể cả khi bộ não dựng đang chọn model khác
  const apiKey = (await getSecret('anthropic')) || null
  return { apiKey, model: s.providers.llm.type === 'anthropic' && s.providers.llm.model ? s.providers.llm.model : 'claude-opus-5-5' }
}

export function registerScriptIpc(runs: Map<string, AbortController>): void {
  const win = (e: IpcMainInvokeEvent): BrowserWindow | undefined => BrowserWindow.fromWebContents(e.sender) ?? undefined
  const sender = (e: IpcMainInvokeEvent, runId: string) => (message: string, progress = -1, level: ProgressEvent['level'] = 'info') => {
    if (!e.sender.isDestroyed()) e.sender.send(IPC.aiProgress, { runId, stage: 'script', progress, message, level } satisfies ProgressEvent)
  }
  const withRun = async <T>(runId: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const ctrl = new AbortController()
    runs.set(runId, ctrl)
    try {
      return await fn(ctrl.signal)
    } finally {
      runs.delete(runId)
    }
  }

  ipcMain.handle(IPC.scriptWrite, (e, r: ScriptWriteRequest): Promise<ScriptWriteResult> =>
    withRun(r.runId, async (signal) => {
      const say = sender(e, r.runId)
      const res = await writeScript(r.brief, { ...(await claudeOpts()), signal, say })
      say(`Xong ${res.docs.length} phương án${res.costUsd > 0 ? ` · ~$${res.costUsd.toFixed(3)}` : ''}`, 1)
      return res
    }),
  )

  ipcMain.handle(IPC.scriptRevise, (e, r: ScriptReviseRequest): Promise<ScriptWriteResult> =>
    withRun(r.runId, async (signal) => {
      const say = sender(e, r.runId)
      const res = await reviseScript(r.doc, r.instruction, r.brief, { ...(await claudeOpts()), signal, say })
      say(`Đã sửa${res.costUsd > 0 ? ` · ~$${res.costUsd.toFixed(3)}` : ''}`, 1)
      return res
    }),
  )

  ipcMain.handle(IPC.scriptOpen, async (e, path?: string): Promise<ScriptOpenResult | null> => {
    let p = path
    if (!p) {
      const r = await dialog.showOpenDialog(win(e)!, { title: 'Mở kịch bản có sẵn', properties: ['openFile'], filters: [{ name: 'Kịch bản', extensions: ['xlsx', 'docx', 'txt', 'md'] }] })
      p = r.filePaths[0]
    }
    if (!p) return null
    return openScriptDocs(resolve(p))
  })

  ipcMain.handle(IPC.scriptSaveXlsx, async (e, docs: ScriptDoc[], o: ScriptSaveOptions): Promise<string | null> => {
    if (!docs.length || !docs.some((d) => d.scenes.length)) throw new Error('Kịch bản chưa có cảnh nào.')
    let out = o.path
    if (!out && o.auto && o.projectFolder) {
      const dir = scriptDirOf(o.projectFolder)
      await mkdir(dir, { recursive: true })
      const base = safeName(o.name || docs[0].title)
      out = join(dir, `${base}.xlsx`)
      // không ghi đè file kịch bản khác của người dùng trùng tên
      for (let i = 2; existsSync(out) && resolve(out) !== (o.previous ? resolve(o.previous) : ''); i++) out = join(dir, `${base} (${i}).xlsx`)
    }
    if (!out) {
      const dir = o.projectFolder ? scriptDirOf(o.projectFolder) : join(homedir(), 'Documents')
      const r = await dialog.showSaveDialog(win(e)!, {
        title: 'Lưu kịch bản (.xlsx)',
        defaultPath: join(dir, `${safeName(o.name || docs[0].title)}.xlsx`),
        filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      })
      out = r.filePath
    }
    if (!out) return null
    if (!/\.xlsx$/i.test(out)) out += '.xlsx'
    await writeScriptXlsx(out, docs, { docTitle: docs[0].title })
    return out
  })

  ipcMain.handle(IPC.scriptCheck, (_e, doc: ScriptDoc): Promise<ScriptCheck> => checkScriptDoc(doc))
}
