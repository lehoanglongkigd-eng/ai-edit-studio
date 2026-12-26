/** 0.11.1: khoá cache kiểu «points:ab12…» phải ghi và đọc lại được trên Windows; ghi hỏng không được làm hỏng job */
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => {
  const os = await import('node:os')
  const path = await import('node:path')
  const ud = path.join(os.tmpdir(), `nsv-cachekey-${process.pid}`, 'ud')
  const stub = {}
  return { app: { getPath: () => ud, isPackaged: false, getAppPath: () => ud }, safeStorage: { isEncryptionAvailable: () => false }, BrowserWindow: stub, ipcMain: { handle: () => undefined }, dialog: stub, shell: stub }
})

const { cacheFile, cacheGet, cacheSet, cachedByKey } = await import('../src/main/cache')

afterAll(() => rm(join(tmpdir(), `nsv-cachekey-${process.pid}`), { recursive: true, force: true }))

describe('khoá cache có dấu hai chấm', () => {
  it('ghi rồi đọc lại được, tên file không có ký tự Windows cấm', async () => {
    for (const key of ['points:a8530f2d9c2a23be68e218ce', 'topic:1', 'offtopic:2', 'title1:3', 'narr:4', 'direct2:5']) {
      await cacheSet('tplbrain', key, { key })
      expect(await cacheGet('tplbrain', key)).toEqual({ key })
      expect(basename(cacheFile('tplbrain', key))).not.toMatch(/[<>:"/\\|?*]/)
    }
    const names = await readdir(dirname(cacheFile('tplbrain', 'x')))
    expect(names).toHaveLength(6)
    expect(names.every((n) => n.endsWith('.json'))).toBe(true)
  })

  it('khoá thường giữ nguyên tên file cũ', () => {
    expect(basename(cacheFile('clipsense', '37bbf8b52220d310bbb76fce'))).toBe('37bbf8b52220d310bbb76fce.json')
  })

  it('cachedByKey chỉ tính một lần với khoá có dấu hai chấm', async () => {
    let n = 0
    const make = async (): Promise<number> => ++n
    expect([await cachedByKey('k', 'a:1', make), await cachedByKey('k', 'a:1', make)]).toEqual([1, 1])
  })

  it('không ghi được thì bỏ qua, không ném lỗi', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const dir = dirname(cacheFile('hong', 'x'))
    await mkdir(dirname(dir), { recursive: true })
    await writeFile(dir, 'là file, không phải thư mục')
    await expect(cacheSet('hong', 'x', 1)).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
