/**
 * E2E NGUỒN TIẾNG HỖN HỢP — dữ liệu tự tạo (giọng máy `say -v Linh` + ffmpeg), không đụng footage thật.
 * Bật bằng NSV_E2E=1 (cần macOS có giọng Linh + whisper.cpp large-v3-turbo); kết quả ghi ra NSV_E2E_OUT/mixed.
 *
 * Thư mục dự án chuẩn:
 *  - 02_Quay-Host/C0001.mp4: host đọc "Cảnh 1 lần 1" + câu cảnh 1, "Cảnh 2 lần 1" + câu host cảnh 2
 *  - 02_Quay-Host/C0099.mp4: người nói chuyện ngoài lề (không khớp kịch bản) → phải thành B-roll tắt tiếng
 *  - 03_Voice/thu-am-gia.m4a: câu Voice cảnh 2 thu sẵn
 *  - cảnh 3: câu Voice chưa thu → giọng AI đọc · cảnh 4: câu Host chưa quay → AI đọc thay + đánh dấu
 *  - 04_B-roll: 3 video A-100 im lặng · 06_Nhac: nhạc nền
 * Chạy bộ não OFFLINE thật (whisper.cpp, giọng máy), xuất video bản nháp, kiểm tra từng cảnh có hình & tiếng.
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import type { ScriptDoc } from '../src/shared/brain/script-doc'
import { VOICE_AI_MANIFEST, type VoiceAiManifest } from '../src/shared/brain/voice-ai'
import type { AutoEditRequest } from '../src/shared/ipc'
import type { TtsProvider } from '../src/shared/schema/settings'
import { BUILTIN_STYLES } from '../src/shared/styles/builtins'
import { systemTts } from '../src/main/ai/providers/speech'
import type { CacheFn } from '../src/main/brain/index/shot-log'
import { runBrainEdit, type BrainDeps, type BrainResult } from '../src/main/brain/pipeline'
import { writeScriptXlsx } from '../src/main/brain/workflow/template-xlsx'
import { analyzeVideo } from '../src/main/media/analyze'
import { lookAt } from '../src/main/media/eye'
import { resolveFfmpeg, type FfmpegBins } from '../src/main/media/ffmpeg'
import { probeMedia } from '../src/main/media/probe'
import { inspectVoiceSource } from '../src/main/media/voice-prep'
import { exportProject } from '../src/main/render/exporter'

const sh = promisify(execFile)
const WHISPER = { binaryPath: '/opt/homebrew/bin/whisper-cli', modelPath: join(process.env.HOME ?? '', '.cache/whisper.cpp/ggml-large-v3-turbo.bin'), language: 'vi' }
const OUT = join(process.env.NSV_E2E_OUT ?? join(tmpdir(), 'nsv-e2e'), 'mixed')
const ROOT = join(OUT, 'Du-an-hon-hop')
const run = process.env.NSV_E2E === '1' && process.platform === 'darwin' && existsSync(WHISPER.binaryPath) && existsSync(WHISPER.modelPath)
const TTS: Extract<TtsProvider, { type: 'system' }> = { type: 'system', voice: 'Linh', rate: 1 }

const L = {
  hook: 'Black Friday đại tiệc sale lớn nhất năm của Magic chính thức đổ bộ!',
  price: 'Máy làm sữa hạt Magic hôm nay giảm giá cực sốc.',
  blade: 'Lưỡi dao tám cánh xay mịn trong chín mươi giây.',
  voucher: 'Voucher độc quyền chỉ có trên livestream của Magic.',
  cta: 'Lưu lịch ngay và vào live săn deal nhé!',
  chat: 'Hôm nay trời đẹp quá, cả đội mình nghỉ trưa đi ăn phở nhé.',
}

const DOC: ScriptDoc = {
  title: 'KỊCH BẢN 1: Teaser hỗn hợp',
  scenes: [
    { scene: 'Mở đầu', time: '0–4s', host: L.hook, screenText: 'BLACK FRIDAY', visual: 'Host nói vào máy' },
    { scene: 'Giá', time: '4–10s', host: L.price, vo: L.blade, screenText: 'GIÁ: 1.590.000 → 900.000', visual: 'Cận sản phẩm', code: 'A-100' },
    { scene: 'Voucher', time: '10–14s', vo: L.voucher, screenText: 'VOUCHER: 50K; 100K', visual: 'Cảnh sản phẩm', code: 'A-100' },
    { scene: 'Kết', time: '14–18s', host: L.cta, screenText: 'CTA: Vào live ngay', visual: 'Host chỉ vào máy' },
  ],
}

/** giọng Linh đọc các đoạn, mỗi đoạn có khoảng lặng phía sau → một file .wav */
async function speak(bins: FfmpegBins, parts: [string, number][], out: string): Promise<void> {
  const files: string[] = []
  for (const [i, [text]] of parts.entries()) {
    const f = `${out}.${i}.aiff`
    await sh('say', ['-v', 'Linh', '-o', f, text])
    files.push(f)
  }
  const chain = parts.map(([, pad], i) => `[${i}:a]aresample=48000,aformat=channel_layouts=mono,apad=pad_dur=${pad}[a${i}]`).join(';')
  const cat = `${parts.map((_, i) => `[a${i}]`).join('')}concat=n=${parts.length}:v=0:a=1[out]`
  await sh(bins.ffmpeg, ['-y', '-v', 'error', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `${chain};${cat}`, '-map', '[out]', out])
  for (const f of files) await rm(f, { force: true })
}

