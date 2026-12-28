/**
 * ASR (nhận dạng lời nói → mốc từng từ) & TTS (tạo voice).
 *  ASR: whisper.cpp (LOCAL, chạy offline) | API tương thích OpenAI /audio/transcriptions
 *       (OpenAI Whisper, hoặc server local như speaches/faster-whisper-server)
 *  TTS: giọng có sẵn của hệ điều hành (macOS `say`, Windows SAPI — offline, miễn phí)
 *       | API tương thích OpenAI /audio/speech (OpenAI, Kokoro-FastAPI, openedai-speech…)
 */
import { execFile, spawn } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { constants, setPriority, tmpdir } from 'node:os'
import { runFfmpegCapture, type FfmpegBins } from '../../media/ffmpeg'
import type { AsrWord } from '../align'
import { elevenModel, elevenVoiceSettings, emotionTag, hasVietnamese, resolveElevenModel } from '@shared/tts-voices'
import { elevenFetch, ElevenHttpError } from './eleven-voices'
import { fetchBytes, fetchJson, trimSlash, type AsrClient, type TtsClient, type TtsOptions, type TtsResult } from './types'

/** `low` = nhường máy cho việc khác (việc chạy lâu, người dùng vẫn đang làm trên máy) */
function run(cmd: string, args: string[], opts: { signal?: AbortSignal; timeoutMs?: number; low?: boolean } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true })
    if (opts.low && child.pid)
      try {
        setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL)
      } catch {
        // không hạ được thì chạy bình thường
      }
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs ?? 600_000)
    child.stdout.on('data', (d: Buffer) => (out += d.toString()))
    child.stderr.on('data', (d: Buffer) => (err += d.toString()))
    opts.signal?.addEventListener('abort', () => child.kill('SIGKILL'), { once: true })
    child.on('error', reject)
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(out)
      else reject(new Error(`${basename(cmd)} lỗi (${code}): ${err.slice(-600)}`))
    })
  })
}

// ---------------- ASR ----------------

interface VerboseTranscription {
  text?: string
  words?: { word?: string; text?: string; start: number; end: number }[]
  segments?: { text: string; start: number; end: number }[]
}

export function openAiCompatibleAsr(cfg: { baseUrl: string; model: string; language: string }, apiKey: string | null): AsrClient {
  return {
    id: `openai-compatible-asr:${cfg.model}`,
    async transcribe(audioPath, { language, signal }) {
      const form = new FormData()
      const bytes = await readFile(audioPath)
      form.append('file', new Blob([bytes]), basename(audioPath))
      form.append('model', cfg.model)
      form.append('response_format', 'verbose_json')
      form.append('timestamp_granularities[]', 'word')
      form.append('timestamp_granularities[]', 'segment')
      if (language || cfg.language) form.append('language', language || cfg.language)
      const res = await fetchJson<VerboseTranscription>(`${trimSlash(cfg.baseUrl)}/audio/transcriptions`, {
        method: 'POST',
        body: form,
        signal,
        timeoutMs: 900_000,
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      })
      let words: AsrWord[] = (res.words ?? []).map((w) => ({ text: (w.word ?? w.text ?? '').trim(), start: w.start, end: w.end }))
      if (!words.length && res.segments) {
        words = res.segments.flatMap((s) => {
          const parts = s.text.trim().split(/\s+/).filter(Boolean)
          const d = (s.end - s.start) / Math.max(1, parts.length)
          return parts.map((p, i) => ({ text: p, start: s.start + i * d, end: s.start + (i + 1) * d }))
        })
      }
      return { text: res.text ?? words.map((w) => w.text).join(' '), words }
    },
  }
}

interface WhisperCppToken {
  text: string
  /** xác suất token (0..1) — chỉ có với -ojf */
  p?: number
  offsets?: { from: number; to: number }
  /** mốc DTW (đơn vị 10 ms), -1 nếu không tính */
  t_dtw?: number
}
interface WhisperCppJson {
  transcription?: { offsets: { from: number; to: number }; text: string; tokens?: WhisperCppToken[] }[]
}

