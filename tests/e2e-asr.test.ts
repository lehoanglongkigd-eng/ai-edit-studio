/**
 * Chạy thật ASR v2 trên footage teaser 27.11 (CHỈ ĐỌC). Bật bằng NSV_E2E=1.
 * Ghi kết quả ra NSV_E2E_OUT (mặc định thư mục tạm) để so sánh.
 */
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { transcribeHost } from '../src/main/brain/index/asr-v2'
import { resolveFfmpeg } from '../src/main/media/ffmpeg'

const SRC = '/Users/mac/Công việc/Magic branding/Teaser live 27-11/Gốc'
const WHISPER = { binaryPath: '/opt/homebrew/bin/whisper-cli', modelPath: join(process.env.HOME ?? '', '.cache/whisper.cpp/ggml-large-v3-turbo.bin'), language: 'vi' }
const HOSTS = ['C5008', 'C5009', 'C5010', 'C5011', 'C5012', 'C5013', 'C5014', 'C5015', 'C5016', 'C5017', 'C5018', 'C5019', 'C5020', 'C5021', 'C5028', 'C5029', 'C5030', 'C5031', 'C5032', 'C5033']
const run = process.env.NSV_E2E === '1' && existsSync(SRC) && existsSync(WHISPER.modelPath)

describe.skipIf(!run)('ASR v2 trên teaser 27.11', () => {
  it('không còn câu bịa, lấy lại lời thật', async () => {
    const bins = await resolveFfmpeg()
    const out = process.env.NSV_E2E_OUT ?? join(tmpdir(), 'nsv-e2e')
    await mkdir(out, { recursive: true })
    const lines: string[] = []
    const all: Record<string, unknown> = {}
    let hallu = 0
    for (const h of HOSTS) {
      const p = join(SRC, `${h}.MP4`)
      const t0 = Date.now()
      const chunks = await transcribeHost({ bins, whisper: WHISPER, asr: null, audioPath: p, sourcePath: p, tmpDir: out })
      all[h] = chunks
      for (const c of chunks) {
        if (/subscribe|ghiền mì gõ/i.test(c.text)) hallu++
        lines.push(`${h} ${c.in.toFixed(2)}-${c.out.toFixed(2)} [${c.flags.join(',')}]${c.slate ? ` slate=${JSON.stringify(c.slate)}` : ''} ${c.text}`)
      }
      lines.push(`${h} (${((Date.now() - t0) / 1000).toFixed(1)}s)`)
    }
    await writeFile(join(out, 'asr-v2.txt'), lines.join('\n'))
    await writeFile(join(out, 'asr-v2.json'), JSON.stringify(all, null, 1))
    expect(hallu).toBe(0)
  }, 1_800_000)
})
