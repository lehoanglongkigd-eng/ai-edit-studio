/**
 * E2E bộ não dựng trên teaser 27.11 (CHỈ ĐỌC footage). Bật bằng NSV_E2E=1; kết quả ghi ra NSV_E2E_OUT.
 * Chạy bộ não OFFLINE (không gọi Claude). Lời host lấy từ cache ASR (asr-v2.json) nếu có, không thì chạy whisper.cpp.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { TranscriptChunk } from '../src/shared/brain/media-index'
import type { AutoEditRequest } from '../src/shared/ipc'
import { BUILTIN_STYLES } from '../src/shared/styles/builtins'
import { runBrainEdit, type BrainDeps, type BrainResult } from '../src/main/brain/pipeline'
import { analyzeVideo } from '../src/main/media/analyze'
import { lookAt } from '../src/main/media/eye'
import { resolveFfmpeg } from '../src/main/media/ffmpeg'
import { probeMedia } from '../src/main/media/probe'
import { inspectVoiceSource } from '../src/main/media/voice-prep'
import type { CacheFn } from '../src/main/brain/index/shot-log'

const ROOT = '/Users/mac/Công việc/Magic branding/Teaser live 27-11'
const WHISPER = { binaryPath: '/opt/homebrew/bin/whisper-cli', modelPath: join(process.env.HOME ?? '', '.cache/whisper.cpp/ggml-large-v3-turbo.bin'), language: 'vi' }
const OUT = process.env.NSV_E2E_OUT ?? join(tmpdir(), 'nsv-e2e')
const run = process.env.NSV_E2E === '1' && existsSync(ROOT)

async function deps(): Promise<BrainDeps> {
  const bins = await resolveFfmpeg()
  const cacheDir = join(OUT, 'cache')
  const asrFile = join(OUT, 'asr-v2.json')
  const asr: Record<string, TranscriptChunk[]> = existsSync(asrFile) ? JSON.parse(await readFile(asrFile, 'utf8')) : {}
  const cache: CacheFn = async <T,>(kind: string, src: string, extra: string, make: () => Promise<T>): Promise<T> => {
    if (kind === 'asr2') {
      const k = basename(src).replace(/\.[^.]+$/, '')
      if (asr[k]) return asr[k] as T
    }
    const st = await stat(src)
    const key = createHash('sha1').update(`${src}|${st.size}|${st.mtimeMs}|${extra}`).digest('hex').slice(0, 20)
    const f = join(cacheDir, kind, `${key}.json`)
    if (existsSync(f)) return JSON.parse(await readFile(f, 'utf8')) as T
    const v = await make()
    await mkdir(join(cacheDir, kind), { recursive: true })
    await writeFile(f, JSON.stringify(v))
    return v
  }
  const nativeBin = join(process.cwd(), 'resources/vision/aies-vision')
  return {
    bins,
    cache,
    tmpDir: join(OUT, 'tmp'),
    probe: (p) => probeMedia(bins, p),
    analyze: (p) => cache('analysis', p, 'v1', () => analyzeVideo(bins, p)),
    eye: (p, kind, d) =>
      cache('eye', p, 'v1', () =>
        lookAt({ nativeBin: existsSync(nativeBin) ? nativeBin : null, speech: (x) => inspectVoiceSource(bins, x), cuts: (x) => cache('analysis', x, 'v1', () => analyzeVideo(bins, x)).then((r) => r.cuts) }, p, kind, d),
      ),
    speechRatio: (p) => inspectVoiceSource(bins, p).then((r) => r.speechRatio),
    whisper: existsSync(WHISPER.modelPath) ? WHISPER : null,
    asr: null,
    apiKey: null,
    claudeModel: 'claude-opus-5-5',
    director: { shotModel: 'claude-haiku-5-5', effort: 'high', maxUsd: 3, maxIterations: 24, shotLog: true },
    onProgress: (stage, p, m, level) => {
      if (level === 'warn' || p === 1 || p === -1) logs.push(`[${stage}] ${m}`)
    },
  }
}
const logs: string[] = []

const req = (over: Partial<AutoEditRequest>): AutoEditRequest => ({
  projectName: 'Teaser 27.11 (E2E)',
  mediaFolders: [],
  mediaFiles: [],
  voicePaths: [],
  voiceMode: 'none' as AutoEditRequest['voiceMode'],
  styleId: BUILTIN_STYLES[0].id,
  aspectRatio: '9:16',
  generateFootage: false,
  useLlm: false,
  projectFolder: ROOT,
  offlineBrain: true,
  ...over,
})

function dump(r: BrainResult): string {
  const media = new Map(r.index.media.map((m) => [m.id, m]))
  const lines: string[] = [`KỊCH BẢN: ${r.spec.title} · ${r.report.summary}`, '']
  for (const sc of r.edl.scenes) {
    const label = r.spec.scenes.find((s) => s.id === sc.sceneId)?.label
    lines.push(`${sc.sceneId} [${sc.status}] ${label}`)
    for (const a of sc.aroll) lines.push(`   A ${media.get(a.src.mediaId)?.name} ${a.src.in.toFixed(2)}–${a.src.out.toFixed(2)} ${a.lineIds.join(',')} (${a.why ?? ''})`)
    for (const b of sc.broll) lines.push(`   B ${media.get(b.src.mediaId)?.name} ${b.src.in.toFixed(2)}–${b.src.out.toFixed(2)} dur ${b.dur} ${b.motion} (${b.why ?? ''})`)
    for (const g of sc.graphics) lines.push(`   G ${JSON.stringify(g.graphic)}`)
  }
  lines.push('', 'QA:', ...[...r.report.qa, ...r.report.scenes.flatMap((s) => s.problems)].map((q) => `  ${q.severity} ${q.code} ${q.message}`))
  lines.push('', 'VAI TRÒ:', ...r.index.media.map((m) => `  ${m.role.padEnd(9)} ${m.name} — ${m.roleWhy}`))
  lines.push('', 'BỎ QUA:', ...r.index.ignored.slice(0, 40).map((x) => `  ${x.path.replace(ROOT, '')} — ${x.reason}`))
  lines.push('', 'LOG:', ...logs)
  return lines.join('\n')
}

describe.skipIf(!run)('bộ não dựng trên teaser 27.11 (offline)', () => {
  it('tự chọn kịch bản khớp lời đã quay, dựng sạch', async () => {
    const d = await deps()
    const projectDir = join(OUT, 'teaser-auto')
    const r = await runBrainEdit({ req: req({}), style: BUILTIN_STYLES[0], brand: null, projectDir, runId: 'e2e-auto' }, d)
    await writeFile(join(OUT, 'teaser-auto.txt'), dump(r))
    await writeFile(join(projectDir, 'project.json'), JSON.stringify(r.project, null, 2))
    // không lấy gì từ workspace Premiere
    expect(r.project.assets.some((a) => a.path.includes('AutoEdit'))).toBe(false)
    // không ảnh tĩnh có người
    const qa = [...r.report.qa, ...r.report.scenes.flatMap((s) => s.problems)]
    expect(qa.filter((q) => q.code === 'person-still').length).toBe(0)
    expect(qa.filter((q) => q.code === 'gap').length).toBe(0)
    // kịch bản được chọn là bản khớp lời đã quay nhất (Kịch bản 2 — file có 2 phương án)
    expect(r.spec.title?.toUpperCase()).toContain('KỊCH BẢN 2')
    expect(r.edl.scenes.filter((s) => s.status === 'ok').length).toBeGreaterThanOrEqual(5)
    const media = new Map(r.index.media.map((m) => [m.id, m]))
    const nameOf = (id: string): string => media.get(id)?.name ?? id
    // cảnh 1: lấy trọn câu hook (người dựng tay cắt từ 21.6s)
    const hook = r.edl.scenes[0].aroll[0]
    expect(nameOf(hook.src.mediaId)).toBe('C5020.MP4')
    expect(hook.src.in).toBeLessThan(22.6)
    // cảnh 3 (giá): một lần nói liền mạch trong cùng file
    expect(new Set(r.edl.scenes[2].aroll.map((a) => a.src.mediaId)).size).toBe(1)
    // cảnh 4: câu host nói diễn ý vẫn được nhận → đủ lời
    expect(r.edl.scenes[3].status).toBe('ok')
    // B-roll: có dùng video C5022–C5027, không dùng ảnh nhỏ phải phóng to
    const broll = r.edl.scenes.flatMap((s) => s.broll).map((b) => nameOf(b.src.mediaId))
    expect(broll.some((n) => /^C502[2-7]/.test(n))).toBe(true)
    expect(broll).not.toContain('THUMBNAIL-MAGIC-65-370x370.jpg')
    // chữ cùng loại không chồng nhau
    expect(qa.filter((q) => q.code === 'text-overlap').length).toBe(0)
  }, 1_800_000)

  it('ép dùng file .xlsx (Kịch bản 1): cảnh 1 dùng C5008, cảnh chưa quay dựng bằng B-roll', async () => {
    logs.length = 0
    const d = await deps()
    const projectDir = join(OUT, 'teaser-xlsx')
    const r = await runBrainEdit({ req: req({ scriptPath: join(ROOT, 'kịch bản teaser 27.11 (1).xlsx'), scriptVariant: 0 }), style: BUILTIN_STYLES[0], brand: null, projectDir, runId: 'e2e-xlsx' }, d)
    await writeFile(join(OUT, 'teaser-xlsx.txt'), dump(r))
    const media = new Map(r.index.media.map((m) => [m.id, m]))
    const s1 = r.edl.scenes[0]
    expect(s1.aroll.map((a) => media.get(a.src.mediaId)?.name)).toContain('C5008.MP4')
    const notShot = r.edl.scenes.filter((s) => s.status === 'not_shot')
    expect(notShot.length).toBeGreaterThanOrEqual(1)
    for (const s of notShot) expect(s.broll.length + s.graphics.length).toBeGreaterThan(0)
    const qa = [...r.report.qa, ...r.report.scenes.flatMap((s) => s.problems)]
    expect(qa.filter((q) => q.code === 'person-still').length).toBe(0)
  }, 1_800_000)
})