/** Model whisper.cpp → preset DTW (mốc từ chính xác theo attention) */
export function dtwPreset(modelPath: string): string | null {
  // bản lượng tử hoá (-q8_0, -q5_0…) cùng kiến trúc với bản gốc → cùng preset
  const m = /ggml-(tiny|base|small|medium|large-v1|large-v2|large-v3-turbo|large-v3)(\.en)?(?:-q\d(?:_\d|_k)?)?\.bin$/i.exec(basename(modelPath))
  return m ? `${m[1].toLowerCase().replace(/-/g, '.')}${m[2] ? '.en' : ''}` : null
}

/**
 * Mốc từng từ từ JSON đầy đủ của whisper.cpp (-ojf): ghép token thành từ (token bắt đầu bằng dấu cách = từ mới),
 * mốc theo DTW. Token đầu đoạn hay bị DTW kéo về đầu đoạn → lấy theo token kế / từ kế.
 */
export function wordsFromWhisperJson(j: WhisperCppJson): AsrWord[] {
  const out: AsrWord[] = []
  for (const seg of j.transcription ?? []) {
    const segFrom = seg.offsets.from / 1000
    const segTo = seg.offsets.to / 1000
    const toks = (seg.tokens ?? []).filter((t) => t.text && !/^\[_?[A-Z_]+.*\]$/.test(t.text.trim()) && !t.text.startsWith('[_'))
    if (!toks.length) {
      // không có token (bản whisper cũ) → chia đều theo đoạn
      const parts = seg.text.trim().split(/\s+/).filter(Boolean)
      const d = (segTo - segFrom) / Math.max(1, parts.length)
      parts.forEach((p, i) => out.push({ text: p, start: segFrom + i * d, end: segFrom + (i + 1) * d }))
      continue
    }
    const time = (t: WhisperCppToken): number => (t.t_dtw !== undefined && t.t_dtw >= 0 ? t.t_dtw / 100 : (t.offsets?.from ?? seg.offsets.from) / 1000)
    const words: { text: string; times: number[] }[] = []
    for (const t of toks) {
      if (!words.length || t.text.startsWith(' ')) words.push({ text: t.text.trim(), times: [time(t)] })
      else {
        const w = words[words.length - 1]
        w.text += t.text
        w.times.push(time(t))
      }
    }
    // chữ bị cắt giữa byte UTF-8 → lấy chữ theo đoạn nếu số từ khớp
    const segWords = seg.text.trim().split(/\s+/).filter(Boolean)
    if (words.some((w) => w.text.includes('\ufffd')) && segWords.length === words.length) words.forEach((w, i) => (w.text = segWords[i]))
    const starts = words.map((w) => (w.times.length > 1 && w.times[1] - w.times[0] > 0.35 ? w.times[1] - 0.08 : w.times[0]))
    for (let i = 0; i < words.length; i++) {
      if (i === 0 && words.length > 1 && words[0].times.length === 1 && starts[1] - starts[0] > 1.2) starts[0] = starts[1] - 0.35
      if (i > 0 && starts[i] < starts[i - 1]) starts[i] = starts[i - 1]
    }
    words.forEach((w, i) => {
      if (!w.text || /^[.,!?…-]+$/.test(w.text)) return
      const last = w.times[w.times.length - 1]
      const next = i + 1 < words.length ? starts[i + 1] : Math.min(segTo, last + 0.35)
      const start = Math.max(segFrom, starts[i])
      const end = Math.max(start + 0.05, Math.min(next, start + 1.2, Math.max(segTo, start + 0.05)))
      out.push({ text: w.text, start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000 })
    })
  }
  return out
}

