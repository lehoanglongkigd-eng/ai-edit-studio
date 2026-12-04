/**
 * NHẬT KÝ APP (src/main/log.ts): chép console ra <userData>/logs/nsv-edit.log, che token / key, ghi ngay khi lỗi nặng.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { flushLog, initLog, logDir, scrub, writeLog } from '../src/main/log'

let dir = ''
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

describe('nhật ký app', () => {
  it('che token / key trước khi ghi', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.abcDEF123'
    const s = scrub(`Authorization: Bearer ${jwt} · sk-ant-api03-ABCDEFGHIJKLMNOP · token=abcdefgh123 · "apiKey": "zzzzzzzzzz"`)
    expect(s).not.toContain(jwt)
    expect(s).not.toContain('ABCDEFGHIJKLMNOP')
    expect(s).not.toContain('abcdefgh123')
    expect(s).not.toContain('zzzzzzzzzz')
    expect(scrub('Vbee báo lỗi (400): Bad Request')).toBe('Vbee báo lỗi (400): Bad Request')
  })

  it('console.log / error của main → file (vẫn in ra console), lỗi ghi ngay, dòng nhiều dòng thụt lề', async () => {
    dir = await mkdtemp(join(tmpdir(), 'nsv-log-'))
    const file = initLog(dir, 'NSV Edit test')
    expect(file).toBe(join(dir, 'logs', 'nsv-edit.log'))
    expect(logDir()).toBe(join(dir, 'logs'))
    console.error('[vbee] lỗi HTTP 400: Bad Request', { voice: 'sg_female_thaotrinh_full_44k-phg' })
    let text = await readFile(file!, 'utf8')
    expect(text).toMatch(/\[info\] ──── NSV Edit test ────/)
    expect(text).toMatch(/\[error\] \[vbee\] lỗi HTTP 400: Bad Request \{ voice: 'sg_female_thaotrinh_full_44k-phg' \}/)
    console.log('[job a1] dòng 1\ndòng 2')
    writeLog('warn', 'GPU văng')
    flushLog()
    text = await readFile(file!, 'utf8')
    expect(text).toMatch(/\[info\] \[job a1\] dòng 1\n {4}dòng 2\n/)
    expect(text).toMatch(/\[warn\] GPU văng/)
  })
})
