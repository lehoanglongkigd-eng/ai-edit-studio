/**
 * Chạy AI Director từ dòng lệnh (không cần mở app) — tiện test/CI/xử lý hàng loạt.
 *
 *   npm run demo:autoedit -- [--script examples/demo/kich-ban.md] [--media examples/demo/media]
 *                            [--voice file1.mp3 ...] [--aroll] [--tts] [--aspect 16:9|9:16]
 *                            [--style style_storytelling] [--out examples/demo/output] [--export]
 *
 * Mặc định dùng TTS giọng hệ điều hành nếu có (--tts), không thì ước lượng thời lượng.
 * Biến môi trường ANTHROPIC_API_KEY + cờ --llm → dùng Claude để đọc hiểu kịch bản.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { AspectRatio } from '../src/shared/schema/project'
import { BUILTIN_STYLES } from '../src/shared/styles/builtins'
import { runDirector } from '../src/main/ai/director'
import { placeholderFootage } from '../src/main/ai/providers/footage'
import { anthropicLlm, DEFAULT_CLAUDE_MODEL } from '../src/main/ai/providers/llm'
import { systemTts } from '../src/main/ai/providers/speech'
import { readScriptFile } from '../src/main/ai/script'
import { resolveFfmpeg } from '../src/main/media/ffmpeg'
import { exportProject } from '../src/main/render/exporter'
import { analyzeVideo, detectBeats } from '../src/main/media/analyze'
import { prepareARoll, prepareVoice } from '../src/main/media/voice-prep'

function args(): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  let key = ''
  for (const a of process.argv.slice(2)) {
    if (a.startsWith('--')) {
      key = a.slice(2)
      out[key] = out[key] ?? []
    } else if (key) out[key].push(a)
  }
  return out
}

async function main(): Promise<void> {
  const a = args()
  const scriptPath = resolve(a.script?.[0] ?? 'examples/demo/kich-ban.md')
  const mediaDir = resolve(a.media?.[0] ?? 'examples/demo/media')
  const outDir = resolve(a.out?.[0] ?? 'examples/demo/output')
  const aspect = (a.aspect?.[0] ?? '16:9') as AspectRatio
  const style = BUILTIN_STYLES.find((s) => s.id === a.style?.[0]) ?? BUILTIN_STYLES[0]
  const bins = await resolveFfmpeg()
  const tts = 'tts' in a ? await systemTts({ voice: '', rate: 1 }, bins).catch(() => null) : null
  const llm = 'llm' in a ? anthropicLlm({ model: DEFAULT_CLAUDE_MODEL, effort: 'medium' }, process.env.ANTHROPIC_API_KEY ?? null) : null
  await mkdir(outDir, { recursive: true })
  const t0 = Date.now()
  const { project, warnings } = await runDirector(
    {
      req: {
        projectName: 'Demo — Biển miền Trung',
        scriptPath,
        mediaFolders: [mediaDir],
        mediaFiles: [],
        voicePaths: a.voice?.map((v) => resolve(v)) ?? [],
        voiceMode: a.voice?.length ? 'files' : tts ? 'tts' : 'estimate',
        styleId: style.id,
        aspectRatio: aspect,
        generateFootage: true,
        useLlm: Boolean(llm),
        aroll: 'aroll' in a,
      },
      scriptText: await readScriptFile(scriptPath),
      style,
      projectDir: outDir,
      runId: `run_cli${Date.now().toString(36)}`,
    },
    {
      bins,
      providers: { llm, asr: null, tts, footage: [placeholderFootage(bins)] },
      analyze: (p) => analyzeVideo(bins, p),
      beats: (p) => detectBeats(bins, p),
      prepareVoice: (p, outDir, o) => prepareVoice(bins, p, outDir, { denoise: o.clean, normalize: o.clean, compactPauses: o.compactPauses, maxPauseSec: o.maxPauseSec }),
      prepareARoll: (p, outDir, o) => prepareARoll(bins, p, outDir, { denoise: o.clean, normalize: o.clean, compactPauses: o.compactPauses, maxPauseSec: o.maxPauseSec, rnnoiseModel: resolve('resources/rnnoise/voice.rnnn') }),
      onProgress: (stage, p, msg, level) => {
        if (level === 'warn' || p === 1 || p === 0) console.log(`[${stage}] ${level === 'warn' ? '⚠ ' : ''}${msg}`)
      },
    },
  )
  const file = join(outDir, 'project.json')
  await writeFile(file, JSON.stringify(project, null, 2))
  await writeFile(join(outDir, 'project.ai-original.json'), JSON.stringify(project))
  const dur = project.generation?.stats.durationSec
  console.log(`\n✓ Dựng xong trong ${((Date.now() - t0) / 1000).toFixed(1)}s — ${project.scenes.length} phân cảnh, ${dur}s video, ${warnings.length} lưu ý`)
  console.log(`✓ Dự án: ${file}\n  Mở trong app: npx electron . --open=${file}`)
  if ('export' in a) {
    const out = join(outDir, `demo_${aspect.replace(':', 'x')}.mp4`)
    await exportProject({
      project,
      outPath: out,
      overlays: [],
      quality: 'draft',
      hardware: false,
      resolvePath: (as) => (as.path.startsWith('/') || /^[A-Za-z]:/.test(as.path) ? as.path : join(outDir, as.path)),
      bins,
      tmpDir: join(outDir, '.render-tmp'),
      onProgress: (f, m) => process.stdout.write(`\r  Xuất: ${Math.round(f * 100)}% ${m}        `),
    })
    console.log(`\n✓ Video (chưa có chữ — chữ được vẽ bởi giao diện khi xuất trong app): ${out}`)
  }
}

void main().catch((e) => {
  console.error(e)
  process.exit(1)
})
