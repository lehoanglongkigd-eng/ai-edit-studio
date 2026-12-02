/**
 * Chạy AI Director từ dòng lệnh (không cần mở app) — tiện test/CI/xử lý hàng loạt.
 *
 *   npm run demo:autoedit -- [--script examples/demo/kich-ban.md] [--media examples/demo/media]
 *                            [--voice file1.mp3 ...] [--aroll] [--tts] [--aspect 16:9|9:16]
 *                            [--style style_storytelling] [--out examples/demo/output] [--export]
 *                            [--files a.jpg b.mp3 ...] [--whisper] [--variant 0] [--name "Tên dự án"]
 *
 * --whisper: nhận dạng giọng nói bằng whisper.cpp (WHISPER_BIN, WHISPER_MODEL; mặc định Homebrew + large-v3-turbo)
 * --files:   danh sách media cụ thể thay cho cả thư mục --media
 *
 * Mặc định dùng TTS giọng hệ điều hành nếu có (--tts), không thì ước lượng thời lượng.
 * Biến môi trường ANTHROPIC_API_KEY + cờ --llm → dùng Claude để đọc hiểu kịch bản.
 */
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { AspectRatio } from '../src/shared/schema/project'
import { BUILTIN_STYLES } from '../src/shared/styles/builtins'
import { runDirector } from '../src/main/ai/director'
import { placeholderFootage } from '../src/main/ai/providers/footage'
import { anthropicLlm, DEFAULT_CLAUDE_MODEL } from '../src/main/ai/providers/llm'
import { systemTts, whisperCppAsr } from '../src/main/ai/providers/speech'
import { readScriptFile } from '../src/main/ai/script'
import { resolveFfmpeg } from '../src/main/media/ffmpeg'
import { exportProject } from '../src/main/render/exporter'
import { analyzeVideo, detectBeats } from '../src/main/media/analyze'
import { inspectVoiceSource, prepareARoll, prepareVoice } from '../src/main/media/voice-prep'
import { lookAt } from '../src/main/media/eye'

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
  // whisper.cpp + cache kết quả theo file (chạy lại nhanh)
  let asr = null as ReturnType<typeof whisperCppAsr> | null
  if ('whisper' in a) {
    const w = whisperCppAsr(
      {
        binaryPath: process.env.WHISPER_BIN ?? '/opt/homebrew/bin/whisper-cli',
        modelPath: process.env.WHISPER_MODEL ?? join(homedir(), '.cache/whisper.cpp/ggml-large-v3-turbo.bin'),
        language: 'vi',
      },
      bins,
    )
    const cacheFile = join(outDir, '.asr-cache.json')
    const cache: Record<string, Awaited<ReturnType<typeof w.transcribe>>> = existsSync(cacheFile) ? JSON.parse(await readFile(cacheFile, 'utf8')) : {}
    asr = {
      ...w,
      async transcribe(p, o) {
        const st = await stat(p)
        const key = `${p}|${st.size}|${st.mtimeMs}`
        if (!cache[key]) {
          cache[key] = await w.transcribe(p, o)
          await writeFile(cacheFile, JSON.stringify(cache))
        }
        return cache[key]
      },
    }
  }
  const files = (a.files ?? []).map((f) => resolve(f))
  const t0 = Date.now()
  const { project, warnings } = await runDirector(
    {
      req: {
        projectName: a.name?.[0] ?? 'Demo — Biển miền Trung',
        scriptPath,
        mediaFolders: files.length ? [] : [mediaDir],
        mediaFiles: files,
        voicePaths: a.voice?.map((v) => resolve(v)) ?? [],
        voiceMode: a.voice?.length ? 'files' : tts ? 'tts' : 'estimate',
        styleId: style.id,
        aspectRatio: aspect,
        generateFootage: true,
        useLlm: Boolean(llm),
        aroll: 'aroll' in a,
        scriptVariant: Number(a.variant?.[0] ?? 0),
      },
      scriptText: await readScriptFile(scriptPath, Number(a.variant?.[0] ?? 0)),
      style,
      projectDir: outDir,
      runId: `run_cli${Date.now().toString(36)}`,
    },
    {
      bins,
      providers: { llm, asr, tts, footage: [placeholderFootage(bins)] },
      analyze: (p) => analyzeVideo(bins, p),
      beats: (p) => detectBeats(bins, p),
      // Mắt Thần (macOS, cần `npm run build:vision`): mặt người, chữ trên hình, người nói / video đã dựng
      eye:
        'no-eye' in a
          ? undefined
          : (x) =>
              x.kind === 'audio'
                ? Promise.resolve(null)
                : lookAt(
                    {
                      nativeBin: existsSync(resolve('resources/vision/aies-vision')) ? resolve('resources/vision/aies-vision') : null,
                      speech: (p) => inspectVoiceSource(bins, p),
                      cuts: (p) => analyzeVideo(bins, p).then((r) => r.cuts),
                    },
                    x.path,
                    x.kind,
                    x.meta.duration ? x.meta.duration / 1e6 : undefined,
                  ),
      prepareVoice: (p, outDir, o) => prepareVoice(bins, p, outDir, { denoise: o.clean, normalize: o.clean, compactPauses: o.compactPauses, maxPauseSec: o.maxPauseSec }),
      prepareARoll: (p, outDir, o) => prepareARoll(bins, p, outDir, { denoise: o.clean, normalize: o.clean, compactPauses: o.compactPauses, maxPauseSec: o.maxPauseSec, rnnoiseModel: resolve('resources/rnnoise/voice.rnnn') }, undefined, o.mux ?? true),
      onProgress: (stage, p, msg, level) => {
        if (level === 'warn' || p === 1 || p === 0 || 'verbose' in a) console.log(`[${stage}] ${level === 'warn' ? '⚠ ' : ''}${msg}`)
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