/** video thử (hoạ tiết) + tiếng (hoặc im lặng) */
async function video(bins: FfmpegBins, pattern: string, out: string, audio: string | null, sec = 5): Promise<void> {
  const a = audio ? ['-i', audio] : ['-f', 'lavfi', '-t', String(sec), '-i', 'anullsrc=r=48000:cl=mono']
  await sh(bins.ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `${pattern}=size=1280x720:rate=30`, ...a, '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', out])
}

async function makeProject(bins: FfmpegBins): Promise<void> {
  await rm(ROOT, { recursive: true, force: true })
  for (const d of ['01_Kich-ban', '02_Quay-Host', '03_Voice', '04_B-roll', '06_Nhac']) await mkdir(join(ROOT, d), { recursive: true })
  await writeScriptXlsx(join(ROOT, '01_Kich-ban', 'Kich-ban-hon-hop.xlsx'), [DOC])
  const tmp = join(OUT, 'src')
  await mkdir(tmp, { recursive: true })
  // host: đọc số cảnh, im 1 giây, đọc câu (cảnh 4 chưa quay)
  await speak(bins, [['Cảnh 1 lần 1.', 1], [L.hook, 1.5], ['Cảnh 2 lần 1.', 1], [L.price, 1.2]], join(tmp, 'host.wav'))
  await video(bins, 'testsrc2', join(ROOT, '02_Quay-Host', 'C0001.mp4'), join(tmp, 'host.wav'))
  // clip người nói chuyện ngoài lề
  await speak(bins, [[L.chat, 0.8]], join(tmp, 'chat.wav'))
  await video(bins, 'rgbtestsrc', join(ROOT, '02_Quay-Host', 'C0099.mp4'), join(tmp, 'chat.wav'))
  // voice thu sẵn cho câu Voice cảnh 2
  await speak(bins, [[L.blade, 0.6]], join(tmp, 'vo.wav'))
  await sh(bins.ffmpeg, ['-y', '-v', 'error', '-i', join(tmp, 'vo.wav'), '-c:a', 'aac', '-b:a', '128k', join(ROOT, '03_Voice', 'thu-am-gia.m4a')])
  // B-roll im lặng
  await video(bins, 'smptebars', join(ROOT, '04_B-roll', 'A-100_can-nap.mp4'), null)
  await video(bins, 'mandelbrot', join(ROOT, '04_B-roll', 'A-100_rot-sua.mp4'), null)
  await video(bins, 'cellauto', join(ROOT, '04_B-roll', 'A-100_thanh-pham.mp4'), null)
  // nhạc
  await sh(bins.ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=40', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=40', '-filter_complex', 'amix=inputs=2,volume=0.3', '-c:a', 'aac', join(ROOT, '06_Nhac', 'nhac-nen.m4a')])
}