export function whisperCppAsr(cfg: { binaryPath: string; modelPath: string; language: string }, bins: FfmpegBins): AsrClient {
  return {
    id: 'whisper.cpp',
    async transcribe(audioPath, { language, signal }) {
      const base = join(tmpdir(), `aies-asr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
      const wav = `${base}.wav`
      await runFfmpegCapture(bins, ['-loglevel', 'error', '-i', audioPath, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav], signal)
      const lang = language || cfg.language || 'vi'
      const dtw = dtwPreset(cfg.modelPath)
      try {
        try {
          // mốc từ DTW (cần tắt flash attention) — chính xác hơn nhiều, nhận ra từng lần đọc lại riêng
          await run(cfg.binaryPath, ['-m', cfg.modelPath, '-f', wav, '-l', lang, '-nfa', ...(dtw ? ['-dtw', dtw] : []), '-ojf', '-of', base], { signal, timeoutMs: 3_600_000 })
        } catch (e) {
          if (signal?.aborted) throw e
          // bản whisper.cpp cũ không có -nfa/-dtw → mốc theo từng đoạn ngắn
          await run(cfg.binaryPath, ['-m', cfg.modelPath, '-f', wav, '-l', lang, '-ml', '1', '-sow', '-oj', '-of', base], { signal, timeoutMs: 3_600_000 })
        }
        const j = JSON.parse(await readFile(`${base}.json`, 'utf8')) as WhisperCppJson
        const hasTokens = (j.transcription ?? []).some((t) => t.tokens?.length)
        const words = hasTokens
          ? wordsFromWhisperJson(j)
          : (j.transcription ?? []).map((t) => ({ text: t.text.trim(), start: t.offsets.from / 1000, end: t.offsets.to / 1000 })).filter((w) => w.text && !/^\[.*\]$/.test(w.text))
        return { text: words.map((w) => w.text).join(' '), words }
      } finally {
        await rm(wav, { force: true })
        await rm(`${base}.json`, { force: true })
      }
    },
  }
}

export interface BatchTranscript {
  text: string
  /** giây, tính từ đầu file wav của đoạn */
  words: AsrWord[]
  /** xác suất trung bình các token chữ (null = không có) */
  meanP: number | null
  /** (0.17) từng câu Whisper ngắt ra */
  lines?: { words: AsrWord[]; meanP: number | null }[]
}

/** chia danh sách file thành các nhóm có tổng độ dài đường dẫn ≤ max ký tự (mỗi nhóm ít nhất 1 file) */
export function argGroups(files: string[], max: number): string[][] {
  const groups: string[][] = []
  let cur: string[] = []
  let len = 0
  for (const f of files) {
    if (cur.length && len + f.length + 4 > max) {
      groups.push(cur)
      cur = []
      len = 0
    }
    cur.push(f)
    len += f.length + 4
  }
  if (cur.length) groups.push(cur)
  return groups
}

/**
 * Nhận lời NHIỀU đoạn âm thanh ngắn trong MỘT lần chạy whisper.cpp (nạp model một lần).
 * Đoạn ngắn có tiếng là cách chống "bịa" hiệu quả nhất: Whisper bịa câu khuôn mẫu khi gặp khoảng lặng dài
 * rồi bỏ luôn lời thật phía sau trong cùng cửa sổ 30 giây.
 *  - dtw=false (mặc định): giải mã thường (flash attention bật) — ít bịa nhất; mốc từ theo token
 *  - dtw=true: thêm -nfa -dtw để có mốc từ chính xác (dùng cho lượt "căn mốc" sau khi đã có lời đúng)
 *  - threads: (0.17) nghe lướt bản ghi dài — dùng chừng đó nhân máy, chỉ dò một hướng thay vì năm (nhanh gấp ba, sai hơn chút ít)
 */
export async function whisperCppBatch(
  cfg: { binaryPath: string; modelPath: string; language: string },
  wavs: string[],
  opts: { signal?: AbortSignal; dtw?: boolean; prompt?: string; threads?: number } = {},
): Promise<BatchTranscript[]> {
  if (!wavs.length) return []
  const lang = cfg.language || 'vi'
  const dtw = opts.dtw ? dtwPreset(cfg.modelPath) : null
  const args = ['-m', cfg.modelPath, '-l', lang, '-np', '-ojf', ...(dtw ? ['-nfa', '-dtw', dtw] : []), ...(opts.threads ? ['-t', String(opts.threads), '-bs', '1', '-bo', '1'] : []), ...(opts.prompt ? ['--prompt', opts.prompt] : [])]
  try {
    // Windows giới hạn dòng lệnh 32.767 ký tự: bản ghi rất dài (≈ 1 giờ lời = hàng trăm đoạn × ~95 ký tự đường dẫn) → chia nhiều lượt
    for (const group of argGroups(wavs, 20_000)) await run(cfg.binaryPath, [...args, ...group.flatMap((w) => ['-f', w])], { signal: opts.signal, timeoutMs: 3_600_000, low: Boolean(opts.threads) })
    const mean = (list: WhisperCppJson['transcription']): number | null => {
      const ps = (list ?? []).flatMap((t) => (t.tokens ?? []).filter((k) => k.text && !k.text.startsWith('[_') && typeof k.p === 'number').map((k) => k.p as number))
      return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null
    }
    const out: BatchTranscript[] = []
    for (const w of wavs) {
      const j = JSON.parse(await readFile(`${w}.json`, 'utf8')) as WhisperCppJson
      const words = wordsFromWhisperJson(j)
      out.push({
        text: (j.transcription ?? []).map((t) => t.text).join(' ').replace(/\s+/g, ' ').trim(),
        words,
        meanP: mean(j.transcription),
        lines: (j.transcription ?? []).map((t) => ({ words: wordsFromWhisperJson({ transcription: [t] }), meanP: mean([t]) })),
      })
    }
    return out
  } finally {
    for (const w of wavs) await rm(`${w}.json`, { force: true })
  }
}

// ---------------- TTS ----------------

function execList(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 15000, windowsHide: true }, (_e, stdout) => resolve(String(stdout ?? '')))
  })
}

/**
 * Đọc kết quả `say -v '?'` của macOS. Máy để ngôn ngữ tiếng Việt ghi tên kèm ngôn ngữ và chỉ cách mã vùng
 * MỘT dấu cách: "Linh (Tiếng Việt (Việt Nam)) vi_VN    # Xin chào!…" — `say -v` chỉ nhận tên gọn "Linh",
 * nên bỏ phần "(ngôn ngữ (vùng))" ở cuối (giữ "(Premium)", "(Enhanced)"…). Trùng tên + ngôn ngữ thì giữ một.
 */
export function parseSayVoices(out: string): { name: string; lang: string }[] {
  const seen = new Set<string>()
  const list: { name: string; lang: string }[] = []
  for (const l of out.split('\n')) {
    const m = /^(.+?)\s+([a-z]{2,3}_[A-Za-z0-9]{2,4})\s+#/.exec(l)
    if (!m) continue
    const name = m[1].replace(/\s*\([^()]*\([^()]*\)\)\s*$/, '').trim()
    const key = `${name}|${m[2]}`
    if (!name || seen.has(key)) continue
    seen.add(key)
    list.push({ name, lang: m[2] })
  }
  return list
}

/** Giọng đọc có sẵn trên máy (để chọn giọng / tự chọn giọng tiếng Việt khi người dùng chưa chọn) */
export async function listSystemVoices(): Promise<{ name: string; lang: string }[]> {
  if (process.platform === 'darwin') return parseSayVoices(await execList('say', ['-v', '?']))
  if (process.platform === 'win32') {
    const ps =
      'Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | % { $_.VoiceInfo.Name + "|" + $_.VoiceInfo.Culture.Name }'
    const out = await execList('powershell.exe', ['-NoProfile', '-Command', ps])
    return out
      .split(/\r?\n/)
      .filter((l) => l.includes('|'))
      .map((l) => {
        const [name, lang] = l.split('|')
        return { name: name.trim(), lang: lang.trim().replace('-', '_') }
      })
  }
  return []
}

export async function systemTts(cfg: { voice: string; rate: number }, bins: FfmpegBins): Promise<TtsClient> {
  let voice = cfg.voice
  if (!voice) {
    const voices = await listSystemVoices()
    voice = voices.find((v) => v.lang.startsWith('vi'))?.name ?? ''
    // (0.10) Windows thường chỉ có giọng Anh: đọc tiếng Việt bằng giọng Anh nghe rất tệ → thà báo để người dùng chọn Vbee
    if (!voice && process.platform === 'win32') throw new Error('Máy này không có giọng đọc tiếng Việt.')
  }
  const once = async (text: string, outBase: string, signal: AbortSignal | undefined, timeoutMs: number): Promise<TtsResult> => {
    const out = `${outBase}.m4a`
    const txt = `${outBase}.txt`
    await writeFile(txt, text, 'utf8')
    try {
      if (process.platform === 'darwin') {
        const aiff = `${outBase}.aiff`
        const args = ['-o', aiff, '-f', txt, '-r', String(Math.round(185 * (cfg.rate || 1)))]
        if (voice) args.unshift('-v', voice)
        await run('say', args, { signal, timeoutMs })
        await runFfmpegCapture(bins, ['-loglevel', 'error', '-i', aiff, '-c:a', 'aac', '-b:a', '160k', out], signal)
        await rm(aiff, { force: true })
      } else if (process.platform === 'win32') {
        const wav = `${outBase}.wav`
        const esc = (s: string): string => s.replace(/'/g, "''")
        const ps = [
          'Add-Type -AssemblyName System.Speech',
          '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
          voice ? `$s.SelectVoice('${esc(voice)}')` : '',
          `$s.Rate = ${Math.max(-10, Math.min(10, Math.round(((cfg.rate || 1) - 1) * 10)))}`,
          `$s.SetOutputToWaveFile('${esc(wav)}')`,
          `$s.Speak([IO.File]::ReadAllText('${esc(txt)}', [Text.Encoding]::UTF8))`,
          '$s.Dispose()',
        ]
          .filter(Boolean)
          .join('; ')
        await run('powershell.exe', ['-NoProfile', '-Command', ps], { signal, timeoutMs })
        await runFfmpegCapture(bins, ['-loglevel', 'error', '-i', wav, '-c:a', 'aac', '-b:a', '160k', out], signal)
        await rm(wav, { force: true })
      } else {
        throw new Error('TTS hệ thống chưa hỗ trợ trên nền tảng này — hãy cấu hình TTS qua API.')
      }
    } finally {
      await rm(txt, { force: true })
    }
    return { path: out }
  }
  return {
    id: `system-tts:${process.platform}`,
    voice: voice || 'mặc định',
    async synthesize(text, outBase, signal) {
      // dịch vụ đọc của hệ điều hành đôi khi treo → giới hạn thời gian theo độ dài & thử lại 1 lần
      const timeoutMs = Math.min(180_000, 20_000 + text.length * 150)
      try {
        return await once(text, outBase, signal, timeoutMs)
      } catch (e) {
        if (signal?.aborted) throw e
        return once(text, `${outBase}_r`, signal, timeoutMs)
      }
    }
  }
}

export function openAiCompatibleTts(cfg: { baseUrl: string; model: string; voice: string }, apiKey: string | null): TtsClient {
  return {
    id: `openai-compatible-tts:${cfg.model}`,
    voice: cfg.voice,
    async synthesize(text, outBase, signal) {
      const out = `${outBase}.mp3`
      const bytes = await fetchBytes(`${trimSlash(cfg.baseUrl)}/audio/speech`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({ model: cfg.model, voice: cfg.voice, input: text, response_format: 'mp3' }),
      })
      await writeFile(out, bytes)
      return { path: out }
    },
  }
}

/** Ghép mốc ký tự (ElevenLabs) thành mốc từ */
export function wordsFromCharTimes(chars: string[], starts: number[], ends: number[]): AsrWord[] {
  const words: AsrWord[] = []
  let cur = ''
  let s0 = 0
  let e0 = 0
  chars.forEach((ch, i) => {
    if (/\s/.test(ch)) {
      if (cur) words.push({ text: cur, start: s0, end: e0 })
      cur = ''
      return
    }
    if (!cur) s0 = starts[i] ?? 0
    cur += ch
    e0 = ends[i] ?? s0
  })
  if (cur) words.push({ text: cur, start: s0, end: e0 })
  return words
}

interface ElevenResponse {
  audio_base64?: string
  alignment?: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] } | null
}

/**
 * Ký tự nằm trong thẻ [..] (thẻ cảm xúc eleven_v3) → khoảng trắng: thẻ không thành "từ" trong phụ đề karaoke,
 * mốc của chữ thật giữ nguyên (mốc ElevenLabs phủ mọi ký tự gửi lên, kể cả thẻ).
 */
function blankTagChars(chars: string[]): string[] {
  let depth = 0
  return chars.map((ch) => {
    let out = ''
    for (const c of ch) {
      if (c === '[') depth++
      else if (c === ']' && depth > 0) depth--
      else if (!depth) out += c
    }
    return out || ' '
  })
}

/** Cách đọc một câu: model thật sự dùng (câu tiếng Việt + model không có tiếng Việt → model mặc định), thân request */
function elevenPlan(cfg: { model: string }, text: string, opts: TtsOptions | undefined) {
  const lang = opts?.languageCode || (hasVietnamese(text) ? 'vi' : undefined)
  const model = resolveElevenModel(cfg.model, lang ? /^vi\b/i.test(lang) : false)
  const info = elevenModel(model)
  const tag = info.tags ? emotionTag(opts?.emotion) : ''
  const settings = elevenVoiceSettings(opts?.emotion, model)
  const body = {
    text: tag ? `${tag} ${text}` : text,
    model_id: model,
    voice_settings: settings,
    ...(info.langCode && lang ? { language_code: lang } : {}),
    ...(info.context && opts?.previousText?.trim() ? { previous_text: opts.previousText.trim() } : {}),
    ...(info.context && opts?.nextText?.trim() ? { next_text: opts.nextText.trim() } : {}),
  }
  return { model, info, tag, settings, body, lang: info.langCode ? lang : undefined }
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((res, rej) => {
    const t = setTimeout(res, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        rej(new Error('Đã huỷ'))
      },
      { once: true },
    )
  })

/**
 * ElevenLabs: POST /v1/text-to-speech/{voice_id}/with-timestamps (header xi-api-key).
 * Gửi voice_settings theo cảm xúc; language_code / previous_text / next_text / thẻ [cảm xúc] chỉ khi model hỗ trợ.
 * `id` ghi model dùng cho câu tiếng Việt (model không có tiếng Việt → ELEVEN_DEFAULT_MODEL). fetchImpl: để test.
 */
export function elevenLabsTts(cfg: { voiceId: string; model: string }, apiKey: string, fetchImpl?: typeof fetch): TtsClient {
  return {
    id: `elevenlabs:${resolveElevenModel(cfg.model, true)}`,
    voice: cfg.voiceId,
    style(text, opts) {
      const p = elevenPlan(cfg, text, opts)
      const s = p.settings
      return [opts?.emotion || 'auto', p.model, [s.stability, s.similarity_boost, s.style, s.use_speaker_boost ? 1 : 0, s.speed ?? '-'].join(','), p.tag, p.lang ?? ''].join('|')
    },
    async synthesize(text, outBase, signal, opts): Promise<TtsResult> {
      const p = elevenPlan(cfg, text, opts)
      const path = `/v1/text-to-speech/${encodeURIComponent(cfg.voiceId)}/with-timestamps?output_format=mp3_44100_128`
      let r: ElevenResponse
      for (let attempt = 0; ; attempt++) {
        try {
          r = await elevenFetch<ElevenResponse>(apiKey, path, { method: 'POST', body: p.body, signal, timeoutMs: 300_000 }, fetchImpl)
          break
        } catch (e) {
          // quá số yêu cầu cùng lúc của gói / máy chủ bận → chờ rồi thử lại (tối đa 2 lần)
          const retry = e instanceof ElevenHttpError && (e.status === 429 || e.status >= 500) && attempt < 2 && !signal?.aborted
          if (!retry) throw e
          await sleep(1000 * (attempt + 1) * 2, signal)
        }
      }
      if (!r.audio_base64) throw new Error('ElevenLabs không trả về âm thanh — thử lại hoặc chọn giọng khác.')
      const out = `${outBase}.mp3`
      await writeFile(out, Buffer.from(r.audio_base64, 'base64'))
      const al = r.alignment
      const chars = al?.characters?.length ? (p.info.tags ? blankTagChars(al.characters) : al.characters) : null
      const words = al && chars ? wordsFromCharTimes(chars, al.character_start_times_seconds, al.character_end_times_seconds) : undefined
      return { path: out, words: words?.length ? words : undefined }
    },
  }
}

interface FptResponse {
  async?: string
  error?: number
  message?: string
  request_id?: string
}

/** Chia văn bản dài theo câu (FPT giới hạn 5.000 ký tự / lần) */
function splitForTts(text: string, max = 4500): string[] {
  if (text.length <= max) return [text]
  const out: string[] = []
  let buf = ''
  for (const s of text.split(/(?<=[.!?…])\s+/)) {
    if ((buf + ' ' + s).length > max && buf) {
      out.push(buf)
      buf = s
    } else buf = buf ? `${buf} ${s}` : s
  }
  if (buf) out.push(buf)
  return out
}

/** FPT.AI TTS v5: POST https://api.fpt.ai/hmi/tts/v5 (body = văn bản; header api_key, voice, speed, format) → link "async" cần chờ */
export function fptTts(cfg: { voice: string; speed: number }, apiKey: string, bins: FfmpegBins): TtsClient {
  const one = async (text: string, out: string, signal?: AbortSignal): Promise<void> => {
    const r = await fetchJson<FptResponse>('https://api.fpt.ai/hmi/tts/v5', {
      method: 'POST',
      signal,
      headers: { api_key: apiKey, voice: cfg.voice || 'banmai', speed: String(cfg.speed ?? 0), format: 'mp3', 'Content-Type': 'text/plain; charset=utf-8' },
      body: text,
    })
    if (r.error !== 0 || !r.async) throw new Error(`FPT.AI TTS lỗi: ${r.message ?? r.error}`)
    // file sẵn sàng sau 5 giây – 2 phút tuỳ độ dài
    const deadline = Date.now() + 180_000
    for (;;) {
      if (signal?.aborted) throw new Error('Đã huỷ')
      try {
        const bytes = await fetchBytes(r.async, { signal, timeoutMs: 60_000 })
        if (bytes.length > 1000) {
          await writeFile(out, bytes)
          return
        }
      } catch {
        // chưa sẵn sàng
      }
      if (Date.now() > deadline) throw new Error('FPT.AI TTS: quá thời gian chờ file âm thanh')
      await new Promise((res) => setTimeout(res, 2500))
    }
  }
  return {
    id: 'fpt-tts-v5',
    voice: cfg.voice || 'banmai',
    async synthesize(text, outBase, signal) {
      const parts = splitForTts(text)
      const out = `${outBase}.mp3`
      if (parts.length === 1) {
        await one(parts[0], out, signal)
        return { path: out }
      }
      const files: string[] = []
      for (let i = 0; i < parts.length; i++) {
        const f = `${outBase}_p${i}.mp3`
        await one(parts[i], f, signal)
        files.push(f)
      }
      const list = `${outBase}_list.txt`
      await writeFile(list, files.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'))
      await runFfmpegCapture(bins, ['-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out], signal)
      for (const f of [...files, list]) await rm(f, { force: true })
      return { path: out }
    },
  }
}