const logs: string[] = []
async function deps(bins: FfmpegBins): Promise<BrainDeps> {
  const cacheDir = join(OUT, 'cache')
  const cache: CacheFn = async <T,>(kind: string, src: string, extra: string, make: () => Promise<T>): Promise<T> => {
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
    whisper: WHISPER,
    asr: null,
    tts: await systemTts({ voice: TTS.voice, rate: TTS.rate }, bins),
    ttsCfg: TTS,
    apiKey: null,
    claudeModel: 'claude-opus-5-5',
    director: { shotModel: 'claude-haiku-5-5', effort: 'high', maxUsd: 0, maxIterations: 1, shotLog: false },
    onProgress: (stage, p, m, level) => {
      if (level === 'warn' || p === 1 || p === -1) logs.push(`[${stage}] ${m}`)
    },
  }
}

const req = (): AutoEditRequest => ({
  projectName: 'Hỗn hợp (E2E)',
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
  missingVoice: 'tts',
  tts: TTS,
})

function dump(r: BrainResult): string {
  const media = new Map(r.index.media.map((m) => [m.id, m]))
  const out: string[] = [`KỊCH BẢN: ${r.spec.title} · ${r.report.summary}`, '']
  for (const sc of r.edl.scenes) {
    out.push(`${sc.sceneId} [${sc.status}]`)
    for (const a of sc.aroll) out.push(`   A ${media.get(a.src.mediaId)?.name} ${a.src.in.toFixed(2)}–${a.src.out.toFixed(2)} ${a.lineIds.join(',')}`)
    for (const v of sc.vo ?? []) out.push(`   V ${media.get(v.src.mediaId)?.name} ${v.src.in.toFixed(2)}–${v.src.out.toFixed(2)} ${v.lineIds.join(',')} (${v.why ?? ''})`)
    for (const b of sc.broll) out.push(`   B ${media.get(b.src.mediaId)?.name} ${b.src.in.toFixed(2)}–${b.src.out.toFixed(2)} (${b.why ?? ''})`)
  }
  out.push('', 'CÂU:', ...r.report.scenes.flatMap((s) => s.lines.map((l) => `  ${l.lineId} ${l.delivery ?? ''}→${l.via ?? ''} ${l.text}`)))
  out.push('', 'QA:', ...[...r.report.qa, ...r.report.scenes.flatMap((s) => s.problems)].map((q) => `  ${q.severity} ${q.code} ${q.message}`))
  out.push('', 'VAI TRÒ:', ...r.index.media.map((m) => `  ${m.role.padEnd(9)} ${m.name} — ${m.roleWhy}`))
  out.push('', 'LOG:', ...logs)
  return out.join('\n')
}

/** độ sáng trung bình (0–255) của khung hình tại t giây */
async function luma(bins: FfmpegBins, file: string, t: number): Promise<number> {
  const { stdout } = await sh(bins.ffmpeg, ['-v', 'error', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=32:18,format=gray', '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 1 << 20 })
  const buf = stdout as unknown as Buffer
  return buf.length ? buf.reduce((n, v) => n + v, 0) / buf.length : 0
}

/** âm lượng trung bình (dB) của đoạn [a, a+d] */
async function loudness(bins: FfmpegBins, file: string, a: number, d: number): Promise<number> {
  const { stderr } = await sh(bins.ffmpeg, ['-v', 'info', '-ss', a.toFixed(2), '-t', d.toFixed(2), '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'])
  const m = /mean_volume:\s*(-?[\d.]+) dB/.exec(stderr)
  return m ? Number(m[1]) : -99
}

describe.skipIf(!run)('nguồn tiếng hỗn hợp: host + file voice + giọng AI (dữ liệu tự tạo)', () => {
  it('mỗi câu lấy tiếng đúng nguồn, đoạn voice phủ kín hình, xuất được video', async () => {
    const bins = await resolveFfmpeg()
    await mkdir(OUT, { recursive: true })
    await makeProject(bins)
    const d = await deps(bins)
    const projectDir = join(OUT, 'build-1')
    const r = await runBrainEdit({ req: req(), style: BUILTIN_STYLES[0], brand: null, projectDir, runId: 'e2e-mixed' }, d)
    await writeFile(join(OUT, 'mixed.txt'), dump(r))

    const media = new Map(r.index.media.map((m) => [m.id, m]))
    const byName = (n: string) => r.index.media.find((m) => m.name === n)
    // source thô: clip nói chuyện ngoài lề → B-roll (tắt tiếng); file thu → voice
    expect(byName('C0099.mp4')?.role).toBe('broll')
    expect(byName('C0001.mp4')?.role).toBe('host')
    expect(byName('thu-am-gia.m4a')?.role).toBe('voice')

    // từng câu lấy tiếng đúng nguồn
    const lines = r.report.scenes.flatMap((s) => s.lines)
    const via = (t: string) => lines.find((l) => l.text === t)
    expect(via(L.hook)).toMatchObject({ delivery: 'host', via: 'host', covered: true })
    expect(via(L.price)).toMatchObject({ delivery: 'host', via: 'host', covered: true })
    expect(via(L.blade)).toMatchObject({ delivery: 'vo', via: 'voice', covered: true })
    expect(via(L.voucher)).toMatchObject({ delivery: 'vo', via: 'ai', covered: true })
    expect(via(L.cta)).toMatchObject({ delivery: 'host', via: 'ai', covered: true })

    // EDL: A-roll cảnh 1–2 từ C0001, voice cảnh 2 từ file thu, cảnh 3–4 từ giọng AI
    const [s1, s2, s3, s4] = r.edl.scenes
    expect(s1.aroll.map((a) => media.get(a.src.mediaId)?.name)).toEqual(['C0001.mp4'])
    expect(s2.aroll.map((a) => media.get(a.src.mediaId)?.name)).toContain('C0001.mp4')
    expect(s2.vo.map((v) => media.get(v.src.mediaId)?.name)).toEqual(['thu-am-gia.m4a'])
    expect(s3.vo.length).toBe(1)
    expect(media.get(s3.vo[0].src.mediaId)?.tts).toBeTruthy()
    expect(media.get(s4.vo[0].src.mediaId)?.tts).toBeTruthy()
    expect(s4.status).toBe('partial')
    // clip ngoài lề không bao giờ thành A-roll
    expect(r.edl.scenes.flatMap((s) => s.aroll).some((a) => media.get(a.src.mediaId)?.name === 'C0099.mp4')).toBe(false)

    // QA: không khoảng đen, đoạn voice nào cũng có hình; câu host AI đọc thay được đánh dấu
    const qa = [...r.report.qa, ...r.report.scenes.flatMap((s) => s.problems)]
    expect(qa.filter((q) => q.severity === 'block').map((q) => q.code)).toEqual([])
    expect(qa.some((q) => q.code === 'ai-read-host')).toBe(true)
    expect(qa.some((q) => q.code === 'line-unvoiced')).toBe(false)

    // voice AI lưu vào 03_Voice/AI (đúng giọng đã chọn) — 2 câu
    const man = JSON.parse(await readFile(join(ROOT, '03_Voice', 'AI', VOICE_AI_MANIFEST), 'utf8')) as VoiceAiManifest
    expect(man.items.map((i) => i.text).sort()).toEqual([L.cta, L.voucher].sort())
    expect(man.items.every((i) => i.engine === 'system-tts' && i.voice === 'Linh')).toBe(true)
    expect(man.tts).toEqual(TTS)

    // timeline: track voice có clip voice; B-roll luôn tắt tiếng
    const p = r.project
    const assets = new Map(p.assets.map((a) => [a.id, a]))
    const voClips = p.tracks.find((t) => t.role === 'voice')?.clips ?? []
    expect(voClips.length).toBe(3)
    for (const c of voClips) expect(assets.get((c as { assetId: string }).assetId)?.tags).toContain('voice')
    const brollNames = new Set(['C0099.mp4', 'A-100_can-nap.mp4', 'A-100_rot-sua.mp4', 'A-100_thanh-pham.mp4'])
    for (const c of p.tracks.flatMap((t) => t.clips)) {
      if (c.type !== 'video' || !brollNames.has(assets.get(c.assetId)?.name ?? '')) continue
      expect(c.muted || c.volume === 0, `${assets.get(c.assetId)?.name} tắt tiếng`).toBe(true)
    }

    // xuất bản nháp: cảnh nào cũng có hình (không đen) và có tiếng
    const out = join(OUT, 'mixed.mp4')
    await exportProject({ project: p, outPath: out, overlays: [], quality: 'draft', hardware: false, resolvePath: (a) => (isAbsolute(a.path) ? a.path : join(projectDir, a.path)), bins, tmpDir: join(OUT, 'tmp-export') })
    for (const sc of p.scenes) {
      const a = sc.start / 1e6
      const dur = sc.duration / 1e6
      expect(await luma(bins, out, a + dur / 2), `cảnh ${sc.index + 1} có hình`).toBeGreaterThan(12)
      expect(await loudness(bins, out, a + 0.1, Math.max(0.5, dur - 0.2)), `cảnh ${sc.index + 1} có tiếng`).toBeGreaterThan(-45)
    }
    await sh(bins.ffmpeg, ['-y', '-v', 'error', '-i', out, '-vf', 'fps=1/2,scale=240:-2,tile=6x2', '-frames:v', '1', join(OUT, 'mixed-frames.jpg')])

    // dựng lần 2: giọng AI dùng lại (không tạo lại file)
    const before = man.items.map((i) => `${i.file}@${i.createdAt}`).sort()
    const r2 = await runBrainEdit({ req: req(), style: BUILTIN_STYLES[0], brand: null, projectDir: join(OUT, 'build-2'), runId: 'e2e-mixed-2' }, d)
    const man2 = JSON.parse(await readFile(join(ROOT, '03_Voice', 'AI', VOICE_AI_MANIFEST), 'utf8')) as VoiceAiManifest
    expect(man2.items.map((i) => `${i.file}@${i.createdAt}`).sort()).toEqual(before)
    expect(r2.report.scenes.flatMap((s) => s.lines).find((l) => l.text === L.voucher)?.via).toBe('ai')
  }, 900_000)

  it('ô «Ghi nhanh»: bỏ qua file kịch bản; "Host:" lấy lần quay, dòng thường lấy voice thu / AI đọc; giữ lời dặn edit', async () => {
    const bins = await resolveFfmpeg()
    if (!existsSync(join(ROOT, '02_Quay-Host', 'C0001.mp4'))) await makeProject(bins)
    const d = await deps(bins)
    const ship = 'Giao hàng miễn phí toàn quốc trong hai mươi bốn giờ.'
    const quickScript = [`Host: ${L.hook}`, 'Chữ: TIÊU ĐỀ: BLACK FRIDAY', '', L.blade, 'Chữ: GIÁ: 1.590.000 → 900.000', 'Hình: cận sản phẩm A-100', '', ship].join('\n')
    const editNotes = 'Kiểu tin nóng giật tít, zoom vào máy khi nói giá.'
    const r = await runBrainEdit({ req: { ...req(), projectName: 'Ghi nhanh (E2E)', quickScript, editNotes }, style: BUILTIN_STYLES[0], brand: null, projectDir: join(OUT, 'build-quick'), runId: 'e2e-quick' }, d)
    await writeFile(join(OUT, 'quick.txt'), dump(r))

    // dùng đúng ô ghi nhanh, không phải file .xlsx trong 01_Kich-ban
    expect(r.spec.title).toBe('Ghi nhanh')
    expect(r.spec.scenes).toHaveLength(3)
    expect(r.spec.editNotes).toBe(editNotes)
    const lines = r.report.scenes.flatMap((s) => s.lines)
    expect(lines.map((l) => l.text)).toEqual([L.hook, L.blade, ship])
    expect(lines.find((l) => l.text === L.hook)).toMatchObject({ delivery: 'host', via: 'host', covered: true })
    expect(lines.find((l) => l.text === L.blade)).toMatchObject({ delivery: 'vo', via: 'voice', covered: true })
    expect(lines.find((l) => l.text === ship)).toMatchObject({ delivery: 'vo', via: 'ai', covered: true })
    // offline không làm theo lời dặn → báo rõ; không báo "kịch bản khớp thấp" vì câu voice vốn không có lần quay
    expect(r.warnings.some((w) => w.startsWith('Lời dặn cách edit chỉ Claude'))).toBe(true)
    expect(r.warnings.some((w) => w.startsWith('Lời đã quay chỉ khớp'))).toBe(false)
    const qa = [...r.report.qa, ...r.report.scenes.flatMap((s) => s.problems)]
    expect(qa.filter((q) => q.severity === 'block').map((q) => q.code)).toEqual([])
    expect(r.edl.scenes.every((s) => s.aroll.length + s.vo.length > 0)).toBe(true)
  }, 900_000)
})
